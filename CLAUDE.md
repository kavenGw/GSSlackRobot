# CLAUDE.md

本文件为 Claude Code 提供项目上下文，帮助理解代码库和开发规范。

## 项目概述

GSSlackRobot 是一个中文 Slack Bot 个人助手，本机常驻运行，集成本机 Claude Code CLI。用户 @bot 任意文字即可透传给 Claude AI 对话。

## 编码规范

- **测试策略**: 验证 = `npm run build`（`tsc` 不覆盖 `tests/`）+ 必要时 Slack 端到端手动测试；改动会话、Codex、命令路由或调度时再跑 `npm test`（`tests/` 只覆盖这几块，且可能落后于实现：先跑改动前基线，只对新增失败负责）
- **模块导入**: 使用 ES Module，导入路径必须带 `.js` 扩展名（如 `from './schema.js'`）
- **类型导入**: 纯类型使用 `import type { ... }` 语法
- **异步模式**: 使用 async/await 和 Promise，不使用回调；流式场景使用 AsyncGenerator + `for await`
- **错误处理**: Command handler 用 try-catch 包裹，错误消息发送到 Slack thread
- **Slack 交互**: 所有回复必须包含 `thread_ts` 以保持线程
- **消息限制**: 单段最大字符数由 `SLACK_MAX_BLOCK_TEXT` 控制（默认 2000），同时受固定的单段 3500 UTF-8 字节上限约束（`chat.update` 按字节计长，约 4000 字节即 `msg_too_long`，中文 3 字节/字），任一超出由 `splitToBlocks()` 分段发送；流式 `safeUpdate` 使用 `SegmentTracker` 跟踪每段 ts/lastContent，所有 Slack API 调用经 `safeChat` 兜底，`msg_too_long` 仅记 warn 不中断
- **消息发送函数选择**: 普通文本回复用 `safePost(client, channel, text, threadTs, maxBlockText)`；流式增量更新用 `safeUpdate(..., tracker, maxBlockText)`；Block Kit 结构化消息（每日简报）用 `postBlocks(client, channel, blocks, threadTs)`；短固定文本通知（如 `<@user> ✅` 这类不会超长的提示）直接用 `client.chat.postMessage`，无需分段（`chat.update` 推送不可靠，分段对短文本是多余的）
- **节流更新**: 流式输出场景下，`chat.update()` 最小间隔 500ms，被节流跳过的尾部内容由定时器补推（不能依赖下一个 chunk 或循环结束，否则 SDK 卡住时 Slack 会停在半句）

## 环境变量

完整清单（变量名、默认值、说明）见 `.env.example` 与 `docs/setup-guide.md`；类型定义见 `src/config/schema.ts`。必填项只有 `SLACK_BOT_TOKEN` 和 `SLACK_APP_TOKEN`，其余均为可选并带默认值。

## 关键设计注意事项

