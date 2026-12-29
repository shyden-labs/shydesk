import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { commandPath } from '../../scripts/command-path.ts';
import { DEV_ACCOUNT_ID, DEV_DATABASE_ID, FIXTURE, VIEW_PRODUCTS, fixtureBatch, main, viewTicketId } from '../../scripts/dev-fixture.ts';
import { isViewFixture } from '../../src/customer/view-fixture.ts';
import { hashKey } from '../../src/products.ts';

// `cf`, where it is found and the file write are stood in: a unit test starts no process, writes
// nothing and needs no cf on the machine (CI has none; shyden-labs/shydesk#449's first CI run).
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/command-path.ts', async (real) => ({
  ...(await real<typeof import('../../scripts/command-path.ts')>()),
  commandPath: vi.fn(() => '/stand-in/cf'),
}));
vi.mock('node:fs', async (real) => ({ ...(await real<typeof import('node:fs')>()), writeFileSync: vi.fn() }));
const cf = vi.mocked(execFileSync);
const write = vi.mocked(writeFileSync);

/**
 * DEV keeps one ShyTalk ticket and one appeal that ShyTalk's after-deploy smoke can open
 * (shyden-labs/shydesk#449, for shyden-labs/ShyTalk#700 AC2). An open ticket never expires and a
 * punishment never lifted or appealed keeps can_appeal true, so fixed rows seeded once stay usable.
 */

const NOW = 1_766_740_000_000;
const VIEW_HASHES = { shytalk: 'view-hash-shytalk', 'yawelo-idle': 'view-hash-yawelo', 'shyden-co-uk': 'view-hash-site' };
const HASHES = { ticketTokenHash: 'ticket-hash', appealTokenHash: 'appeal-hash', viewTokenHashes: VIEW_HASHES };

const sqlOf = (batch: { sql: string }[]): string => batch.map((s) => s.sql).join('\n');

describe('fixtureBatch', () => {
  const batch = fixtureBatch({ ...HASHES, now: NOW });
  const all = sqlOf(batch);

  it('writes an open shytalk support ticket and an open shytalk report ticket, by fixed ids', () => {
    const smoke = [FIXTURE.ticketId, FIXTURE.reportTicketId];
    const tickets = batch.filter((s) => s.sql.startsWith('INSERT INTO tickets') && smoke.includes(String(s.params[0])));
    expect(tickets).toHaveLength(2);
    expect(tickets[0]?.params).toEqual(
      expect.arrayContaining([FIXTURE.ticketId, 'shytalk', 'shytalk:support', HASHES.ticketTokenHash, String(NOW)]),
    );
    expect(tickets[1]?.params).toEqual(expect.arrayContaining([FIXTURE.reportTicketId, 'shytalk', 'shytalk:report']));
    for (const t of tickets) expect(t.sql).toContain("'open'");
  });

  it('reopens and re-keys the same rows when run again, never adding more', () => {
    for (const s of batch.filter((x) => x.sql.startsWith('INSERT'))) expect(s.sql).toContain('ON CONFLICT');
    expect(all).toMatch(/status = 'open'/);
    expect(all).toMatch(/closed_at = NULL/);
    expect(all).toMatch(/text_deleted_at = NULL/);
    expect(all).toMatch(/token_hash = excluded\.token_hash/);
  });

  it('gives the ticket a customer message, so its thread draws', () => {
    const message = batch.find((s) => s.sql.startsWith('INSERT INTO messages') && s.params[1] === FIXTURE.ticketId);
    expect(message?.sql).toContain("'customer'");
    expect(message?.params).toEqual(expect.arrayContaining([FIXTURE.messageId, FIXTURE.ticketId]));
  });

  it('files the report and a punishment never lifted and never appealed, keyed by the appeal hash', () => {
    expect(batch.find((s) => s.sql.startsWith('INSERT INTO reports'))?.params).toEqual(
      expect.arrayContaining([FIXTURE.reportTicketId, 'shytalk']),
    );
    const punishment = batch.find((s) => s.sql.startsWith('INSERT INTO punishments'));
    expect(punishment?.params).toEqual(
      expect.arrayContaining([FIXTURE.punishmentId, FIXTURE.reportTicketId, 'warning', HASHES.appealTokenHash]),
    );
    expect(punishment?.sql).toMatch(/lifted_at = NULL/);
    expect(all).toContain('DELETE FROM appeals WHERE punishment_id = ?');
  });

  it('marks the punishment applied, so nothing is sent to ShyTalk, and uses a reserved address no mail reaches', () => {
    expect(all).toContain("'applied'");
    expect(sqlOf(batch)).not.toMatch(/'sending'/);
    expect(JSON.stringify(batch)).toContain('@example.com');
  });

  it('names one view ticket per product, each a fixture the reply route refuses', () => {
    expect(VIEW_PRODUCTS).toEqual(['shytalk', 'yawelo-idle', 'shyden-co-uk']);
    for (const product of VIEW_PRODUCTS) {
      expect(viewTicketId(product)).toBe(`view-${product}-ticket`);
      expect(isViewFixture(viewTicketId(product))).toBe(true);
    }
    expect(isViewFixture(FIXTURE.ticketId)).toBe(false);
  });

  it.each(['shytalk', 'yawelo-idle', 'shyden-co-uk'] as const)(
    'writes an open %s view ticket keyed by its own hash, with a customer message then a rep reply',
    (product) => {
      const id = `view-${product}-ticket`;
      const ticket = batch.find((s) => s.sql.startsWith('INSERT INTO tickets') && s.params[0] === id);
      expect(ticket?.params).toEqual(expect.arrayContaining([id, product, `${product}:support`, VIEW_HASHES[product]]));
      expect(ticket?.sql).toContain("'open'");
      const messages = batch.filter((s) => s.sql.startsWith('INSERT INTO messages') && s.params[1] === id);
      expect(messages).toHaveLength(2);
      expect(messages[0]?.sql).toContain("'customer'");
      expect(messages[1]?.sql).toContain("'staff'");
      expect(messages[1]?.params).toContain('view-fixture@example.com');
      expect(Number(messages[0]?.params.at(-1))).toBeLessThan(Number(messages[1]?.params.at(-1)));
    },
  );

  it('passes every value as a parameter, as text', () => {
    for (const s of batch) for (const p of s.params) expect(typeof p).toBe('string');
  });
});

