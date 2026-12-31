import type { D1Database } from '@cloudflare/workers-types';
import type { Role } from './auth/staff.ts';
import { base64url } from './base64url.ts';
import type { BugListsSetting } from './customer/bug-questions.ts';
import { isEmailAddress } from './email-address.ts';

/**
 * Products and their settings, kept by admins on screen so self-hosters
 * configure ShyDesk without a deploy (shyden-labs/shydesk#17; plan Task 4).
 */

/** A product as an admin enters it. */
export interface ProductInput {
  /** Stable id used in URLs and the shared piece's `product` attribute. */
  id: string;
  name: string;
  /** The no-reply address customer emails come from, on the product's own domain. */
  senderAddress: string;
  /** The product's page that shows a ticket from its private link. */
  ticketPageUrl: string;
  /** Exact `https://host[:port]` origins allowed to embed the shared piece. */
  allowedOrigins: string[];
  /**
   * Exact origins of the product's TEST sites (shyden-labs/shydesk#263): let in like the
   * allowed origins, but their tickets are marked TEST. Empty when left out.
   */
  testOrigins?: string[];
  /** ShyDesk's own monthly email cap for this product. */
  monthlyEmailShare: number;
  attachmentsKeepDays: number;
  textKeepDays: number;
  /** The product's privacy policy in English and in Indonesian, linked above Send (shyden-labs/shydesk#78). */
  privacyPolicyUrlEn: string;
  privacyPolicyUrlId: string;
}

const PRODUCT_ID = /^[a-z0-9-]{2,40}$/;
const HOST = /^[a-z0-9.-]+$/;
const ROLES: ReadonlySet<string> = new Set(['admin', 'rep']);
const FIELD_KINDS: ReadonlySet<string> = new Set(['text', 'select']);

/** True when `id` is a valid product id. */
export const isProductId = (id: string): boolean => PRODUCT_ID.test(id);

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/** True when `origin` is written exactly as its own canonical `https://host[:port]`. */
export function isExactOrigin(origin: string): boolean {
  const url = parse(origin);
  return url !== null && url.protocol === 'https:' && HOST.test(url.hostname) && url.origin === origin;
}

const isWhole = (n: number, min: number): boolean => Number.isInteger(n) && n >= min;

/** The allowed and test origins' rules the product breaks, in form order. */
function originErrors(p: ProductInput): string[] {
  const errors: string[] = [];
  if (p.allowedOrigins.length === 0) errors.push('At least one allowed origin is required.');
  for (const origin of p.allowedOrigins) {
    if (!isExactOrigin(origin)) errors.push(`Allowed origin "${origin}" must be exactly https://host or https://host:port.`);
  }
  for (const origin of p.testOrigins ?? []) {
    if (!isExactOrigin(origin)) errors.push(`Test origin "${origin}" must be exactly https://host or https://host:port.`);
    else if (p.allowedOrigins.includes(origin)) errors.push(`Test origin "${origin}" is already an allowed origin.`);
  }
  return errors;
}

/** Every rule the product breaks, in form order; empty when it is valid. */
export function validateProduct(p: ProductInput): string[] {
  const errors: string[] = [];
  if (!isProductId(p.id)) errors.push('Product id must be 2 to 40 lowercase letters, digits or hyphens.');
  if (!p.name.trim()) errors.push('Name is required.');
  if (!isEmailAddress(p.senderAddress)) errors.push('Sender address must be an email address ending in a domain.');
  const page = parse(p.ticketPageUrl);
  const pageOk = page !== null && page.protocol === 'https:' && !p.ticketPageUrl.includes('#');
  if (!pageOk) errors.push('Ticket page URL must be an https address with no #fragment.');
  errors.push(...originErrors(p));
  if (pageOk && p.allowedOrigins.length > 0 && !p.allowedOrigins.includes(page.origin)) {
    errors.push("The ticket page URL's origin must be one of the allowed origins.");
  }
  if (!isWhole(p.monthlyEmailShare, 0)) errors.push('Monthly email share must be a whole number of 0 or more.');
  if (!isWhole(p.attachmentsKeepDays, 1)) errors.push('Attachment keep-days must be a whole number of 1 or more.');
  if (!isWhole(p.textKeepDays, 1)) errors.push('Text keep-days must be a whole number of 1 or more.');
  // The form's privacy notice links both policies (shyden-labs/shydesk#78).
  for (const [url, language] of [
    [p.privacyPolicyUrlEn, 'English'],
    [p.privacyPolicyUrlId, 'Indonesian'],
  ] as const) {
    if (parse(url)?.protocol !== 'https:') errors.push(`${language} privacy policy URL must be an https address.`);
  }
  return errors;
}