- **配置统一使用 env**: 所有配置通过环境变量加载，不使用配置文件，通过 `getConfig()` 获取单例
- **命令路由**: `help` 显示帮助，`commands` 列出 Claude Commands，`clear`/`清空` 清空当前 thread 上下文（`AgentSessions.clear` 保留 provider；Claude 换随机 sessionId 并打 `fresh` 标记，下条消息 `resume=false`，SDK 回调到达后删除标记；运行中拒绝），`model`/`models`/`模型` 先回复当前模型，再经 SDK `supportedModels()` 列出 Claude 可用模型（进程内缓存）并进入内存等待态，下一条 @bot 消息按编号或 value 切换当前 thread 模型（存 `AgentSession.model`，`default` 恢复本机默认，不匹配即取消且不透传；`model <名字>` 直接切换；Codex 不支持；新 thread 以 `unstarted` 占位保存，首条 AI 消息仍校验前缀；切换后下条回复标注模型；`clear`/`继续规划` 保留模型），`终止` 终止当前 thread 正在运行的 Claude 任务（SDK `abortController`，保留已输出内容，不发 `✅|❌` 通知），`继续规划 <地图名>` 清空当前 thread 上下文（`AgentSessions.reset` 换随机 sessionId、强制 Claude、`resume=false`）后调用 `/mattpocock-skills:wayfinder GSCodeRestaurant/docs/wayfinder/<地图名>/map.md`（相对 `CLAUDE_PROJECT_DIR`，地图名须精确匹配子目录名，否则只回复可用列表），`list-milestones`/`list-issues`/`daily-report`/`reset-daily-report`/`create-milestone <版本号> [结束日期]` 为 GitLab 命令（需配置），`gemini <问题>` 和 `gemini-draw <描述>` 为 Gemini 命令（需配置），其余输入透传 Claude/Codex
- **首条消息前缀校验**: 新 thread（`AgentSessions.select` 返回 `isNew`）的首条 AI 消息必须命中 `SKILL_PREFIXES` 触发词或以 `直接` 开头（`直接` 前缀会被剥离），否则只回复 `DIRECT_HINT` 不透传；新 thread 的 session 仅在放行后 `adopt` 写入，被拦截的消息不占用 thread（避免 `codex xxx` 被拦后仍绑定 Codex）；thread 已存在后的消息不校验
- **Claude SDK 集成**: 通过 Claude Agent SDK 的 `query()` 流式调用，`includePartialMessages` 增量输出；不显式指定 effort；model 仅在 thread 经 `model` 命令选定后传 `options.model`，否则跟随本机 Claude Code 默认配置；新 thread 首条回复开头标注 SDK `init` 消息中的 `model` 与 `effort`（缺失时回退 `CLAUDE_CODE_EFFORT_LEVEL`，再缺失显示“默认”），resume 的后续消息不再显示；SDK 在 headless 下会等后台任务（如超时转后台的 Bash）结束才发 `result`，因此 `askClaude` 在主会话 assistant `end_turn` 后只等 30 秒宽限期，超时即 `close()` 并追加「后台任务未结束，已终止」按成功收尾；另有 `AGENT_IDLE_TIMEOUT_MIN`（默认 30）空闲看门狗，Claude/Codex 均适用。多个 text block 之间插入空行分段
- **Slack 图片附件**: `app_mention` 事件的 `files` 字段未在 Bolt 类型中定义，需用 `(event as any).files` 访问；图片通过 bot token + `url_private_download` 下载到内存，**不落临时文件**。bot token 必须有 `files:read` scope，否则 Slack 返回 200 OK + `text/html` 登录页（非 401）——`downloadSlackImages` 会校验 `content-type` 并 warn 提示
- **Slack 图片预处理与多模态透传**: 下载图片后用 `sharp` 归一化（最大 1568px、转 PNG），转 base64 后通过 `askClaude(text, images, ...)` 以 Claude Agent SDK 的多模态 `content block`（`{type:'image', source:{type:'base64', ...}}`）发给 Claude，让模型真正"看到"图片，不依赖 Read 工具
- **发送效果图**: `scripts/send-images.mjs` 供其他工作区（GSWork）的 agent 命令行调用，把本机图片发到 `SLACK_RENDERING_CHANNEL`；直接调 Slack API，不经 bot 进程。改参数或输出格式时同步 GSWork 的 `GSUnityEngine/.agents/reference/autonomous-decisions.md`「发效果图」
- **GitLab Webhook**: 设置 `GITLAB_NOTIFY_CHANNEL` 后自动启动 Express HTTP 服务器，接收 GitLab 事件推送并转发到 Slack 频道
- **Jenkins @channel 补发**: 设置 `JENKINS_NOTIFY_CHANNEL` 后，bot 注册 Slack `message` 事件 handler 监听该频道。频道里出现新的顶层消息（且非 bot 自己发的、非 message_changed/deleted、非 thread 回复）时，自动在同频道独立发一条 `<!channel>` 触发推送提醒。频道纯净度（只用于 Jenkins App 推送）是运维约定，不在代码层校验。需要 Slack App 订阅 `message.channels`（或 `message.groups`）event，并加 `channels:history`（或 `groups:history`）scope，bot 也需 invite 进该频道。
- **Slack Bolt 事件 / 类型 quirks**: `chat.postMessage` 的 `link_names` 是 `boolean | undefined`（不是 Slack REST 文档里写的 `0|1`，传数字编不过）；`message` 事件**没有** `subtype: 'message_replied'`，thread 回复是带 `thread_ts` 的普通 message，应用 `thread_ts !== ts` 过滤而非 subtype；订阅 `message.channels/groups` 后 bot **必须**被 invite 进目标频道，否则 Slack 静默丢事件且无任何错误信号
- **定时调度模式**: 每日任务统一用 `src/scheduler/daily.ts` 的 `scheduleDaily()`，setTimeout 到点后自动排次日，启动时已过点且当天（本地日期）未执行则补跑；程序常驻，不依赖每日重启。补跑会真实发 Slack 简报、触发 Jenkins；在新机器或清空 `data/` 后启动前，先确认当天是否已在别处跑过，避免重复
- **macOS 常驻**: `scripts/service.sh` 管理 launchd 服务（仅 macOS），`dev.sh` 为前台开发。plist 入口必须是 node 而非 bash：仓库在外置盘，launchd 直接启动的 `/bin/bash` 会被 TCC 拒绝（`Operation not permitted`）且不弹授权窗
- **SDK 自动更新**: Claude Agent SDK 自带 CLI，不用本机 Claude Code，版本过旧会加载不到插件（`Unknown skill`）。`dev.bat`/`start.bat`/`dev.sh`/`scripts/service.sh` 启动前运行 `scripts/update-sdk.mjs`，超过 `SDK_UPDATE_INTERVAL_DAYS` 天（默认 7，0 关闭）自动升到最新版，`tsc` 失败则回退；用 `--no-save`，lock 保持为基线版本
- **配置变更同步**: 新增/修改环境变量配置或 Slack OAuth scope 时，需同步更新 `docs/setup-guide.md` 与 `.env.example` 两处
- **设计/计划文档**: 非平凡功能走 `docs/superpowers/specs/<YYYY-MM-DD>-<feature>-design.md`（设计） → `docs/superpowers/plans/<YYYY-MM-DD>-<feature>.md`（实现计划）流程
- **Slash 前缀转义**: `handleClaude` 在透传给 Claude Agent SDK 前，对以 `/` 开头的 prompt 前置一个空格，避免 SDK 把 `/foo:bar` 当作 skill 调用返回 `Unknown skill`；例外由 `src/commands/index.ts` 的 `SKILL_PREFIXES` 表驱动（`toPrompt()`）：`头脑风暴`→`/mattpocock-skills:grilling`、`bug修复`→`/mattpocock-skills:diagnosing-bugs`、`规划`→`/mattpocock-skills:wayfinder`、`收尾`→`/finish-task`（`CLAUDE_PROJECT_DIR` 项目内的 `.claude/skills/finish-task`）、`压缩`→`/compact`（内建命令，压缩当前 thread 会话上下文）、`ask-matt`→`/mattpocock-skills:ask-matt`、`to-tickets`→`/mattpocock-skills:to-tickets`（这两个仅 Claude，Codex 无映射）。命中条件是消息**等于**触发词或以「触发词+空白」开头（空格、换行、全角空格均可，不区分大小写，判定在 `src/utils/prefix.ts`，Codex 与 `直接` 共用），替换后保持斜杠开头从而真正触发（不前置空格），分隔符统一成一个空格（SDK 按空格切命令名）。新增映射往表里加一行即可生效，文档与 Codex 侧按「命令变更同步」处理。**注意**：skill 能被解析的前提是 `src/services/claude.ts` 的 SDK `options` 设了 `settingSources: ['user', 'project']`——缺 `user` 不读 `~/.claude` 的 `enabledPlugins`，任何 `/plugin:skill` 都会返回 `Unknown skill`；缺 `project` 不加载工作目录的 `.claude/skills`（及项目 CLAUDE.md、hooks），`/finish-task` 这类项目 skill 同样 `Unknown skill`
- **Claude 完成通知**: `handleClaude` 透传链路在成功结束（`✅`）或失败（`❌`）后，会在同一 thread 独立 `postMessage` 一条 `<@user> ✅|❌` 消息，用于触发 Slack 推送通知；该行为仅作用于 Claude，不涉及 Gemini 等其他命令；`postMessage` 自身失败仅 `log.warn`，不中断主流程
- **命令变更同步**: 新增/修改/删除命令时，需同步更新以下位置：
  1. `src/commands/help.ts` — 帮助文本中的命令列表
  2. `src/commands/index.ts` — `COMMAND_ALIASES` 别名 + 路由正则 + handler 分支
  3. `CLAUDE.md` — 命令路由说明
  4. `docs/setup-guide.md` — 中文配置指南中的命令列表
  5. 增删 `SKILL_PREFIXES` 触发词时，另查 Codex 侧：`src/services/codex.ts` 的 `codexPrompt()`、`docs/codex-integration.md` 快捷词表、`tests/codex.test.ts`；最后用 `git grep <触发词>` 确认无遗漏
