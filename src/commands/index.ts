import type { App, SayFn } from '@slack/bolt';
import type { WebClient } from '@slack/web-api';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { handleHelp } from './help.js';
import { handleCommands } from './commands.js';
import { handleListMilestones } from './list-milestones.js';
import { handleListMilestoneIssues } from './list-milestone-issues.js';
import { handleCreateMilestone } from './create-milestone.js';
import { handleDailyReport, handleResetDailyReport } from './daily-report.js';
import { handleGemini } from './gemini.js';
import { handleGeminiDraw } from './gemini-draw.js';
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk';
import { askClaude, listClaudeModels, type ClaudeImage, type ClaudeSessionMeta } from '../services/claude.js';
import { askCodex, codexPrompt } from '../services/codex.js';
import { AgentSessions, claudeSessionId, type AgentSession } from '../services/agent-sessions.js';
import { markdownToSlack, safePost, safeUpdate, createTracker } from '../utils/message.js';
import { log, saveConversationLog } from '../utils/logger.js';
import { getConfig } from '../config/index.js';

const activeSessions = new Map<string, AbortController>();
const awaitingModel = new Set<string>();
const sessions = new AgentSessions();

export async function loadKnownSessions(): Promise<void> {
  await sessions.load();
}

interface SlackFile {
  url_private_download?: string;
  name?: string;
  mimetype?: string;
}

export interface CommandContext {
  text: string;
  channel: string;
  threadTs: string;
  say: SayFn;
  client: WebClient;
  files?: SlackFile[];
  userId?: string;
}

const COMMAND_ALIASES: Record<string, string> = {
  h: 'help',
  command: 'commands',
  milestones: 'list-milestones',
  issues: 'list-issues',
  report: 'daily-report',
  'reset-report': 'reset-daily-report',
  create: 'create-milestone',
  gem: 'gemini',
  draw: 'gemini-draw',
  models: 'model',
  模型: 'model',
};

function resolveAlias(input: string): string {
  const spaceIdx = input.indexOf(' ');
  const cmd = (spaceIdx === -1 ? input : input.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : input.slice(spaceIdx);
  return COMMAND_ALIASES[cmd] ? COMMAND_ALIASES[cmd] + rest : input;
}

const THROTTLE_MS = 500;
const STOPPED_TEXT = '⏹️ 已终止';

// 中文前缀 → skill / 内建命令：替换后保持斜杠开头，跳过转义以真正触发
const SKILL_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ['头脑风暴', '/mattpocock-skills:grilling'],
  ['bug修复', '/mattpocock-skills:diagnosing-bugs'],
  ['归纳总结', '/claude-md-management:claude-md-improver'],
  ['规划', '/mattpocock-skills:wayfinder'],
  ['收尾', '/finish-task'],
  ['压缩', '/compact'],
  ['ask-matt', '/mattpocock-skills:ask-matt'],
  ['to-tickets', '/mattpocock-skills:to-tickets'],
];

function toPrompt(text: string): string {
  for (const [trigger, skill] of SKILL_PREFIXES) {
    if (text === trigger) return skill;
    if (text.startsWith(trigger + ' ')) return skill + text.slice(trigger.length);
  }
  return text.startsWith('/') ? ` ${text}` : text;
}

const DIRECT_PREFIX = '直接';

const hasSkillPrefix = (text: string) =>
  SKILL_PREFIXES.some(([trigger]) => text === trigger || text.startsWith(trigger + ' '));

// 新 thread 首条必须带 skill 前缀或「直接」；返回 null 表示拦截
function firstMessageText(text: string): string | null {
  if (hasSkillPrefix(text)) return text;
  if (text === DIRECT_PREFIX) return '';
  if (text.startsWith(DIRECT_PREFIX + ' ')) return text.slice(DIRECT_PREFIX.length).trim();
  return null;
}

const DIRECT_HINT = `⚠️ 未指定 skill。可用：${SKILL_PREFIXES.map(([trigger]) => trigger).join(' / ')}
如果不使用任何 skill，请以「${DIRECT_PREFIX}」开头，例如：${DIRECT_PREFIX} 帮我看下这个报错
（Codex：codex ${DIRECT_PREFIX} …）`;