/** A settings change refused, with every reason, in form order. */
export class SettingsError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(errors.join(' '));
    this.name = 'SettingsError';
    this.errors = errors;
  }
}

const refuseIfAny = (errors: string[]): void => {
  if (errors.length > 0) throw new SettingsError(errors);
};

/** A stored product. */
export interface Product extends ProductInput {
  testOrigins: string[];
  createdAt: number;
}

interface ProductRow {
  id: string;
  name: string;
  sender_address: string;
  ticket_page_url: string;
  allowed_origins_json: string;
  test_origins_json: string;
  monthly_email_share: number;
  attachments_keep_days: number;
  text_keep_days: number;
  /** Null for a product saved before shyden-labs/shydesk#78. */
  privacy_url_en: string | null;
  privacy_url_id: string | null;
  created_at: number;
}

const fromRow = (r: ProductRow): Product => ({
  id: r.id,
  name: r.name,
  senderAddress: r.sender_address,
  ticketPageUrl: r.ticket_page_url,
  allowedOrigins: JSON.parse(r.allowed_origins_json) as string[],
  testOrigins: JSON.parse(r.test_origins_json) as string[],
  monthlyEmailShare: r.monthly_email_share,
  attachmentsKeepDays: r.attachments_keep_days,
  textKeepDays: r.text_keep_days,
  // A product saved before the links existed has none: its contact form says it is not set up.
  privacyPolicyUrlEn: r.privacy_url_en ?? '',
  privacyPolicyUrlId: r.privacy_url_id ?? '',
  createdAt: r.created_at,
});

const PRODUCT_COLUMNS =
  'id, name, sender_address, ticket_page_url, allowed_origins_json, test_origins_json, monthly_email_share, attachments_keep_days, text_keep_days, privacy_url_en, privacy_url_id, created_at';

