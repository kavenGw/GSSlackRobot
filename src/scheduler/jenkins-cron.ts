import { getConfig } from '../config/index.js';
import { triggerJob } from '../services/jenkins.js';
import { scheduleDaily } from './daily.js';

export async function scheduleJenkinsCronJobs() {
  const cfg = getConfig();
  if (!cfg.jenkins?.cronJobs?.length) return;

  for (const job of cfg.jenkins.cronJobs) {
    await scheduleDaily({
      key: job.jobName,
      label: `jenkins-cron: ${job.jobName}`,
      hour: job.hour,
      minute: job.minute,
      run: async () => { await triggerJob(job.jobName); },
    });
  }
}