async function downloadSlackImages(files: SlackFile[], token: string): Promise<ClaudeImage[]> {
  const results: ClaudeImage[] = [];
  for (const file of files) {
    if (!file.url_private_download || !file.mimetype?.startsWith('image/')) continue;
    try {
      const resp = await fetch(file.url_private_download, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        log.warn(`Slack image fetch failed: status=${resp.status} ${resp.statusText}`);
        continue;
      }
      const raw = Buffer.from(await resp.arrayBuffer());
      const ctype = resp.headers.get('content-type') ?? '';
      if (!ctype.startsWith('image/')) {
        log.warn(`Slack image download returned non-image (ctype=${ctype}) — bot token likely missing files:read scope`);
        continue;
      }
      const buf = await sharp(raw)
        .resize(1568, 1568, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      results.push({ data: buf.toString('base64'), mediaType: 'image/png' });
    } catch (e) {
      log.warn(`Slack image processing failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return results;
}

interface FreshStart {
  prompt: string;
  notice: string;
}

async function handleAgent({ text, channel, threadTs, client, files, userId }: CommandContext, session: AgentSession, fresh?: FreshStart) {
  const provider = session.provider === 'codex' ? 'Codex' : 'Claude';
  const prompt = fresh?.prompt ?? (session.provider === 'codex' ? codexPrompt(text) : toPrompt(text));
  const sessionId = `${channel}:${threadTs}`;

  if (activeSessions.has(sessionId)) {
    await client.chat.postMessage({
      channel,
      thread_ts: threadTs,
      text: '上一条消息还在处理中，请稍后再试。',
    });
    return;
  }

  const controller = new AbortController();
  activeSessions.set(sessionId, controller);
  let tailTimer: NodeJS.Timeout | undefined;
  try {
    const images = files?.length ? await downloadSlackImages(files, getConfig().slack.botToken) : [];
    const finalText = images.length && !prompt.trim() ? '请查看图片' : prompt;
    const startTime = Date.now();
    log.agentStart(provider, finalText.length);
    const initial = await client.chat.postMessage({
      channel,
      thread_ts: threadTs,
      text: '思考中...',
    });
    const msgTs = initial.ts!;

    let content = '';
    let header = fresh?.notice ?? '';
    let lastUpdate = 0;
    const maxBlockText = getConfig().slack.maxBlockText;
    const tracker = createTracker(msgTs, '思考中...');

    // 串行化 Slack 更新；被节流跳过的内容由尾部定时器补推，不依赖下一个 chunk 到来
    let updating: Promise<void> = Promise.resolve();
    const flush = (final = false): Promise<void> => {
      const now = Date.now();
      if (!final && now - lastUpdate < THROTTLE_MS) {
        tailTimer ??= setTimeout(() => {
          tailTimer = undefined;
          flush().catch(err => log.warn(`tail flush failed: ${err instanceof Error ? err.message : String(err)}`));
        }, THROTTLE_MS - (now - lastUpdate));
        return Promise.resolve();
      }
      clearTimeout(tailTimer);
      tailTimer = undefined;
      lastUpdate = now;
      updating = updating.catch(() => {}).then(() => {
        const text = final ? markdownToSlack(content) : content;
        return safeUpdate(client, channel, header + (text || '思考中...'), threadTs, tracker, maxBlockText);
      });
      return updating;
    };

    const reportStopped = async () => {
      if (content) {
        await flush(true);
        await client.chat.postMessage({ channel, thread_ts: threadTs, text: STOPPED_TEXT });
      } else {
        await client.chat.update({ channel, ts: msgTs, text: STOPPED_TEXT });
      }
    };

    try {
      controller.signal.throwIfAborted();
      const resume = !fresh && !session.fresh && Boolean(session.sessionId);
      const onSession = async (id: string, meta?: ClaudeSessionMeta) => {
        // 新会话首条回复及切换模型后的首条回复标注模型与 effort
        if (meta && (!resume || session.showMeta)) header = `${fresh?.notice ?? ''}_模型: ${meta.model} · effort: ${meta.effort}_

`;
        session.sessionId = id;
        delete session.fresh;
        if (meta) delete session.showMeta;
        await sessions.save();
      };
      const response = session.provider === 'codex'
        ? askCodex(finalText, images, session.sessionId, controller, onSession)
        : askClaude(finalText, images, session.sessionId ?? claudeSessionId(threadTs), resume, controller, onSession, session.model);
      for await (const chunk of response) {
        // abort 后 SDK 仍会继续吐缓冲内容数秒，主动 break 才能立即停止
        if (controller.signal.aborted) break;
        content += chunk;
        await flush();
      }
      if (controller.signal.aborted) {
        await reportStopped();
        return;
      }
      await flush(true);
      if (!content) {
        await client.chat.update({ channel, ts: msgTs, text: `${provider} 未返回内容，请重试。` });
      }
      const durationMs = Date.now() - startTime;
      log.agentDone(provider, durationMs, content.length);
      const segments = tracker.segments.length;
      log.reply(segments);
      await saveConversationLog({
        prompt: finalText,
        reply: content,
        durationMs,
        provider,
        sessionId: session.sessionId ?? sessionId,
        resume,
        segments,
        imageCount: images.length,
      });
      if (userId) {
        try {
          await client.chat.postMessage({
            channel,
            thread_ts: threadTs,
            text: `<@${userId}> ✅`,
          });
        } catch (notifyErr) {
          log.warn(`mention sender (success) failed: ${notifyErr instanceof Error ? notifyErr.message : String(notifyErr)}`);
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        await reportStopped();
        return;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!content) {
        await client.chat.update({ channel, ts: msgTs, text: `出错: ${errMsg}` });
      } else {
        await safePost(client, channel, `_（出错: ${errMsg}）_`, threadTs, getConfig().slack.maxBlockText);
      }
      if (userId) {
        try {
          await client.chat.postMessage({
            channel,
            thread_ts: threadTs,
            text: `<@${userId}> ❌`,
          });
        } catch (notifyErr) {
          log.warn(`mention sender (error) failed: ${notifyErr instanceof Error ? notifyErr.message : String(notifyErr)}`);
        }
      }
    }
  } finally {
    clearTimeout(tailTimer);
    activeSessions.delete(sessionId);
  }
}

const WAYFINDER_DIR = 'GSCodeRestaurant/docs/wayfinder';

async function listWayfinderMaps(projectDir: string): Promise<string[]> {
  try {
    const entries = await readdir(join(projectDir, WAYFINDER_DIR), { withFileTypes: true });
    return entries.filter(e => e.isDirectory()).map(e => e.name);
  } catch {
    return [];
  }
}

// 继续规划 XXX：清空 thread 上下文后以新会话调用 wayfinder
async function handleContinuePlan(ctx: CommandContext) {
  const { text, channel, threadTs, client } = ctx;
  const reply = (msg: string) => client.chat.postMessage({ channel, thread_ts: threadTs, text: msg });
  const projectDir = getConfig().claude.projectDir;
  if (!projectDir) {
    await reply('未配置 CLAUDE_PROJECT_DIR，无法继续规划。');
    return;
  }
  const name = text.slice('继续规划'.length).trim();
  const maps = await listWayfinderMaps(projectDir);
  const available = maps.length ? maps.map(m => `\`${m}\``).join('、') : '（无）';
  if (!name) {
    await reply(`用法：\`继续规划 <地图名>\`
可用地图：${available}`);
    return;
  }
  if (!maps.includes(name)) {
    await reply(`未找到地图 \`${name}\`
可用地图：${available}`);
    return;
  }
  if (activeSessions.has(`${channel}:${threadTs}`)) {
    await reply('上一条消息还在处理中，请稍后再试。');
    return;
  }
  const session = sessions.reset(channel, threadTs);
  await sessions.save();
  await handleAgent(ctx, session, {
    prompt: `/mattpocock-skills:wayfinder ${WAYFINDER_DIR}/${name}/map.md`,
    notice: `🧹 已清空上下文，继续规划 ${name}
`,
  });
}

async function handleClear({ channel, threadTs, client }: CommandContext, session: AgentSession) {
  const reply = (msg: string) => client.chat.postMessage({ channel, thread_ts: threadTs, text: msg });
  if (activeSessions.has(`${channel}:${threadTs}`)) {
    await reply('上一条消息还在处理中，请稍后再试。');
    return;
  }
  sessions.clear(channel, threadTs, session);
  await sessions.save();
  await reply('🧹 已清空上下文，下条消息开启新会话');
}

const DEFAULT_MODEL = 'default';

async function modelChoices(): Promise<ModelInfo[]> {
  const models = await listClaudeModels();
  return models.some(m => m.value === DEFAULT_MODEL)
    ? models
    : [{ value: DEFAULT_MODEL, displayName: '默认', description: '跟随本机 Claude Code 默认配置' }, ...models];
}

function matchModel(models: ModelInfo[], input: string): ModelInfo | undefined {
  const index = /^\d+$/.test(input) ? Number(input) - 1 : -1;
  return models[index] ?? models.find(m => m.value.toLowerCase() === input.toLowerCase());
}

async function applyModel(ctx: CommandContext, session: AgentSession, isNew: boolean, models: ModelInfo[], input: string) {
  const { channel, threadTs, client } = ctx;
  const reply = (msg: string) => client.chat.postMessage({ channel, thread_ts: threadTs, text: msg });
  const model = matchModel(models, input);
  if (!model) {
    await reply(`无效的模型 \`${input}\`，已取消`);
    return;
  }
  sessions.setModel(channel, threadTs, session, isNew, model.value === DEFAULT_MODEL ? undefined : model.value);
  await sessions.save();
  await reply(`✅ 已切换为 ${model.displayName}（${model.value}）`);
}

// model：列出模型并等待下一条消息选择；model <名字|编号>：直接切换
async function handleModel(ctx: CommandContext, session: AgentSession, isNew: boolean) {
  const { text, channel, threadTs, client } = ctx;
  const reply = (msg: string) => client.chat.postMessage({ channel, thread_ts: threadTs, text: msg });
  if (session.provider === 'codex') {
    await reply('Codex thread 不支持切换模型。');
    return;
  }
  if (activeSessions.has(`${channel}:${threadTs}`)) {
    await reply('上一条消息还在处理中，请稍后再试。');
    return;
  }
  let models: ModelInfo[];
  try {
    models = await modelChoices();
  } catch (err) {
    await reply(`❌ 获取模型列表失败：${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const arg = text.slice('model'.length).trim();
  if (arg) {
    await applyModel(ctx, session, isNew, models, arg);
    return;
  }
  const current = session.model ?? DEFAULT_MODEL;
  const lines = models.map((m, i) =>
    `${i + 1}. \`${m.value}\` — ${m.displayName}${m.description ? `：${m.description}` : ''}${m.value === current ? '  ← 当前' : ''}`);
  const currentInfo = models.find(m => m.value === current);
  const currentText = currentInfo ? `${currentInfo.displayName}（${current}）${currentInfo.description ? ` — ${currentInfo.description}` : ''}` : `\`${current}\``;
  awaitingModel.add(`${channel}:${threadTs}`);
  await reply(`*当前模型*：${currentText}

*可用模型*（回复编号或名字切换，其他内容取消）：
${lines.join('\n')}`);
}

async function handleModelChoice(ctx: CommandContext, session: AgentSession, isNew: boolean, input: string) {
  const { channel, threadTs, client } = ctx;
  awaitingModel.delete(`${channel}:${threadTs}`);
  if (activeSessions.has(`${channel}:${threadTs}`)) {
    await client.chat.postMessage({ channel, thread_ts: threadTs, text: '上一条消息还在处理中，请稍后再试。' });
    return;
  }
  let models: ModelInfo[];
  try {
    models = await modelChoices();
  } catch (err) {
    await client.chat.postMessage({ channel, thread_ts: threadTs, text: `❌ 获取模型列表失败：${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  await applyModel(ctx, session, isNew, models, input);
}

async function handleStop({ channel, threadTs, client }: CommandContext) {
  const controller = activeSessions.get(`${channel}:${threadTs}`);
  if (!controller) {
    await client.chat.postMessage({ channel, thread_ts: threadTs, text: '当前 thread 没有正在运行的 AI 任务。' });
    return;
  }
  controller.abort();
}

export function registerCommands(app: App) {
  app.event('app_mention', async ({ event, say, client }) => {
    const input = event.text.replace(/<@[A-Z0-9]+>\s*/g, '').trim();
    const threadTs = event.thread_ts ?? event.ts;
    log.incoming(event.user ?? 'unknown', input);
    const { session, text: routedText, isNew } = sessions.select(event.channel, threadTs, input);
    const text = resolveAlias(routedText);

    const files = (event as any).files as SlackFile[] | undefined;
    const ctx: CommandContext = { text, channel: event.channel, threadTs, say, client, files, userId: event.user };

    try {
      if (awaitingModel.has(`${event.channel}:${threadTs}`)) {
        await handleModelChoice(ctx, session, isNew, routedText);
      } else if (/^help$/i.test(text)) {
        log.help();
        await handleHelp(ctx);
      } else if (/^commands$/i.test(text)) {
        await handleCommands(ctx);
      } else if (text === '终止') {
        await handleStop(ctx);
      } else if (/^clear$/i.test(text) || text === '清空') {
        await handleClear(ctx, session);
      } else if (/^model(?:\s|$)/i.test(text)) {
        await handleModel(ctx, session, isNew);
      } else if (/^继续规划(?:\s|$)/.test(text)) {
        await handleContinuePlan(ctx);
      } else if (/^(list-milestones|list-issues|daily-report|reset-daily-report|create-milestone)\b/i.test(text)) {
        if (!getConfig().gitlab) {
          await say({ text: 'GitLab 未配置，请设置 GITLAB_API_URL、GITLAB_TOKEN、GITLAB_PROJECT_ID 环境变量', thread_ts: threadTs });
        } else if (/^list-milestones$/i.test(text)) {
          await handleListMilestones(ctx);
        } else if (/^list-issues\b/i.test(text)) {
          await handleListMilestoneIssues(ctx);
        } else if (/^reset-daily-report$/i.test(text)) {
          await handleResetDailyReport(ctx);
        } else if (/^daily-report\b/i.test(text)) {
          await handleDailyReport(ctx);
        } else if (/^create-milestone\b/i.test(text)) {
          await handleCreateMilestone(ctx);
        }
      } else if (/^gemini-draw\b/i.test(text)) {
        if (!getConfig().gemini) {
          await say({ text: 'Gemini 未配置，请设置 GEMINI_API_KEY 环境变量', thread_ts: threadTs });
        } else {
          await handleGeminiDraw(ctx);
        }
      } else if (/^gemini\b/i.test(text)) {
        if (!getConfig().gemini) {
          await say({ text: 'Gemini 未配置，请设置 GEMINI_API_KEY 环境变量', thread_ts: threadTs });
        } else {
          await handleGemini(ctx);
        }
      } else if (!isNew) {
        await handleAgent(ctx, session);
      } else {
        const firstText = firstMessageText(text);
        if (firstText === null) {
          await client.chat.postMessage({ channel: event.channel, thread_ts: threadTs, text: DIRECT_HINT });
          return;
        }
        sessions.adopt(event.channel, threadTs, session);
        await sessions.save();
        await handleAgent({ ...ctx, text: firstText }, session);
      }
    } catch (err) {
      log.error(err instanceof Error ? err.message : String(err));
      await say({
        text: `执行出错: ${err instanceof Error ? err.message : String(err)}`,
        thread_ts: threadTs,
      });
    }
  });
}