/** Adds a product, or updates it in place keeping when it was created. Throws SettingsError. */
export async function saveProduct(db: D1Database, p: ProductInput, now = Date.now()): Promise<void> {
  refuseIfAny(validateProduct(p));
  // The product's appeal ticket type comes with it (shyden-labs/shydesk#58), in the same batch.
  const appealType = db
    .prepare(
      `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(appealTypeId(p.id), p.id, 'appeal', 'Appeal', '[]', '[]', 1);
  const product = db
    .prepare(
      `INSERT INTO products (${PRODUCT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, sender_address = excluded.sender_address,
         ticket_page_url = excluded.ticket_page_url, allowed_origins_json = excluded.allowed_origins_json,
         test_origins_json = excluded.test_origins_json,
         monthly_email_share = excluded.monthly_email_share, attachments_keep_days = excluded.attachments_keep_days,
         text_keep_days = excluded.text_keep_days, privacy_url_en = excluded.privacy_url_en,
         privacy_url_id = excluded.privacy_url_id`,
    )
    .bind(
      p.id,
      p.name.trim(),
      p.senderAddress,
      p.ticketPageUrl,
      JSON.stringify(p.allowedOrigins),
      JSON.stringify(p.testOrigins ?? []),
      p.monthlyEmailShare,
      p.attachmentsKeepDays,
      p.textKeepDays,
      p.privacyPolicyUrlEn,
      p.privacyPolicyUrlId,
      now,
    );
  await db.batch([product, appealType]);
}

export async function getProduct(db: D1Database, id: string): Promise<Product | null> {
  const row = await db.prepare(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`).bind(id).first<ProductRow>();
  return row ? fromRow(row) : null;
}

export async function listProducts(db: D1Database): Promise<Product[]> {
  const { results } = await db.prepare(`SELECT ${PRODUCT_COLUMNS} FROM products ORDER BY id`).all<ProductRow>();
  return results.map(fromRow);
}

/** The product, only when `origin` is one of its allowed or TEST origins; null otherwise. */
export async function productForOrigin(db: D1Database, productId: string, origin: string): Promise<Product | null> {
  const product = await getProduct(db, productId);
  return product?.allowedOrigins.includes(origin) || product?.testOrigins.includes(origin) ? product : null;
}

/** One error per id in `ids` with no product. */
async function missingProducts(db: D1Database, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT id FROM products WHERE id IN (${ids.map(() => '?').join(', ')})`)
    .bind(...ids)
    .all<{ id: string }>();
  const found = new Set(results.map((r) => r.id));
  return ids.filter((id) => !found.has(id)).map((id) => `No such product: ${id}.`);
}

export interface StaffInput {
  email: string;
  role: Role;
  /** A rep's grants; ignored for an admin, who sees every product. */
  products: string[];
}

/** Adds or updates a staff member and replaces a rep's grants, together. Throws SettingsError. */
export async function saveStaff(db: D1Database, s: StaffInput, now = Date.now()): Promise<void> {
  const email = s.email.trim().toLowerCase();
  const errors: string[] = [];
  if (!isEmailAddress(email)) errors.push('Email must be an email address ending in a domain.');
  // Form input arrives untyped, so the role is checked at run time too.
  if (!ROLES.has(s.role)) errors.push('Role must be admin or rep.');
  const grants = s.role === 'rep' ? [...new Set(s.products)] : [];
  errors.push(...(await missingProducts(db, grants)));
  refuseIfAny(errors);
  await db.batch([
    db
      .prepare('INSERT INTO staff (email, role, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET role = excluded.role')
      .bind(email, s.role, now),
    db.prepare('DELETE FROM staff_products WHERE email = ?').bind(email),
    ...grants.map((id) => db.prepare('INSERT INTO staff_products (email, product_id) VALUES (?, ?)').bind(email, id)),
  ]);
}

export async function listStaff(db: D1Database): Promise<StaffInput[]> {
  const staff = await db.prepare('SELECT email, role FROM staff ORDER BY email').all<{ email: string; role: Role }>();
  const grants = await db
    .prepare('SELECT email, product_id FROM staff_products ORDER BY email, product_id')
    .all<{ email: string; product_id: string }>();
  return staff.results.map((s) => ({
    email: s.email,
    role: s.role,
    products: grants.results.filter((g) => g.email === s.email).map((g) => g.product_id),
  }));
}

/** The languages the shared piece reads in beside English (shyden-labs/shydesk#309), by what the admin page calls them. */
export const PIECE_LANGUAGES = { id: 'Indonesian', th: 'Thai', vi: 'Vietnamese', zh: 'Chinese' } as const;
export type PieceLanguage = keyof typeof PIECE_LANGUAGES;

/** A field as a customer reads it in another language, its options in the same order. What is sent and stored stays English. */
export interface FieldWords {
  label: string;
  options?: string[];
}

/** An extra field on a product's support form. */
export interface SupportField {
  label: string;
  kind: 'text' | 'select';
  required: boolean;
  /** A choice list's options. */
  options?: string[];
  /** A language with no words here shows the field in English. */
  words?: Partial<Record<PieceLanguage, FieldWords>>;
}

export interface TicketTypeInput {
  productId: string;
  name: string;
  fields: SupportField[];
  bugLists: BugListsSetting;
}

export interface TicketType {
  id: string;
  name: string;
  fields: SupportField[];
  /** The product's own lists for a bug report's where and device questions. */
  bugLists: BugListsSetting;
}

/** Each product has one support type in Release 1; its id is fixed by the product. */
export const supportTypeId = (productId: string): string => `${productId}:support`;

function fieldErrors(fields: SupportField[]): string[] {
  return fields.flatMap((f, i) => {
    if (!f.label.trim()) return [`Field ${i + 1} needs a label.`];
    if (!FIELD_KINDS.has(f.kind)) return [`Field "${f.label}" must be text or a choice list.`];
    if (f.kind === 'select' && !f.options?.length) return [`Field "${f.label}" is a choice list and needs at least one option.`];
    return [];
  });
}

/** Saves a product's support type and its extra fields. Throws SettingsError. */
export async function saveTicketType(db: D1Database, t: TicketTypeInput): Promise<void> {
  const errors = await missingProducts(db, [t.productId]);
  if (!t.name.trim()) errors.push('Name is required.');
  errors.push(...fieldErrors(t.fields));
  refuseIfAny(errors);
  await db
    .prepare(
      `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled, bug_lists_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, fields_json = excluded.fields_json, bug_lists_json = excluded.bug_lists_json`,
    )
    .bind(supportTypeId(t.productId), t.productId, 'support', t.name.trim(), JSON.stringify(t.fields), '[]', 1, JSON.stringify(t.bugLists))
    .run();
}

/** Products with no support ticket type: their support form cannot draw (shyden-labs/shydesk#237). */
export async function productsWithoutType(db: D1Database): Promise<{ id: string; name: string }[]> {
  const { results } = await db
    .prepare(
      "SELECT p.id, p.name FROM products p WHERE NOT EXISTS (SELECT 1 FROM ticket_types t WHERE t.product_id = p.id AND t.kind = 'support') ORDER BY p.id",
    )
    .all<{ id: string; name: string }>();
  return results;
}

export async function getTicketType(db: D1Database, productId: string): Promise<TicketType | null> {
  const row = await db
    .prepare("SELECT id, name, fields_json, bug_lists_json FROM ticket_types WHERE product_id = ? AND kind = 'support'")
    .bind(productId)
    .first<{ id: string; name: string; fields_json: string; bug_lists_json: string }>();
  return row
    ? {
        id: row.id,
        name: row.name,
        fields: JSON.parse(row.fields_json) as SupportField[],
        bugLists: JSON.parse(row.bug_lists_json) as BugListsSetting,
      }
    : null;
}

export interface CannedInput {
  productId: string;
  /** The ticket type it is offered on, or null for every type of the product. */
  typeId: string | null;
  name: string;
  body: string;
}

export interface Canned {
  id: string;
  typeId: string | null;
  name: string;
  body: string;
}

/** Adds a canned reply and returns its id. Throws SettingsError. */
export async function saveCanned(db: D1Database, c: CannedInput): Promise<string> {
  const errors = await missingProducts(db, [c.productId]);
  if (!c.name.trim()) errors.push('Name is required.');
  if (!c.body.trim()) errors.push('Reply text is required.');
  if (c.typeId !== null && errors.length === 0) {
    const type = await db.prepare('SELECT id FROM ticket_types WHERE id = ? AND product_id = ?').bind(c.typeId, c.productId).first();
    if (!type) errors.push(`No such ticket type for this product: ${c.typeId}.`);
  }
  refuseIfAny(errors);
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO canned_replies (id, product_id, type_id, name, body) VALUES (?, ?, ?, ?, ?)')
    .bind(id, c.productId, c.typeId, c.name.trim(), c.body)
    .run();
  return id;
}

export async function listCanned(db: D1Database, productId: string): Promise<Canned[]> {
  const { results } = await db
    .prepare('SELECT id, type_id, name, body FROM canned_replies WHERE product_id = ? ORDER BY name')
    .bind(productId)
    .all<{ id: string; type_id: string | null; name: string; body: string }>();
  return results.map((r) => ({ id: r.id, typeId: r.type_id, name: r.name, body: r.body }));
}

/** Lowercase hex SHA-256 of an API key: all that is ever stored of it. */
export async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Makes a product API key: 32 random bytes, base64url. Returned once; only its hash is stored. */
export async function createApiKey(db: D1Database, productId: string, label: string, now = Date.now()): Promise<string> {
  const errors = await missingProducts(db, [productId]);
  if (!label.trim()) errors.push('Label is required.');
  refuseIfAny(errors);
  const key = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await db
    .prepare('INSERT INTO api_keys (hash, product_id, label, created_at) VALUES (?, ?, ?, ?)')
    .bind(await hashKey(key), productId, label.trim(), now)
    .run();
  return key;
}

export interface ApiKeySummary {
  hash: string;
  label: string;
  createdAt: number;
  revokedAt: number | null;
}

export async function listApiKeys(db: D1Database, productId: string): Promise<ApiKeySummary[]> {
  const { results } = await db
    .prepare('SELECT hash, label, created_at, revoked_at FROM api_keys WHERE product_id = ? ORDER BY created_at')
    .bind(productId)
    .all<{ hash: string; label: string; created_at: number; revoked_at: number | null }>();
  return results.map((r) => ({ hash: r.hash, label: r.label, createdAt: r.created_at, revokedAt: r.revoked_at }));
}

/** Revokes a key of this product; a key of another product is left alone. */
export async function revokeApiKey(db: D1Database, productId: string, hash: string, now = Date.now()): Promise<void> {
  await db
    .prepare('UPDATE api_keys SET revoked_at = ? WHERE hash = ? AND product_id = ? AND revoked_at IS NULL')
    .bind(now, hash, productId)
    .run();
}

/*
 * Release 2 settings (shyden-labs/shydesk#58; Release 2 plan Task 2): each product's
 * punishments, report reasons, callback address, appeal page and signing secret.
 */

/** A punishment a rep can apply on a report, as the product's server understands it. */
export interface PunishmentDef {
  key: string;
  label: string;
  /** How long it lasts, or null for one with no end. */
  duration_seconds: number | null;
}

const PUNISHMENT_KEY = /^[a-z0-9-]{1,32}$/;
const MIN_DURATION = 60;
const MAX_DURATION = 31_536_000;

/** Every rule the list breaks, in list order; empty when it is valid. */
export function validatePunishments(list: PunishmentDef[]): string[] {
  const seen = new Set<string>();
  return list.flatMap((p) => {
    const errors: string[] = [];
    if (!PUNISHMENT_KEY.test(p.key)) errors.push(`Punishment key "${p.key}" must be 1 to 32 lowercase letters, digits or hyphens.`);
    else if (seen.has(p.key)) errors.push(`Punishment key "${p.key}" is used more than once.`);
    seen.add(p.key);
    const label = p.label.trim();
    if (label.length < 1 || label.length > 60) errors.push(`Punishment "${p.key}" needs a label of 1 to 60 characters.`);
    const d = p.duration_seconds;
    if (d !== null && !(Number.isInteger(d) && d >= MIN_DURATION && d <= MAX_DURATION)) {
      errors.push(`Punishment "${p.key}" must last ${MIN_DURATION} to ${MAX_DURATION} seconds (one year), or be left blank for no end.`);
    }
    return errors;
  });
}

/** True for an https address with no user name, password or #fragment. */
const isPlainHttps = (address: string): boolean => {
  const url = parse(address);
  return url !== null && url.protocol === 'https:' && url.username === '' && url.password === '' && !address.includes('#');
};

/** Every rule the two addresses break; empty when both are valid. */
export function validateCallback(url: string, appealPageUrl: string): string[] {
  const errors: string[] = [];
  if (!isPlainHttps(url)) errors.push('Callback URL must be an https address with no user name, password or #fragment.');
  if (!isPlainHttps(appealPageUrl)) errors.push('Appeal page URL must be an https address with no user name, password or #fragment.');
  return errors;
}

/** Each product's report type: its `reasons_json` is the list a report must pick from. */
export const reportTypeId = (productId: string): string => `${productId}:report`;
/** Each product's appeal type, made with the product; it has no reasons. */
export const appealTypeId = (productId: string): string => `${productId}:appeal`;

/** Replaces a product's punishments. Throws SettingsError. */
export async function savePunishments(db: D1Database, productId: string, list: PunishmentDef[]): Promise<void> {
  const errors = await missingProducts(db, [productId]);
  errors.push(...validatePunishments(list));
  refuseIfAny(errors);
  const stored = list.map((p) => ({ key: p.key, label: p.label.trim(), duration_seconds: p.duration_seconds }));
  await db.prepare('UPDATE products SET punishments_json = ? WHERE id = ?').bind(JSON.stringify(stored), productId).run();
}

interface ModerationRow {
  punishments_json: string;
  callback_url: string | null;
  appeal_page_url: string | null;
  has_secret: number;
}

/** A product's punishments; none for a missing product. */
export async function getPunishments(db: D1Database, productId: string): Promise<PunishmentDef[]> {
  const row = await db.prepare('SELECT punishments_json FROM products WHERE id = ?').bind(productId).first<{ punishments_json: string }>();
  return row ? (JSON.parse(row.punishments_json) as PunishmentDef[]) : [];
}

/** Sets where punishments are sent and the product's appeal page. Throws SettingsError. */
export async function saveCallback(db: D1Database, productId: string, url: string, appealPageUrl: string): Promise<void> {
  const errors = await missingProducts(db, [productId]);
  errors.push(...validateCallback(url, appealPageUrl));
  refuseIfAny(errors);
  await db.prepare('UPDATE products SET callback_url = ?, appeal_page_url = ? WHERE id = ?').bind(url, appealPageUrl, productId).run();
}

/**
 * Makes a new signing secret for the product's callback: 32 random bytes, base64url.
 * It is returned once, for the admin to put in the product's server. It is stored as it
 * is, because ShyDesk signs each callback with it. Throws SettingsError.
 */
export async function rotateSecret(db: D1Database, productId: string): Promise<string> {
  refuseIfAny(await missingProducts(db, [productId]));
  const secret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare('UPDATE products SET callback_secret = ? WHERE id = ?').bind(secret, productId).run();
  return secret;
}

/** Saves the reasons a report must pick from as the product's report type. Throws SettingsError. */
export async function saveReportReasons(db: D1Database, productId: string, reasons: string[]): Promise<void> {
  const errors = await missingProducts(db, [productId]);
  const list = reasons.map((r) => r.trim()).filter((r) => r !== '');
  if (list.length === 0) errors.push('At least one report reason is required.');
  const twice = list.filter((r, i) => list.indexOf(r) !== i);
  for (const r of new Set(twice)) errors.push(`Report reason "${r}" is listed more than once.`);
  refuseIfAny(errors);
  await db
    .prepare(
      `INSERT INTO ticket_types (id, product_id, kind, name, fields_json, reasons_json, enabled) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET reasons_json = excluded.reasons_json`,
    )
    .bind(reportTypeId(productId), productId, 'report', 'Report', '[]', JSON.stringify(list), 1)
    .run();
}

/** A product's Release 2 settings as the admin screen shows them: never the secret itself. */
export interface Moderation {
  punishments: PunishmentDef[];
  reportReasons: string[];
  callbackUrl: string | null;
  appealPageUrl: string | null;
  hasSecret: boolean;
}

export async function getModeration(db: D1Database, productId: string): Promise<Moderation> {
  const row = await db
    .prepare('SELECT punishments_json, callback_url, appeal_page_url, callback_secret IS NOT NULL AS has_secret FROM products WHERE id = ?')
    .bind(productId)
    .first<ModerationRow>();
  const type = await db
    .prepare('SELECT reasons_json FROM ticket_types WHERE id = ? AND product_id = ?')
    .bind(reportTypeId(productId), productId)
    .first<{ reasons_json: string }>();
  return {
    punishments: row ? (JSON.parse(row.punishments_json) as PunishmentDef[]) : [],
    reportReasons: type ? (JSON.parse(type.reasons_json) as string[]) : [],
    callbackUrl: row?.callback_url ?? null,
    appealPageUrl: row?.appeal_page_url ?? null,
    hasSecret: row?.has_secret === 1,
  };
}
