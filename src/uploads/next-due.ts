import type { D1Database } from '@cloudflare/workers-types';
import { UNATTACHED_EXPIRES_MS, UPLOAD_ABANDONED_MS } from '../desk/overdue.ts';

// The upload sweeper's next due time (shyden-labs/shydesk#492), kept apart from the Durable
// Object in sweeper.ts so code outside the Workers runtime (the integration suite) can read it.

/**
 * The earliest time at or after ?1 (now) that an upload is due to be cleared, or null when none is
 * waiting. Clearing takes only those due before now, so one due at now waits for the next alarm.
 * An upload already late was in this alarm's clearing and failed: it is left for the admin desk's
 * overdue panel (shyden-labs/shydesk#22 AC3), never retried in a loop.
 */
const NEXT_DUE = `SELECT MIN(due) AS due FROM (
  SELECT created_at + ${String(UPLOAD_ABANDONED_MS)} AS due FROM attachments WHERE state = 'pending'
  UNION ALL
  SELECT created_at + ${String(UNATTACHED_EXPIRES_MS)} FROM attachments WHERE state = 'stored' AND ticket_id IS NULL
) WHERE due >= ?1`;

/** The earliest time an upload is next due to be cleared, as NEXT_DUE reads it, or null when none is waiting. */
export async function nextDue(db: D1Database, now: number): Promise<number | null> {
  const next = await db.prepare(NEXT_DUE).bind(now).first<{ due: number | null }>();
  return next?.due ?? null;
}
