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

/**
 * The earliest time after ?1 (now) that an upload is due to be cleared, or null when none is waiting.
 * An upload already late was in this alarm's clearing and failed: it is left for the admin desk's
 * overdue panel, never retried in a loop (shyden-labs/shydesk#185).
 */
const NEXT_DUE = `SELECT MIN(due) AS due FROM (
  SELECT created_at + ${String(UPLOAD_ABANDONED_MS)} AS due FROM attachments WHERE state = 'pending'
  UNION ALL
  SELECT created_at + ${String(UNATTACHED_EXPIRES_MS)} FROM attachments WHERE state = 'stored' AND ticket_id IS NULL
) WHERE due > ?1`;

/** The earliest time an upload is next due to be cleared, as NEXT_DUE reads it, or null when none is waiting. */
export async function nextDue(db: D1Database, now: number): Promise<number | null> {
  const next = await db.prepare(NEXT_DUE).bind(now).first<{ due: number | null }>();
  return next?.due ?? null;
}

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
