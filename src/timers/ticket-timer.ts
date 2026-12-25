import { DurableObject } from 'cloudflare:workers';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { timerPlan, writeStatus, type Kind, type TimerPlan } from '../tickets/status.ts';
import { pingTimers } from './ping.ts';
import { deleteAttachments, deleteText } from './retention.ts';

/**
 * One ticket's timer (shyden-labs/shydesk#22), a Durable Object named by the
 * ticket id: it keeps each kind's due time in its storage and one alarm at the
 * earliest, so expiry runs at its exact time with no scheduled job, and an idle
 * ShyDesk costs nothing. When the alarm fires it re-reads the ticket, so a
 * timer for a ticket that changed in between does nothing.
 *
 * A failure is logged and not retried: the item stays stored past its due date
 * and the admin desk's overdue panel (src/desk/overdue.ts) shows it, to be fixed
 * by its cause. With TIMER_PING_URL set, the operator is told too (shyden-labs/shydesk#430).
 */

export interface TicketTimerEnv {
  DB: D1Database;
  /** Bound once R2 is enabled (shyden-labs/shydesk#35, shyden-labs/shydesk#20); until then no attachment can be stored. */
  FILES?: R2Bucket;
  /** The Healthchecks.io check told how each alarm went, a secret (shyden-labs/shydesk#430); unset, nothing is sent. */
  TIMER_PING_URL?: string;
}

const KINDS: Kind[] = ['autoclose', 'attachments', 'text', 'clear'];
const due = (kind: Kind): string => `due:${kind}`;

export class TicketTimer extends DurableObject<TicketTimerEnv> {
  private get storage() {
    return this.ctx.storage;
  }

  /** Applies a status change's plan to this ticket's timer. */
  async apply(ticketId: string, plan: TimerPlan): Promise<void> {
    await this.storage.put('ticket', ticketId);
    await this.write(plan);
  }

  override async alarm(): Promise<void> {
    const ticketId = await this.storage.get<string>('ticket');
    if (ticketId === undefined) return;
    const now = Date.now();
    const results = await this.fire(KINDS, ticketId, now);
    await this.arm();
    if (this.env.TIMER_PING_URL !== undefined && results.length > 0) {
      await pingTimers(this.env.TIMER_PING_URL, !results.includes(false));
    }
  }

  /**
   * Runs each due timer in KINDS order on purpose: each is cleared before it runs, and one failing
   * does not stop the next (shyden-labs/shydesk#185). Each step starts the next, so no loop awaits (shyden-labs/shydesk#291).
   * Answers whether each timer that was due worked.
   */
  private async fire(kinds: readonly Kind[], ticketId: string, now: number): Promise<boolean[]> {
    const [kind, ...rest] = kinds;
    if (kind === undefined) return [];
    const results: boolean[] = [];
    const at = await this.storage.get<number>(due(kind));
    if (at !== undefined && at <= now) {
      await this.storage.delete(due(kind));
      try {
        await this.run(kind, ticketId, now);
        results.push(true);
      } catch (error) {
        results.push(false);
        console.error(`ticket ${ticketId}: ${kind} timer failed: ${(error as Error).message}`);
      }
    }
    return [...results, ...(await this.fire(rest, ticketId, now))];
  }

  private async run(kind: Kind, ticketId: string, now: number): Promise<void> {
    switch (kind) {
      case 'autoclose': {
        const keep = await writeStatus(this.env.DB, ticketId, 'closed', now, 'waiting');
        if (keep !== null) await this.write(timerPlan('closed', keep, now));
        return;
      }
      case 'attachments':
        return deleteAttachments(this.env.DB, this.env.FILES, ticketId, now);
      case 'text':
        return deleteText(this.env.DB, this.env.FILES, ticketId, now);
      case 'clear':
        // A dev test ticket (shyden-labs/shydesk#254): closed from any status, then its text goes now. Holds still keep it.
        await writeStatus(this.env.DB, ticketId, 'closed', now);
        return deleteText(this.env.DB, this.env.FILES, ticketId, now);
    }
  }

  private async write(plan: TimerPlan): Promise<void> {
    // Cancels land before the new times (shyden-labs/shydesk#185); within each, the keys are independent (shyden-labs/shydesk#291).
    await Promise.all(plan.cancel.map((kind) => this.storage.delete(due(kind))));
    await Promise.all(Object.entries(plan.schedule).map(([kind, at]) => this.storage.put(due(kind as Kind), at)));
    await this.arm();
  }

  /** Sets the alarm to the earliest due time left, or removes it when none is. */
  private async arm(): Promise<void> {
    const left = [...(await this.storage.list<number>({ prefix: 'due:' })).values()];
    if (left.length === 0) await this.storage.deleteAlarm();
    else await this.storage.setAlarm(Math.min(...left));
  }
}
