import { DurableObject } from 'cloudflare:workers';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { nextDue } from './next-due.ts';
import { clearAbandoned } from './routes.ts';

/**
 * The one Durable Object that clears abandoned uploads at their due time
 * (shyden-labs/shydesk#492), so an upload never put on a ticket is deleted even
 * when no other upload starts. Starting an upload arms it; it keeps one alarm at
 * the earliest due time and, when that fires, clears what is due and re-arms at
 * the next, or sets nothing when nothing is left: an idle ShyDesk costs nothing,
 * the same as each ticket's timer (src/timers/ticket-timer.ts).
 */

export interface UploadSweeperEnv {
  DB: D1Database;
  FILES: R2Bucket;
}

/** The one instance's name: every product shares one free storage, so one sweeper clears it all. */
export const SWEEPER_NAME = 'uploads';

export class UploadSweeper extends DurableObject<UploadSweeperEnv> {
  /** Sets the alarm to `at` unless one is already set earlier. */
  async arm(at: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(at);
  }

  override async alarm(): Promise<void> {
    // One reading of the clock for the clearing and the next due time, so nothing falls due between them unseen.
    const now = Date.now();
    const { cleared, full } = await clearAbandoned(this.env, now);
    // A full batch that cleared something may have left more due: go again at once. One that
    // cleared nothing goes on to the next due time, so a failing upload never loops.
    if (full && cleared > 0) {
      await this.ctx.storage.setAlarm(now);
      return;
    }
    const next = await nextDue(this.env.DB, now);
    if (next === null) return;
    await this.ctx.storage.setAlarm(next);
  }
}
