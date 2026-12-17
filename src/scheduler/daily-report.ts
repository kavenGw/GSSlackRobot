import type { App } from '@slack/bolt';
import { getConfig } from '../config/index.js';
import { generateDailyReport } from '../commands/daily-report.js';
import { getLatestActiveMilestone } from '../services/gitlab.js';
import { postBlocks } from '../utils/message.js';
import { scheduleDaily } from './daily.js';

export function scheduleDailyReport(slackApp: App) {
  const cfg = getConfig();
  if (!cfg.gitlab || !cfg.gitlabNotify) return;
  const channel = cfg.gitlabNotify.channel;

  void scheduleDaily({
    key: 'daily-report',
    label: 'daily-report',
    hour: 9,
    minute: 0,
    run: async () => {
      const milestone = await getLatestActiveMilestone();
      const blocks = await generateDailyReport(milestone);
      await postBlocks(slackApp.client, channel, blocks);
    },
  });
}
