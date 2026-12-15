import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ExpiredRows } from './cleanup/expired-rows.js';
import { OutlookNotifications } from './outlook/outlook-notifications.js';
import { OutlookSubscriptions } from './outlook/outlook-subscriptions.js';
import { RunExecutor } from './runs/run-executor.js';
import { RunQueue } from './runs/run-queue.js';
import { TriggerPoller } from './triggers/trigger-poller.js';

export const CLAIM_INTERVAL_MS = 1_000;
export const POLL_INTERVAL_MS = 10_000;
export const SWEEP_INTERVAL_MS = 60_000;
export const CLEANUP_INTERVAL_MS = 60 * 60_000;
export const OUTLOOK_NOTIFICATIONS_INTERVAL_MS = 2_000;
export const OUTLOOK_SUBSCRIPTIONS_INTERVAL_MS = 60_000;

/**
 * The worker's clock: claims pending runs every second, reads the queued Outlook
 * notifications every 2 seconds, polls the triggers every 10 seconds, fails stale runs and
 * keeps the Outlook subscriptions every minute, deletes expired rows every hour. A round
 * that is still going when the next one is due makes that one skip.
 */
@Injectable()
export class WorkerScheduler {
  private readonly logger = new Logger(WorkerScheduler.name);
  private readonly busy = new Set<string>();

  constructor(
    private readonly executor: RunExecutor,
    private readonly poller: TriggerPoller,
    private readonly queue: RunQueue,
    private readonly expiredRows: ExpiredRows,
    private readonly outlookNotifications: OutlookNotifications,
    private readonly outlookSubscriptions: OutlookSubscriptions,
  ) {}

  @Interval(CLAIM_INTERVAL_MS)
  claimRuns(): Promise<void> {
    return this.once('claim', () => this.executor.claimAvailable());
  }

  @Interval(POLL_INTERVAL_MS)
  pollTriggers(): Promise<void> {
    return this.once('poll', () => this.poller.pollAll());
  }

  @Interval(OUTLOOK_NOTIFICATIONS_INTERVAL_MS)
  readOutlookNotifications(): Promise<void> {
    return this.once('outlook-notifications', async () => {
      const { dropped } = await this.outlookNotifications.drain();
      if (dropped > 0) {
        this.logger.warn(`Gave up ${dropped} Outlook email(s) after retries`);
      }
    });
  }

  @Interval(OUTLOOK_SUBSCRIPTIONS_INTERVAL_MS)
  keepOutlookSubscriptions(): Promise<void> {
    return this.once('outlook-subscriptions', async () => {
      const { created, renewed, ended } =
        await this.outlookSubscriptions.reconcile();
      if (created + renewed + ended > 0) {
        this.logger.log(
          `Outlook subscriptions: ${created} created, ${renewed} renewed, ${ended} ended`,
        );
      }
    });
  }

  @Interval(SWEEP_INTERVAL_MS)
  sweepStaleRuns(): Promise<void> {
    return this.once('sweep', async () => {
      const swept = await this.queue.sweepStale();
      if (swept > 0) this.logger.warn(`Failed ${swept} stale run(s)`);
    });
  }

  @Interval(CLEANUP_INTERVAL_MS)
  deleteExpiredRows(): Promise<void> {
    return this.once('cleanup', async () => {
      const deleted = await this.expiredRows.delete();
      const counts = Object.entries(deleted).filter(([, count]) => count > 0);
      if (counts.length > 0) {
        this.logger.log(
          `Deleted ${counts.map(([table, count]) => `${count} ${table}`).join(', ')}`,
        );
      }
    });
  }

  private async once(
    name: string,
    round: () => Promise<unknown>,
  ): Promise<void> {
    if (this.busy.has(name)) return;
    this.busy.add(name);
    try {
      await round();
    } catch (error) {
      this.logger.error(`The ${name} round failed: ${String(error)}`);
    } finally {
      this.busy.delete(name);
    }
  }
}
