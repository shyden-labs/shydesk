/**
 * Seeds DEV with one ShyTalk ticket and one appeal that always exist, for ShyTalk's
 * after-deploy smoke (shyden-labs/shydesk#449, for shyden-labs/ShyTalk#700 AC2), and one
 * read-only view ticket per product with a two-message conversation, for each product's CI to
 * open a real ticket view (shyden-labs/shydesk#493, for shyden-labs/yawelo-idle#1489).
 *
 *   node scripts/dev-fixture.ts <tokens-file> [--views]
 *
 * With --views it seeds, or re-keys, only the view tickets and writes only their tokens, so a
 * product's view ticket can be added without re-keying the smoke tokens ShyTalk's DEV secrets hold.
 *
 * An open ticket never expires (retention starts at close, src/tickets/status.ts) and a
 * punishment never lifted or appealed keeps can_appeal true (src/appeals/appeals.ts), so the
 * rows are seeded once, by fixed ids. Running it again re-keys and reopens the same rows and
 * clears any appeal made on them. Only the tokens' SHA-256 hashes go into the database; the
 * tokens go to <tokens-file>, owner-only, for ShyTalk's `dev` environment secrets. It writes
 * to the ShyDesk Non-Prod database alone, with nothing to name another, and it mails nothing
 * and sends nothing to ShyTalk.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runIfEntry } from './cli.ts';
import { commandPath, FIXED_DIRS } from './command-path.ts';
import { hashKey } from '../src/products.ts';
import { newToken } from '../src/tickets/create.ts';
import { VIEW_FIXTURE_PREFIX } from '../src/customer/view-fixture.ts';

/** The "ShyDesk Non-Prod" Cloudflare account and its `shydesk` database (wrangler.jsonc, env.dev). */
export const DEV_ACCOUNT_ID = '5bf57d1deff03bfbb596674c1bdb30d4';
export const DEV_DATABASE_ID = '482eef16-a848-488a-a1fa-e859031aabd1';

export const FIXTURE = {
  ticketId: 'smoke-shytalk-ticket',
  messageId: 'smoke-shytalk-message',
  reportTicketId: 'smoke-shytalk-report',
  punishmentId: 'smoke-shytalk-punishment',
};

/**
 * One view ticket per product, by fixed id, for that product's CI to open a real ticket view
 * (shyden-labs/shydesk#493): the customer reply route refuses it (src/customer/view-fixture.ts).
 */
export const VIEW_PRODUCTS = ['shytalk', 'yawelo-idle', 'shyden-co-uk'] as const;
export type ViewProduct = (typeof VIEW_PRODUCTS)[number];
export const viewTicketId = (product: string): string => `${VIEW_FIXTURE_PREFIX}${product}-ticket`;
const viewTokenName = (product: ViewProduct): string => `SHYDESK_VIEW_TICKET_TOKEN_${product.toUpperCase().replaceAll('-', '_')}`;

// RFC 2606 reserves example.com, so a reply sent by hand from the desk reaches nobody.
const EMAIL = 'smoke-fixture@example.com';

export interface Statement {
  sql: string;
  params: string[];
}

const SEQ = `INSERT INTO counters (key, value) VALUES ('feed_seq', 1) ON CONFLICT (key) DO UPDATE SET value = value + 1`;

const TICKET = `INSERT INTO tickets (id, product_id, type_id, status, customer_email, subject, category, fields_json, token_hash, created_at, updated_at, seq)
  VALUES (?, ?, ?, 'open', ?, ?, ?, '{}', ?, ?, ?, (SELECT value FROM counters WHERE key = 'feed_seq'))
  ON CONFLICT (id) DO UPDATE SET status = 'open', closed_at = NULL, text_deleted_at = NULL,
    token_hash = excluded.token_hash, updated_at = excluded.updated_at, seq = excluded.seq`;

const MESSAGE = `INSERT INTO messages (id, ticket_id, author, staff_email, body, created_at) VALUES (?, ?, 'customer', NULL, ?, ?)
  ON CONFLICT (id) DO UPDATE SET body = excluded.body`;

const STAFF_MESSAGE = `INSERT INTO messages (id, ticket_id, author, staff_email, body, created_at) VALUES (?, ?, 'staff', ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET body = excluded.body`;

// The rep reply's sender: a reserved address, like the customer's.
const REP_EMAIL = 'view-fixture@example.com';

const REPORT = `INSERT INTO reports (ticket_id, product_id, reporter_id, item_kind, item_id, subject_user_id, reason, context_json)
  VALUES (?, ?, 'smoke-reporter', 'message', 'smoke-message', 'smoke-subject', 'spam', '{}')
  ON CONFLICT (ticket_id) DO NOTHING`;

