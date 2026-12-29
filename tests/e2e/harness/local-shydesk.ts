/**
 * The local ShyDesk the e2e suite runs against (shyden-labs/shydesk#19):
 * this branch's Worker under `wrangler dev` with a local D1, so a pull
 * request tests its own code, not what Non-Prod last deployed. Its seed has
 * a demo product allowed only on the suite's origin and a second product
 * allowed only elsewhere, and the demo page (demo-host/public/index.html) is
 * served with its piece pointed at this ShyDesk.
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import { TARGETS } from './targets.ts';

/** The ShyDesk the demo page loads the piece from when deployed. */
export const NON_PROD_SHYDESK = 'https://shydesk.shydesk-non-prod.workers.dev';
export const SHYDESK_PORT = 8787;

/** Cloudflare's published always-pass Turnstile test keys. */
/** The rep the suite signs in as, granted both seeded products. */
export const E2E_REP = 'e2e-rep@example.com';
export const E2E_ACCESS_TEAM = 'shydesk-e2e.example';
export const E2E_ACCESS_AUD = 'shydesk-e2e';

/** The private link's token of the seeded ticket, whose one attachment has been removed. */
export const SEEDED_TICKET_TOKEN = 'e2e-seeded-ticket-token';

/** The private link's token of the seeded ticket holding one stored photo (shyden-labs/shydesk#471). */
export const SEEDED_PHOTO_TICKET_TOKEN = 'e2e-seeded-photo-ticket-token';

/** The stored photo's id, and the keys its file and preview are put at in the local bucket. */
const STORED_PHOTO = 'seeded-stored-photo';
const STORED_PHOTO_FILE = `demo/files/${STORED_PHOTO}`;
const STORED_PHOTO_THUMB = `demo/thumbs/${STORED_PHOTO}`;
const STORED_PHOTO_PATH = fileURLToPath(new URL('../../fixtures/media/photo.jpg', import.meta.url));

/** Each object the suite puts in the local bucket before ShyDesk starts: its key and the file it holds. */
export function seededFiles(): { key: string; path: string }[] {
  return [
    { key: STORED_PHOTO_FILE, path: STORED_PHOTO_PATH },
    { key: STORED_PHOTO_THUMB, path: STORED_PHOTO_PATH },
  ];
}

/** Encrypts only the local throwaway tickets of a test run. */
const TEST_TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const TEST_SITE_KEY = '1x00000000000000000000AA';
const TEST_SECRET = '1x0000000000000000000000000000000AA';

const PLAIN_ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/;
const PRODUCT_ID = /^[a-z0-9-]+$/;

