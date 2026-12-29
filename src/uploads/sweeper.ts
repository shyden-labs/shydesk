import { DurableObject } from 'cloudflare:workers';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { UNATTACHED_EXPIRES_MS, UPLOAD_ABANDONED_MS } from '../desk/overdue.ts';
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

/** The earliest time any upload is due to be cleared, or null when none is waiting. */
const NEXT_DUE = `SELECT MIN(due) AS due FROM (
  SELECT created_at + ${String(UPLOAD_ABANDONED_MS)} AS due FROM attachments WHERE state = 'pending'
  UNION ALL
  SELECT created_at + ${String(UNATTACHED_EXPIRES_MS)} FROM attachments WHERE state = 'stored' AND ticket_id IS NULL
)`;

export class UploadSweeper extends DurableObject<UploadSweeperEnv> {
  /** Sets the alarm to `at` unless one is already set earlier. */
  async arm(at: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(at);
  }

  override async alarm(): Promise<void> {
    await clearAbandoned(this.env);
    const next = await this.env.DB.prepare(NEXT_DUE).first<{ due: number | null }>();
    if (next?.due == null) return;
    // A due time already passed means more than one batch was due: go again at once.
    await this.ctx.storage.setAlarm(Math.max(next.due, Date.now()));
  }
}