describe('main', () => {
  beforeEach(() => {
    cf.mockReset();
    write.mockReset();
  });

  it('refuses without the file to write the tokens to', async () => {
    await expect(main([])).rejects.toThrow('usage: node scripts/dev-fixture.ts <tokens-file> [--views]');
    expect(cf).not.toHaveBeenCalled();
  });

  it('refuses an option it does not know, seeding nothing', async () => {
    await expect(main(['/keys/fixture.env', '--view'])).rejects.toThrow('usage: node scripts/dev-fixture.ts <tokens-file> [--views]');
    expect(cf).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  // ShyTalk's DEV secrets hold the smoke tokens: adding a product's view ticket must not re-key them
  // (shyden-labs/shydesk#493).
  it('with --views seeds only the view tickets and writes only their tokens, leaving the smoke rows alone', async () => {
    cf.mockReturnValue(JSON.stringify([{ success: true }]));
    expect(await main(['/keys/views.env', '--views'], NOW)).toBe(0);

    const [, args] = cf.mock.calls[0] ?? [];
    const batch = JSON.parse(String(args?.[args.indexOf('--batch') + 1])) as { sql: string; params: string[] }[];
    const params = batch.flatMap((s) => s.params);
    for (const id of Object.values(FIXTURE)) expect(params).not.toContain(id);
    expect(sqlOf(batch)).not.toMatch(/punishments|reports|appeals/);
    for (const product of VIEW_PRODUCTS) expect(params).toContain(viewTicketId(product));

    const [path, written, mode] = write.mock.calls[0] ?? [];
    const text = typeof written === 'string' ? written : '';
    expect(path).toBe('/keys/views.env');
    expect(mode).toEqual({ mode: 0o600 });
    expect(text).not.toMatch(/SHYDESK_SMOKE_/);
    const views = ['SHYTALK', 'YAWELO_IDLE', 'SHYDEN_CO_UK'].map(
      (name) => new RegExp(`^SHYDESK_VIEW_TICKET_TOKEN_${name}=(\\S+)$`, 'm').exec(text)?.[1] ?? '',
    );
    for (const view of views) expect(view).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const view of views) expect(params).toContain(await hashKey(view));
  });

  it('seeds the ShyDesk Non-Prod database only, then writes every token owner-only', async () => {
    cf.mockReturnValue(JSON.stringify([{ success: true }]));
    expect(await main(['/keys/fixture.env'], NOW)).toBe(0);

    const [command, args, options] = cf.mock.calls[0] ?? [];
    expect(command).toBe('/stand-in/cf');
    expect(vi.mocked(commandPath)).toHaveBeenCalledWith('cf', {
      dirs: expect.arrayContaining([dirname(process.execPath)]) as unknown,
    });
    expect(args?.slice(0, 3)).toEqual(['d1', 'query', DEV_DATABASE_ID]);
    expect(DEV_DATABASE_ID).toBe('482eef16-a848-488a-a1fa-e859031aabd1');
    expect(DEV_ACCOUNT_ID).toBe('5bf57d1deff03bfbb596674c1bdb30d4');
    expect((options as { env: Record<string, string> }).env.CLOUDFLARE_ACCOUNT_ID).toBe(DEV_ACCOUNT_ID);

    const [path, written, mode] = write.mock.calls[0] ?? [];
    const text = typeof written === 'string' ? written : '';
    expect(path).toBe('/keys/fixture.env');
    expect(mode).toEqual({ mode: 0o600 });
    const ticket = /^SHYDESK_SMOKE_TICKET_TOKEN=(\S+)$/m.exec(text)?.[1] ?? '';
    const appeal = /^SHYDESK_SMOKE_APPEAL_TOKEN=(\S+)$/m.exec(text)?.[1] ?? '';
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(appeal).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ticket).not.toBe(appeal);
    const views = ['SHYTALK', 'YAWELO_IDLE', 'SHYDEN_CO_UK'].map(
      (name) => new RegExp(`^SHYDESK_VIEW_TICKET_TOKEN_${name}=(\\S+)$`, 'm').exec(text)?.[1] ?? '',
    );
    for (const view of views) expect(view).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set([ticket, appeal, ...views]).size).toBe(5);

    const batch = JSON.parse(String(args?.[args.indexOf('--batch') + 1])) as { params: string[] }[];
    const params = batch.flatMap((s) => s.params);
    expect(params).toContain(await hashKey(ticket));
    expect(params).toContain(await hashKey(appeal));
    for (const view of views) expect(params).toContain(await hashKey(view));
    expect(text).not.toContain(await hashKey(ticket));
  });

  it("fails naming cf's answer, and writes no tokens, when the seeding did not take", async () => {
    cf.mockReturnValue(JSON.stringify([{ success: false, errors: ['no such table'] }]));
    await expect(main(['/keys/fixture.env'], NOW)).rejects.toThrow(/did not take.*no such table/);
    expect(write).not.toHaveBeenCalled();
  });
});