/** The suite's own host on the ShyDesk port: localhost on desktop, the LAN address for the iPhone. */
export function shydeskOrigin(suiteOrigin: string): string {
  const url = new URL(suiteOrigin);
  url.port = String(SHYDESK_PORT);
  return url.origin;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The ban notice token of the seeded punishment `target` appeals (shyden-labs/shydesk#61): one each, as all share one ShyDesk. */
export const seededAppealToken = (target: string): string => `e2e-appeal-${target}`;

/** The ban notice token whose appeal form the reserved-height test opens and never sends (shyden-labs/shydesk#465). */
export const measuredAppealToken = (browser: string): string => `e2e-measured-appeal-${browser}`;

/** Every target that appeals: the WebdriverIO targets and the Playwright browsers (shyden-labs/shydesk#176), once each. */
const APPEALING = [...new Set<string>([...TARGETS, ...desktopProjects().map((project) => project.name ?? '')])];

/** The demo product's one extra field in each language, read back by Google Cloud Translation (shyden-labs/shydesk#309). */
export const DEVICE_WORDS = {
  id: { label: 'Perangkat' },
  th: { label: 'อุปกรณ์' },
  vi: { label: 'Thiết bị' },
  zh: { label: '设备' },
};

/** The seed for the local D1, after the migrations; the demo product is also allowed on `otherOrigins`. */
export function seedSql(suiteOrigin: string, otherOrigins: readonly string[] = []): string {
  const allowed = [...new Set([suiteOrigin, ...otherOrigins])];
  for (const origin of allowed) if (!PLAIN_ORIGIN.test(origin)) throw new Error(`${origin} is not a plain origin`);
  const product = (id: string, name: string, origins: readonly string[], testOrigins: readonly string[] = [], page = '/support/ticket') =>
    `INSERT INTO products (id, name, sender_address, ticket_page_url, allowed_origins_json, test_origins_json, monthly_email_share, privacy_url_en, privacy_url_id, created_at) VALUES ` +
    `('${id}', '${name}', 'no-reply@example.com', '${origins[0] ?? ''}${page}', '${JSON.stringify(origins)}', '${JSON.stringify(testOrigins)}', 100, '${origins[0] ?? ''}/privacy-en.html', '${origins[0] ?? ''}/privacy-id.html', 0);`;
  const fields = JSON.stringify([{ label: 'Device', kind: 'text', required: true, words: DEVICE_WORDS }]);
  return [
    product('demo', 'Demo', allowed),
    product('demo-elsewhere', 'Elsewhere', ['https://elsewhere.example']),
    // Its TEST site is the suite, its live site elsewhere (shyden-labs/shydesk#263).
    // Its ticket page names it, as the suite's ticket page shows the product its query asks for.
    product('demo-test', 'Demo Test', ['https://live.demo-test.example'], allowed, '/support/ticket?product=demo-test'),
    `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES ('demo:support', 'demo', 'support', 'Support', '${fields}', '[]', 1);`,
    `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES ('demo-elsewhere:support', 'demo-elsewhere', 'support', 'Support', '[]', '[]', 1);`,
    `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES ('demo-test:support', 'demo-test', 'support', 'Support', '[]', '[]', 1);`,
    `INSERT INTO tickets (id, product_id, type_id, status, customer_email, subject, category, fields_json, token_hash, created_at, updated_at, seq) VALUES ('seeded', 'demo', 'demo:support', 'closed', 'e2e@example.com', 'Seeded', 'bug', '{}', '${sha256(SEEDED_TICKET_TOKEN)}', 0, 0, 0);`,
    `INSERT INTO messages (id, ticket_id, author, staff_email, body, created_at) VALUES ('seeded-message', 'seeded', 'customer', NULL, 'See the attached photo.', 0);`,
    `INSERT INTO attachments (id, product_id, ticket_id, message_id, r2_key, thumb_key, mime, bytes, state, created_at) VALUES ('seeded-photo', 'demo', 'seeded', 'seeded-message', 'gone', 'gone-thumb', 'image/jpeg', 1, 'deleted', 0);`,
    `INSERT INTO tickets (id, product_id, type_id, status, customer_email, subject, category, fields_json, token_hash, created_at, updated_at, seq) VALUES ('seeded-photo', 'demo', 'demo:support', 'open', 'e2e@example.com', 'Seeded photo', 'bug', '{}', '${sha256(SEEDED_PHOTO_TICKET_TOKEN)}', 0, 0, 2);`,
    `INSERT INTO messages (id, ticket_id, author, staff_email, body, created_at) VALUES ('seeded-photo-message', 'seeded-photo', 'customer', NULL, 'The photo is attached.', 0);`,
    `INSERT INTO attachments (id, product_id, ticket_id, message_id, r2_key, thumb_key, mime, bytes, state, created_at) VALUES ('${STORED_PHOTO}', 'demo', 'seeded-photo', 'seeded-photo-message', '${STORED_PHOTO_FILE}', '${STORED_PHOTO_THUMB}', 'image/jpeg', 3010902, 'stored', 0);`,
    `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES ('demo:report', 'demo', 'report', 'Report', '[]', '["Cheating"]', 1);`,
    `INSERT INTO tickets (id, product_id, type_id, status, customer_email, subject, category, fields_json, token_hash, created_at, updated_at, seq) VALUES ('seeded-report', 'demo', 'demo:report', 'closed', '', 'Cheating: player p-2', 'Cheating', '{}', '${sha256('e2e-unused-report-token')}', 0, 0, 0);`,
    ...APPEALING.map(
      (target) =>
        `INSERT INTO punishments (id, product_id, report_ticket_id, subject_user_id, punishment_key, label, duration_seconds, applied_by, created_at, send_state, appeal_token_hash) VALUES ('seeded-ban-${target}', 'demo', 'seeded-report', 'p-2', 'ban-7d', 'Ban 7 days', 604800, '${E2E_REP}', 0, 'applied', '${sha256(seededAppealToken(target))}');`,
    ),
    ...desktopProjects().map(
      ({ name = '' }) =>
        `INSERT INTO punishments (id, product_id, report_ticket_id, subject_user_id, punishment_key, label, duration_seconds, applied_by, created_at, send_state, appeal_token_hash) VALUES ('measured-ban-${name}', 'demo', 'seeded-report', 'p-2', 'ban-7d', 'Ban 7 days', 604800, '${E2E_REP}', 0, 'applied', '${sha256(measuredAppealToken(name))}');`,
    ),
    `INSERT INTO staff (email, role, created_at) VALUES ('${E2E_REP}', 'rep', 0);`,
    `INSERT INTO staff_products (email, product_id) VALUES ('${E2E_REP}', 'demo'), ('${E2E_REP}', 'demo-elsewhere'), ('${E2E_REP}', 'demo-test');`,
    `INSERT INTO canned_replies (id, product_id, type_id, name, body) VALUES ('thanks', 'demo', NULL, 'Thanks', 'Hello {{customer_email}}, about {{ticket_subject}}.');`,
  ].join('\n');
}

/** The demo page with its piece loaded from `shydesk` for `product`, page and piece both in `language`. */
export function demoPage(html: string, shydesk: string, product: string, language = 'en'): string {
  if (!/^[a-z]{2}(-[a-z]+)?$/i.test(language)) throw new Error(`${language} is not a language tag`);
  if (!PRODUCT_ID.test(product)) throw new Error(`${product} is not a product id`);
  if (!html.includes(`${NON_PROD_SHYDESK}/embed.js`) || !html.includes('product="demo"')) {
    throw new Error('the demo page no longer loads the Non-Prod piece for product "demo"');
  }
  return html
    .replace(`${NON_PROD_SHYDESK}/embed.js`, `${shydesk}/embed.js`)
    .replace('product="demo"', `product="${product}"`)
    .replaceAll('lang="en"', `lang="${language}"`);
}

/**
 * The page's style policy (shyden-labs/shydesk#266): its own <style> blocks by hash and nothing
 * else inline, so a piece that needs style-src 'unsafe-inline' draws unstyled and the journey's
 * size checks fail.
 */
export function pageStylePolicy(html: string): string {
  const hashes = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(
    ([, css = '']) => `'sha256-${createHash('sha256').update(css).digest('base64')}'`,
  );
  return `${["style-src 'self'", ...hashes].join(' ')}; report-uri ${CSP_REPORT_PATH}`;
}

/** Where the suite's pages send the browser's CSP violation reports (shyden-labs/shydesk#447). */
export const CSP_REPORT_PATH = '/csp-report';

/** Where a test reads every violation reported so far. */
export const CSP_REPORTS_PATH = '/csp-reports';

/** One style policy violation, as the browser reported it. */
export interface CspViolation {
  page: string;
  directive: string;
  blocked: string;
  sample?: string;
}

/** How much of a report that cannot be read is kept, so the failure still shows what came. */
const UNREADABLE_KEPT = 200;

/**
 * Reads one `report-uri` body (`{"csp-report": {...}}`). A body that cannot be read is kept, its
 * start as the blocked source, so no report is ever dropped.
 */
export function cspViolation(body: string): CspViolation {
  let report: Record<string, unknown>;
  try {
    const parsed = JSON.parse(body) as { 'csp-report'?: Record<string, unknown> };
    report = parsed['csp-report'] ?? {};
  } catch {
    return { page: 'unreadable report', directive: 'unknown', blocked: body.slice(0, UNREADABLE_KEPT) };
  }
  const field = (...names: string[]): string | undefined => {
    for (const name of names) {
      const value = report[name];
      if (typeof value === 'string' && value !== '') return value;
    }
    return undefined;
  };
  const sample = field('script-sample');
  return {
    page: field('document-uri') ?? 'unknown',
    directive: field('effective-directive', 'violated-directive') ?? 'unknown',
    blocked: field('blocked-uri') ?? 'unknown',
    ...(sample === undefined ? {} : { sample }),
  };
}

/** The failure naming every reported violation, or `undefined` when there was none. */
export function cspFailure(violations: CspViolation[]): string | undefined {
  if (violations.length === 0) return undefined;
  const times = violations.length === 1 ? '1 time' : `${String(violations.length)} times`;
  const lines = violations.map(
    ({ page, directive, blocked, sample }) => `- ${page}: ${directive} blocked ${blocked}${sample === undefined ? '' : ` ("${sample}")`}`,
  );
  return [`a page with the support piece broke its style policy ${times} (shyden-labs/shydesk#447):`, ...lines].join('\n');
}

/** `npx` arguments for the local ShyDesk, its state kept in `stateDir`. */
export function wranglerDevArgs(stateDir: string, accessKeys: string): string[] {
  return [
    'wrangler',
    'dev',
    'tests/e2e/harness/worker.ts',
    '--local',
    '--ip',
    '0.0.0.0',
    '--port',
    String(SHYDESK_PORT),
    '--persist-to',
    stateDir,
    '--var',
    `TURNSTILE_SITE_KEY:${TEST_SITE_KEY}`,
    '--var',
    `TURNSTILE_SECRET:${TEST_SECRET}`,
    '--var',
    `TICKET_TOKEN_KEY:${TEST_TOKEN_KEY}`,
    '--var',
    `ACCESS_TEAM_DOMAIN:${E2E_ACCESS_TEAM}`,
    '--var',
    `ACCESS_AUD:${E2E_ACCESS_AUD}`,
    '--var',
    'FIRST_ADMIN_EMAIL:e2e-admin@example.com',
    '--var',
    `E2E_ACCESS_JWKS:${accessKeys}`,
  ];
}
