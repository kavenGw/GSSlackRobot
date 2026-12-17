import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const STATE_FILE = join(process.cwd(), 'data', 'scheduler-state.json');

// 按本地日期判断“今天”，UTC 日期会让北京时间 08:00 前的执行记到前一天
function localDate(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function loadState(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(STATE_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

export async function hasRunToday(taskKey: string): Promise<boolean> {
  const state = await loadState();
  return state[taskKey] === localDate();
}

export async function clearRunToday(taskKey: string): Promise<void> {
  const state = await loadState();
  delete state[taskKey];
  await mkdir(join(process.cwd(), 'data'), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

export async function markRunToday(taskKey: string): Promise<void> {
  const state = await loadState();
  state[taskKey] = localDate();
  await mkdir(join(process.cwd(), 'data'), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}
