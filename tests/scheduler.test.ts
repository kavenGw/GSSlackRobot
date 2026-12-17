import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOUR = 3_600_000;
// guard 的文件读写不受 mock 定时器影响，用真实 setTimeout 等待其落盘
const realSetTimeout = setTimeout;
const flush = () => new Promise<void>(resolve => { realSetTimeout(resolve, 50); });

test('daily task catches up once, repeats every day and survives failures', async () => {
  const originalDir = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'gs-scheduler-test-'));
  process.chdir(dir);
  // STATE_FILE 在模块加载时按 cwd 确定，须切换目录后再导入
  const { scheduleDaily } = await import('../src/scheduler/daily.js');
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 0, 5, 7, 0) });
  try {
    let runs = 0;
    let fail = false;
    const task = {
      key: 'job', label: 'job', hour: 6, minute: 0,
      run: async () => { runs++; if (fail) throw new Error('boom'); },
    };

    await scheduleDaily(task);
    assert.equal(runs, 1, '已过点立即补跑');

    mock.timers.tick(22 * HOUR);
    await flush();
    assert.equal(runs, 1, '次日未到点不执行');

    fail = true;
    mock.timers.tick(HOUR);
    await flush();
    assert.equal(runs, 2, '次日到点执行');

    fail = false;
    mock.timers.tick(24 * HOUR);
    await flush();
    assert.equal(runs, 3, '失败后第三天仍执行');

    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 0, 7, 9, 0) });
    await scheduleDaily(task);
    assert.equal(runs, 3, '08:00 前执行过，当天重启不重复');
  } finally {
    mock.timers.reset();
    process.chdir(originalDir);
    await rm(dir, { recursive: true, force: true });
  }
});