const PUNISHMENT = `INSERT INTO punishments (id, product_id, report_ticket_id, subject_user_id, punishment_key, label, duration_seconds, applied_by, created_at, send_state, appeal_token_hash)
  VALUES (?, ?, ?, 'smoke-subject', ?, 'Warning', NULL, 'smoke-fixture', ?, 'applied', ?)
  ON CONFLICT (id) DO UPDATE SET lifted_at = NULL, lifted_by = NULL, lift_state = NULL, lift_error = NULL,
    send_state = 'applied', appeal_token_hash = excluded.appeal_token_hash`;

/** The statements that seed, or re-key and reopen, the view tickets alone. Every value is a parameter. */
export function viewBatch(h: { viewTokenHashes: Record<ViewProduct, string>; now: number }): Statement[] {
  const now = String(h.now);
  const view = (product: ViewProduct): Statement[] => {
    const id = viewTicketId(product);
    return [
      { sql: SEQ, params: [] },
      {
        sql: TICKET,
        params: [id, product, `${product}:support`, EMAIL, 'Example ticket', 'view', h.viewTokenHashes[product], now, now],
      },
      { sql: MESSAGE, params: [`${id}-customer`, id, 'The app closes when the shop opens.', now] },
      {
        sql: STAFF_MESSAGE,
        params: [`${id}-staff`, id, REP_EMAIL, 'Thanks for the report. A fix is on its way.', String(h.now + 1)],
      },
    ];
  };
  return VIEW_PRODUCTS.flatMap(view);
}

/** The statements that seed, or re-key and reopen, the fixture. Every value is a parameter. */
export function fixtureBatch(h: {
  ticketTokenHash: string;
  appealTokenHash: string;
  viewTokenHashes: Record<ViewProduct, string>;
  now: number;
}): Statement[] {
  const now = String(h.now);
  const ticket = (id: string, type: string, subject: string, hash: string): Statement[] => [
    { sql: SEQ, params: [] },
    { sql: TICKET, params: [id, 'shytalk', type, EMAIL, subject, 'smoke', hash, now, now] },
  ];
  return [
    ...viewBatch(h),
    ...ticket(FIXTURE.ticketId, 'shytalk:support', 'Smoke check ticket', h.ticketTokenHash),
    {
      sql: MESSAGE,
      params: [FIXTURE.messageId, FIXTURE.ticketId, 'Standing ticket for the after-deploy smoke on DEV.', now],
    },
    // The report ticket's token is never handed out: a fresh random hash keeps the column unique.
    ...ticket(FIXTURE.reportTicketId, 'shytalk:report', 'Smoke check report', `${h.appealTokenHash}:report`),
    { sql: REPORT, params: [FIXTURE.reportTicketId, 'shytalk'] },
    { sql: 'DELETE FROM appeals WHERE punishment_id = ?', params: [FIXTURE.punishmentId] },
    {
      sql: PUNISHMENT,
      params: [FIXTURE.punishmentId, 'shytalk', FIXTURE.reportTicketId, 'warning', now, h.appealTokenHash],
    },
  ];
}

// cf is installed beside node (`npm install --global cf`).
const cfPath = (): string => commandPath('cf', { dirs: [dirname(process.execPath), ...FIXED_DIRS] });

export async function main(args: string[], now = Date.now()): Promise<number> {
  const [file, option, ...rest] = args;
  const viewsOnly = option === '--views';
  if (file === undefined || (option !== undefined && !viewsOnly) || rest.length > 0) {
    throw new Error('usage: node scripts/dev-fixture.ts <tokens-file> [--views]');
  }
  const ticketToken = newToken();
  const appealToken = newToken();
  const viewTokens = Object.fromEntries(VIEW_PRODUCTS.map((product) => [product, newToken()])) as Record<ViewProduct, string>;
  const viewTokenHashes = Object.fromEntries(
    await Promise.all(VIEW_PRODUCTS.map(async (product) => [product, await hashKey(viewTokens[product])])),
  ) as Record<ViewProduct, string>;
  const batch = viewsOnly
    ? viewBatch({ viewTokenHashes, now })
    : fixtureBatch({
        ticketTokenHash: await hashKey(ticketToken),
        appealTokenHash: await hashKey(appealToken),
        viewTokenHashes,
        now,
      });
  const answer = execFileSync(cfPath(), ['d1', 'query', DEV_DATABASE_ID, '--batch', JSON.stringify(batch)], {
    encoding: 'utf8',
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: DEV_ACCOUNT_ID },
  });
  const results = JSON.parse(answer) as { success: boolean }[];
  if (!results.every((r) => r.success)) throw new Error(`dev-fixture: the seeding did not take: ${answer}`);
  const views = VIEW_PRODUCTS.map((product) => `${viewTokenName(product)}=${viewTokens[product]}\n`).join('');
  const smoke = viewsOnly ? '' : `SHYDESK_SMOKE_TICKET_TOKEN=${ticketToken}\nSHYDESK_SMOKE_APPEAL_TOKEN=${appealToken}\n`;
  writeFileSync(file, `${smoke}${views}`, { mode: 0o600 });
  console.log(`dev-fixture: seeded DEV; tokens written to ${file}`);
  return 0;
}

await runIfEntry(import.meta.url, main);
