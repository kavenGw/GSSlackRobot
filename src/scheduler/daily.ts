import { hasRunToday, markRunToday } from '../utils/scheduler-guard.js';
import { log } from '../utils/logger.js';

export interface DailyTask {
  key: string;
  label: string;
  hour: number;
  minute: number;
  run: () => Promise<void>;
}

// 每天定点执行；启动时已过点且当天未执行则立即补跑。失败只记日志，等次日或下次启动
export async function scheduleDaily(task: DailyTask): Promise<void> {
  const { key, label, hour, minute, run } = task;

  async function execute() {
    try {
      await run();
      await markRunToday(key);
      log.info(`${label} 已执行`);
    } catch (err) {
      log.error(`${label} 执行失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function arm(target: Date) {
    const delay = Math.max(0, target.getTime() - Date.now());
    log.info(`${label} 将在 ${Math.round(delay / 60000)} 分钟后执行`);
    setTimeout(() => {
      // 从本次目标时间推算次日，避免定时器略早触发时同一天重复执行
      arm(nextAfterNow(target));
      void execute();
    }, delay);
  }

  const today = new Date();
  today.setHours(hour, minute, 0, 0);
  if (Date.now() < today.getTime()) {
    arm(today);
    return;
  }

  arm(nextAfterNow(today));
  if (await hasRunToday(key)) {
    log.info(`${label} 今天已执行，跳过`);
    return;
  }
  log.info(`${label} 已过点，立即执行`);
  await execute();
}

function nextAfterNow(target: Date): Date {
  const next = new Date(target);
  do {
    next.setDate(next.getDate() + 1);
  } while (next.getTime() <= Date.now());
  return next;
}
