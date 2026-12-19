import type { D1Database } from '@cloudflare/workers-types';
import type { PieceLanguage, Product } from '../products.ts';
import type { SmtpLogin, SmtpMail } from './smtp.ts';

/**
 * The no-reply notice sent when a ticket changes (shyden-labs/shydesk#18).
 * Its copy is fixed and the same for a new ticket and every later notice
 * (shyden-labs/shydesk#272): the product name and the private link, never any reply text. A send is counted against the
 * product's monthly share before anything is delivered, and a failure is
 * returned as `failed` for the caller to show; nothing is sent twice.
 */

/** The one subject every notice carries, naming the product (shyden-labs/shydesk#272). */
export function noticeSubject(productName: string): string {
  return `Your ${productName} support request`;
}

/** Hands one mail to the SMTP server under the sender's login. In the Worker: `sendSmtp` over a socket. */
/** `host` is the Worker's SMTP_HOST setting, which may be unset; a Deliver refuses to send without it. */
export type Deliver = (login: SmtpLogin, mail: SmtpMail, host: string | undefined) => Promise<void>;

export interface MailEnv {
  DB: D1Database;
  /** JSON object mapping each product sender address to its `{ user, pass }`, plus `host` when its mailbox is not on SMTP_HOST. */
  SMTP_LOGINS?: string | undefined;
  /** The mail host every product sends through (Sparked Host), on port 587 (shyden-labs/shydesk#68). */
  SMTP_HOST?: string | undefined;
  /** The domain bounces come back to (shyden-labs/shydesk#232); unset, notices are sent as before and not written down. */
  BOUNCE_DOMAIN?: string | undefined;
}

/** The ticket a notice is about, and the reply it announces (null for a new ticket or appeal). */
export interface NoticeAbout {
  ticketId: string;
  messageId: string | null;
  /** Said before the link (shyden-labs/shydesk#263: the test-version reply); nothing when left out. */
  lead?: string;
  /** The language the ticket was written in (shyden-labs/shydesk#363); English when null or left out. */
  language?: PieceLanguage | null;
}

export type NoticeResult = 'sent' | 'share-used-up' | 'failed';
/** A notice that did not go, and why (shyden-labs/shydesk#274). */
export type NoticeUnsent = Exclude<NoticeResult, 'sent'>;

const COUNT_SEND =
  'INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1 WHERE value < ? RETURNING value';

/** Gives a failed send's place back, so the share counts only mail that was sent (shyden-labs/shydesk#223). */
const GIVE_BACK = 'UPDATE counters SET value = value - 1 WHERE key = ? AND value > 0';

const INSERT_NOTICE = 'INSERT INTO notices (id, ticket_id, message_id, to_address, sent_at) VALUES (?, ?, ?, ?, ?)';
/** Why a new ticket's first email did not go, for the desk (shyden-labs/shydesk#274). */
const NOTE_UNSENT = 'UPDATE tickets SET first_notice_unsent = ? WHERE id = ?';
/** A notice that never left is not shown as sent. */
const DELETE_NOTICE = 'DELETE FROM notices WHERE id = ?';

/** The product's share counter for the month of `now`. */
function shareKey(product: Product, now: Date): string {
  return `mail:${product.id}:${now.toISOString().slice(0, 7)}`;
}

/** True when this send fits in the product's share for the month of `now`, counting it; false once the share is used. */
async function countSend(db: D1Database, product: Product, now: Date): Promise<boolean> {
  if (product.monthlyEmailShare < 1) return false;
  return (await db.prepare(COUNT_SEND).bind(shareKey(product, now), product.monthlyEmailShare).first()) !== null;
}

/** One SMTP_LOGINS entry: the login, and the mail server when the sender's mailbox is not on SMTP_HOST (shyden-labs/shydesk#228). */
type LoginEntry = SmtpLogin & { host?: unknown };

/** A bare host name: letters, digits, dots and hyphens, no port or spaces. */
const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

/** The sender's login and its own mail server, if it names one, from SMTP_LOGINS; throws naming what is missing or malformed. */
function senderLogin(logins: string | undefined, sender: string): { login: SmtpLogin; host: string | undefined } {
  if (logins === undefined) throw new Error('SMTP_LOGINS is not set');
  let table: Record<string, LoginEntry>;
  try {
    table = JSON.parse(logins) as Record<string, LoginEntry>;
  } catch {
    throw new Error('SMTP_LOGINS is not valid JSON');
  }
  const entry = table[sender];
  if (entry === undefined) throw new Error(`no SMTP login for ${sender}`);
  const { host, user, pass } = entry;
  if (host !== undefined && (typeof host !== 'string' || !HOST_NAME.test(host))) {
    throw new Error(`the SMTP_LOGINS host for ${sender} is not a host name`);
  }
  return { login: { user, pass }, host };
}

/**
 * `text` with each copy of the customer's address, in any letter case, replaced. A mail server's refusal
 * often quotes the address, and the logs keep no personal data (shyden-labs/shydesk#306).
 */
function withoutAddress(text: string, address: string): string {
  const literal = address.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return text.replaceAll(new RegExp(literal, 'gi'), '[recipient]');
}

/** Tells the customer at `to` where their ticket's private page is. */
export async function sendNoReply(
  env: MailEnv,
  product: Product,
  to: string,
  link: string,
  deliver: Deliver,
  now: Date,
  about: NoticeAbout,
): Promise<NoticeResult> {
  if (!(await countSend(env.DB, product, now))) {
    // Never silent (shyden-labs/shydesk#274): the product and its share, never the customer's address.
    console.error(`mail for ${product.id} not sent: its monthly email share of ${String(product.monthlyEmailShare)} is used up`);
    return unsent(env.DB, about, 'share-used-up');
  }
  let noticeId: string | null = null;
  try {
    const { login, host } = senderLogin(env.SMTP_LOGINS, product.senderAddress);
    const lead = about.lead === undefined ? '' : `${about.lead}\r\n\r\n`;
    const mail: SmtpMail = {
      from: product.senderAddress,
      fromName: `${product.name} support`,
      to,
      subject: noticeSubject(product.name),
      text: `${product.name} support\r\n\r\n${lead}Your support request can be viewed here: ${link}`,
    };
    // Written down before it leaves, so a bounce that comes back fast finds its row (shyden-labs/shydesk#232).
    if (env.BOUNCE_DOMAIN !== undefined) {
      noticeId = crypto.randomUUID();
      await env.DB.prepare(INSERT_NOTICE).bind(noticeId, about.ticketId, about.messageId, to, now.getTime()).run();
      mail.envelopeFrom = `bounce-${noticeId}@${env.BOUNCE_DOMAIN}`;
    }
    await deliver(login, mail, host ?? env.SMTP_HOST);
    return 'sent';
  } catch (error) {
    console.error(`mail for ${product.id} failed: ${withoutAddress((error as Error).message, to)}`);
    if (noticeId !== null) await env.DB.prepare(DELETE_NOTICE).bind(noticeId).run();
    await env.DB.prepare(GIVE_BACK).bind(shareKey(product, now)).run();
    return unsent(env.DB, about, 'failed');
  }
}

/** Notes on a new ticket (no message) why its first email did not go, and returns why. */
async function unsent(db: D1Database, about: NoticeAbout, why: NoticeUnsent): Promise<NoticeUnsent> {
  if (about.messageId === null) await db.prepare(NOTE_UNSENT).bind(why, about.ticketId).run();
  return why;
}
