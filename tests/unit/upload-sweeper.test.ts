import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { UNATTACHED_EXPIRES_MS, UPLOAD_ABANDONED_MS } from '../../src/desk/overdue.ts';
import { UploadSweeper } from '../../src/uploads/sweeper.ts';
import { standInDb, type Answer } from './d1-stand-in.ts';

// The one Durable Object that clears abandoned uploads at their due time even on a quiet
// desk (shyden-labs/shydesk#492 AC1, AC2): starting an upload arms it, it keeps the earliest
// alarm, and when it fires it clears what is due and re-arms at the next due time, or sets
// nothing when nothing is left, so an idle ShyDesk costs nothing.

const NOW = Date.UTC(2026, 11, 29, 12);

/** Durable Object storage stand-in: just the one alarm. */
function storage(initial: number | null = null) {
  let alarm: number | null = initial;
  return {
    alarm: () => alarm,
    api: {
      getAlarm: () => Promise.resolve(alarm),
      setAlarm: (at: number) => {
        alarm = at;
        return Promise.resolve();
      },
      deleteAlarm: () => {
        alarm = null;
        return Promise.resolve();
      },
    },
  };
}

type Row = { id: string; r2_key: string; thumb_key: string | null; r2_upload_id: string | null; state: string };

/**
 * A desk whose clearing reads answer `pending` and `unattached`. Its next due time read answers `next`
 * when asked for one after now, and `overdue` (an upload that is already late) when asked with no bound.
 * With `failing`, every object delete rejects.
 */
function world(pending: Row[], unattached: Row[], next: number | null, { overdue = next, failing = false } = {}) {
  const answer: Answer = (sql, values) => {
    if (sql.includes('MIN(')) return [{ due: values.includes(NOW) ? next : overdue }];
    if (sql.includes("state = 'pending'") && sql.includes('LIMIT')) return pending;
    if (sql.includes("state = 'stored'") && sql.includes('LIMIT')) return unattached;
    return [];
  };
  const db = standInDb(answer);
  const deleted: unknown[] = [];
  const aborted: string[] = [];
  const files = {
    delete: (keys: unknown) => {
      if (failing) return Promise.reject(new Error('R2 unreachable'));
      deleted.push(keys);
      return Promise.resolve();
    },
    resumeMultipartUpload: (_key: string, uploadId: string) => ({
      abort: () => {
        aborted.push(uploadId);
        return Promise.resolve();
      },
    }),
  };
  return { db, files, deleted, aborted };
}

const sweeper = (store: ReturnType<typeof storage>, env: { DB: unknown; FILES: unknown }) =>
  new UploadSweeper({ storage: store.api } as never, env as never);

const row = (id: string, state: string, uploadId: string | null = null): Row => ({
  id,
  r2_key: `shytalk/${id}`,
  thumb_key: `shytalk/thumb-${id}`,
  r2_upload_id: uploadId,
  state,
});

describe('UploadSweeper (shyden-labs/shydesk#492)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('arms its alarm at the given due time when none is set', async () => {
    const store = storage();
    const { db, files } = world([], [], null);
    await sweeper(store, { DB: db.db, FILES: files }).arm(NOW + UPLOAD_ABANDONED_MS);
    expect(store.alarm()).toBe(NOW + UPLOAD_ABANDONED_MS);
  });

  it('keeps an earlier alarm', async () => {
    const store = storage(NOW + 60_000);
    const { db, files } = world([], [], null);
    await sweeper(store, { DB: db.db, FILES: files }).arm(NOW + UPLOAD_ABANDONED_MS);
    expect(store.alarm()).toBe(NOW + 60_000);
  });

  it('moves a later alarm to the earlier due time', async () => {
    const store = storage(NOW + UNATTACHED_EXPIRES_MS);
    const { db, files } = world([], [], null);
    await sweeper(store, { DB: db.db, FILES: files }).arm(NOW + UPLOAD_ABANDONED_MS);
    expect(store.alarm()).toBe(NOW + UPLOAD_ABANDONED_MS);
  });

  it('when it fires, deletes an unattached upload past its day and aborts a pending one past its hour', async () => {
    const store = storage();
    const w = world([row('p1', 'pending', 'mp-1')], [row('u1', 'stored')], null);
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(w.aborted).toEqual(['mp-1']);
    expect(w.deleted).toEqual([['shytalk/u1', 'shytalk/thumb-u1']]);
  });

  it('re-arms at the next due time after clearing', async () => {
    const store = storage();
    const next = NOW + 5 * 60_000;
    const w = world([], [row('u1', 'stored')], next);
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(store.alarm()).toBe(next);
  });

  it('sets no alarm when nothing is left to clear', async () => {
    const store = storage();
    const w = world([], [], null);
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(store.alarm()).toBeNull();
  });

  it('re-arms for now when a full batch was cleared, since more may be due', async () => {
    const store = storage();
    const batch = ['u1', 'u2', 'u3', 'u4', 'u5'].map((id) => row(id, 'stored'));
    const w = world([], batch, null, { overdue: NOW - 1 });
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(w.deleted).toHaveLength(5);
    expect(store.alarm()).toBe(NOW);
  });

  it('leaves an upload it cannot clear for the overdue panel, with no alarm for now (no retry loop)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = storage();
    const w = world([], [row('u1', 'stored')], null, { overdue: NOW - 1, failing: true });
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(error).toHaveBeenCalledWith('upload u1 could not be expired', expect.any(Error));
    expect(store.alarm()).toBeNull();
  });

  it('reads the clock once, so an upload due while it clears is still looked for', async () => {
    const store = storage();
    const w = world([], [], null);
    // The clock moves on between reads: a second read would skip what fell due in between.
    let tick = NOW;
    vi.spyOn(Date, 'now').mockImplementation(() => (tick += 1000) - 1000);
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    const pending = w.db.statements.find((s) => s.sql.includes("state = 'pending' AND created_at <"));
    const next = w.db.statements.find((s) => s.sql.includes('MIN('));
    expect(pending?.values).toEqual([NOW - UPLOAD_ABANDONED_MS]);
    expect(next?.values).toEqual([NOW]);
  });

  it('does not re-arm for now when a full batch all failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = storage();
    const batch = ['u1', 'u2', 'u3', 'u4', 'u5'].map((id) => row(id, 'stored'));
    const later = NOW + 60_000;
    const w = world([], batch, later, { overdue: NOW - 1, failing: true });
    await sweeper(store, { DB: w.db.db, FILES: w.files }).alarm();
    expect(store.alarm()).toBe(later);
  });
});
