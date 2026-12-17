// 把本机图片发到 Slack 效果图频道，供其他工作区的 agent 调用；直接调 Slack API，不依赖 bot 进程。
// 用法：node scripts/send-images.mjs --text "<Slack mrkdwn 说明>" <图片路径>...
// 成功输出消息链接并退出 0；失败原因写 stderr 并退出 1。
import { existsSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { webApi } from '@slack/bolt';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const MAX_FILES = 10;
const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));

function checkImage(path) {
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`文件不存在：${path}`);
  if (!IMAGE_EXTS.has(extname(path).toLowerCase())) throw new Error(`不是支持的图片格式：${path}`);
  if (statSync(path).size === 0) throw new Error(`文件为空：${path}`);
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { text: { type: 'string' } },
    allowPositionals: true,
  });
  const text = values.text?.trim();
  if (!text || positionals.length === 0) {
    throw new Error('用法：node scripts/send-images.mjs --text "<说明>" <图片路径>...');
  }
  if (positionals.length > MAX_FILES) throw new Error(`一次最多发 ${MAX_FILES} 张`);
  positionals.forEach(checkImage);

  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  const { SLACK_BOT_TOKEN: token, SLACK_RENDERING_CHANNEL: channel } = process.env;
  if (!token || !channel) throw new Error('.env 缺少 SLACK_BOT_TOKEN 或 SLACK_RENDERING_CHANNEL');

  const client = new webApi.WebClient(token, { retryConfig: { retries: 2 } });
  const result = await client.filesUploadV2({
    channel_id: channel,
    initial_comment: text,
    file_uploads: positionals.map(path => ({ file: path, filename: basename(path) })),
  });
  const uploaded = result.files.flatMap(group => group.files ?? []);
  console.log(`已发送 ${uploaded.length} 张：${uploaded[0]?.permalink ?? '（无链接）'}`);
}

try {
  await main();
} catch (error) {
  const reason = error.data?.error ?? error.message;
  const hint = ['not_in_channel', 'channel_not_found'].includes(reason) ? '（在频道里 /invite bot）' : '';
  console.error(`发送失败：${reason}${hint}`);
  process.exitCode = 1;
}
