import { Hono } from 'hono';
import type { Env } from '../env.ts';
import { hit } from '../limits.ts';
import { sendNoReply, type Deliver } from '../mail/notify.ts';
import { getTicketType, PIECE_LANGUAGES, type PieceLanguage, type Product, type SupportField, type TicketType } from '../products.ts';
import { AttachmentError, createTicket, ticketLink } from '../tickets/create.ts';
import { testSiteReply, ticketPageFor } from '../tickets/test-site.ts';
import { isTestTicket, TEST_TICKET_CLEAR_MS, type TestTicketSetting } from '../tickets/test-tickets.ts';
import type { TimerEnv } from '../tickets/status.ts';
import { verifyTurnstile, type Fetch } from '../turnstile.ts';
import { BUG_QUESTIONS, bugLists, bugQuestionsFor, type BugLists } from './bug-questions.ts';
import { MESSAGES } from './messages.ts';
import { requireProductOrigin } from './origin.ts';
import { isEmailAddress } from '../email-address.ts';

/**
 * The contact form's API (shyden-labs/shydesk#19; plan Task 5), called by the
 * shared piece from a product's own support page:
 *
 * - `GET /support-api/config?product=<id>`: the form's settings.
 * - `POST /support-api/tickets?product=<id>`: a new ticket, checked field by
 *   field, then by Turnstile (solved on one of the product's own hosts), then
 *   by 20 per client IP and 5 per email per hour. Answers 201 with the
 *   private link and whether the notice email went; the ticket stands even
 *   when the email could not be sent, and the piece then says to keep the link.
 *   A deploy with no TURNSTILE_SECRET answers 503 and logs why.
 */

export const CATEGORIES = ['question', 'bug', 'account', 'payment', 'other'] as const;
export const MAX_ATTACHMENTS = 10;
export const MAX_VIDEO_SECONDS = 30;
const MAX_SUBJECT = 150;
const MAX_MESSAGE = 10_000;
const MAX_FIELD = 1_000;
const MAX_EMAIL = 254;
const HOUR = 3600;

/**
 * The notice above Send links both policies (shyden-labs/shydesk#78), so without them neither the form nor a request is
 * taken (shyden-labs/shydesk#452). Read by the product's owner, not its customers, so it is not among the translated lines.
 */
const notSetUp = (product: Product): string | undefined =>
  product.privacyPolicyUrlEn && product.privacyPolicyUrlId
    ? undefined
    : `The support form for ${product.name} is not set up yet: its English and Indonesian privacy policy links are missing.`;

export interface ContactBindings extends Env, TestTicketSetting, Pick<TimerEnv, 'TICKET_TIMER'> {
  TURNSTILE_SECRET?: string;
  TICKET_TOKEN_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  SMTP_LOGINS?: string;
}

/** What reaches outside the Worker, passed in so tests can stand it in. */
export interface ContactDeps {
  fetcher: Fetch;
  deliver: Deliver;
}

interface ContactEnv {
  Bindings: ContactBindings;
  Variables: { product: Product; clientIp: string; testOrigin: string | null };
}

interface Request {
  email: string;
  subject: string;
  category: string;
  message: string;
  fields: Record<string, string>;
  attachmentIds: string[];
  turnstileToken: string;
  /** The language the form was shown in; null for English (shyden-labs/shydesk#363). */
  language: PieceLanguage | null;
}

type Parsed = { ok: true; value: Request } | { ok: false; errors: Record<string, string> } | { ok: false; unreadable: true };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isPieceLanguage = (v: unknown): v is PieceLanguage => typeof v === 'string' && Object.hasOwn(PIECE_LANGUAGES, v);

function fieldErrors(fields: SupportField[], given: Record<string, string>, errors: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const field of fields) {
    const value = (given[field.label] ?? '').trim();
    const key = `fields.${field.label}`;
    if (value === '') {
      if (field.required) errors[key] = MESSAGES.fieldRequired;
      continue;
    }
    if (value.length > MAX_FIELD) errors[key] = MESSAGES.fieldTooLong;
    else if (field.kind === 'select' && !(field.options ?? []).includes(value)) errors[key] = MESSAGES.fieldChoice;
    kept[field.label] = value;
  }
  return kept;
}

/** Answers kept as long as a message: steps and output can run long. */
const LONG_ANSWERS: ReadonlySet<string> = new Set(['expected', 'steps', 'output']);

/**
 * A bug report's answers to the set questions (shyden-labs/shydesk#516), keyed by
 * their English question, with an error per bad answer under `bug.<key>`. The
 * output is kept exactly as typed; `happened` is the message, so it is not read here.
 */
function bugAnswerErrors(given: Record<string, string>, lists: BugLists, errors: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const question of BUG_QUESTIONS) {
    if (question.key === 'happened') continue;
    const raw = given[question.key] ?? '';
    const value = question.key === 'output' ? raw : raw.trim();
    const key = `bug.${question.key}`;
    if (value.trim() === '') {
      if (question.required) errors[key] = MESSAGES.fieldRequired;
      continue;
    }
    const options = question.options ?? (question.key in lists ? lists[question.key as keyof BugLists] : undefined);
    if (LONG_ANSWERS.has(question.key)) {
      if (value.length > MAX_MESSAGE) errors[key] = MESSAGES.messageTooLong;
    } else if (value.length > MAX_FIELD) errors[key] = MESSAGES.fieldTooLong;
    else if (options !== undefined && !options.includes(value)) errors[key] = MESSAGES.fieldChoice;
    kept[question.label] = value;
  }
  return kept;
}

const isTextRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((v) => typeof v === 'string');

/** The request, or every field-level error at once, or that it could not be read at all. */
function parse(body: unknown, type: TicketType): Parsed {
  if (!isRecord(body)) return { ok: false, unreadable: true };
  const fields = body.fields ?? {};
  const attachmentIds = body.attachmentIds ?? [];
  if (!isRecord(fields) || Object.values(fields).some((v) => typeof v !== 'string')) return { ok: false, unreadable: true };
  if (!Array.isArray(attachmentIds) || attachmentIds.some((v) => typeof v !== 'string')) return { ok: false, unreadable: true };
  const isBug = body.category === 'bug';
  const bug = body.bug ?? {};
  if (isBug && !isTextRecord(bug)) return { ok: false, unreadable: true };
  const errors: Record<string, string> = {};
  const value: Request = {
    email: text(body.email).toLowerCase(),
    subject: text(body.subject),
    category: text(body.category),
    message: text(body.message),
    fields: {},
    attachmentIds: attachmentIds as string[],
    turnstileToken: text(body.turnstileToken),
    // Never refused: a language ShyDesk has no words for gets English emails.
    language: isPieceLanguage(body.language) ? body.language : null,
  };
  if (value.email.length > MAX_EMAIL || !isEmailAddress(value.email)) errors.email = MESSAGES.emailInvalid;
  if (value.subject === '') errors.subject = MESSAGES.subjectRequired;
  else if (value.subject.length > MAX_SUBJECT) errors.subject = MESSAGES.subjectTooLong;
  if (!(CATEGORIES as readonly string[]).includes(value.category)) errors.category = MESSAGES.categoryInvalid;
  if (value.message === '') errors.message = MESSAGES.messageRequired;
  else if (value.message.length > MAX_MESSAGE) errors.message = MESSAGES.messageTooLong;
  value.fields = fieldErrors(type.fields, fields as Record<string, string>, errors);
  if (isBug) Object.assign(value.fields, bugAnswerErrors(bug as Record<string, string>, bugLists(type.bugLists), errors));
  if (value.attachmentIds.length > MAX_ATTACHMENTS) errors.attachmentIds = MESSAGES.tooManyAttachments;
  if (value.turnstileToken === '') errors.turnstileToken = MESSAGES.turnstile;
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value };
}

/** The hosts the product's pages are served on, which a Turnstile result must have been solved on. */
const productHosts = (product: Product): string[] =>
  [...product.allowedOrigins, ...product.testOrigins].map((origin) => new URL(origin).hostname);

export function contactRoutes(deps: ContactDeps): Hono<ContactEnv> {
  const app = new Hono<ContactEnv>();
  app.use('/support-api/*', requireProductOrigin());

  app.get('/support-api/config', async (c) => {
    const product = c.var.product;
    const error = notSetUp(product);
    if (error !== undefined) return c.json({ error }, 503);
    const type = await getTicketType(c.env.DB, product.id);
    return c.json({
      product: { id: product.id, name: product.name },
      types: type ? [{ id: type.id, name: type.name, fields: type.fields }] : [],
      categories: CATEGORIES,
      turnstileSiteKey: c.env.TURNSTILE_SITE_KEY ?? '',
      maxAttachments: MAX_ATTACHMENTS,
      maxVideoSeconds: MAX_VIDEO_SECONDS,
      privacy: { en: product.privacyPolicyUrlEn, id: product.privacyPolicyUrlId },
      keepDays: { attachments: product.attachmentsKeepDays, text: product.textKeepDays },
      bug: { questions: bugQuestionsFor(type?.bugLists ?? {}) },
    });
  });

  app.post('/support-api/tickets', async (c) => {
    const product = c.var.product;
    const error = notSetUp(product);
    if (error !== undefined) return c.json({ error }, 503);
    const type = await getTicketType(c.env.DB, product.id);
    if (!type) return c.json({ error: MESSAGES.notFound }, 404);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: MESSAGES.badRequest }, 400);
    }
    const parsed = parse(body, type);
    if ('unreadable' in parsed) return c.json({ error: MESSAGES.badRequest }, 400);
    if (!parsed.ok) return c.json({ errors: parsed.errors }, 400);
    const request = parsed.value;

    const secret = c.env.TURNSTILE_SECRET;
    if (secret === undefined) {
      // A deploy without its Turnstile secret can check nothing: said loudly, never passed as a failed check.
      console.error('TURNSTILE_SECRET is not set: no support request can be checked');
      return c.json({ error: MESSAGES.unavailable }, 503);
    }
    const tokenKey = c.env.TICKET_TOKEN_KEY;
    if (!tokenKey) {
      console.error('TICKET_TOKEN_KEY is not set: no support request can be saved');
      return c.json({ error: MESSAGES.unavailable }, 503);
    }
    const turnstile = await verifyTurnstile(secret, request.turnstileToken, c.var.clientIp, deps.fetcher);
    if (!turnstile.ok || !(turnstile.testing || productHosts(product).includes(turnstile.hostname))) {
      return c.json({ errors: { turnstileToken: MESSAGES.turnstile } }, 400);
    }
    const now = Date.now();
    const withinIp = await hit(c.env.DB, `contact:ip:${c.var.clientIp}`, 20, HOUR, now);
    const withinEmail = await hit(c.env.DB, `contact:email:${request.email}`, 5, HOUR, now);
    if (!withinIp || !withinEmail) return c.json({ error: MESSAGES.tooMany }, 429);

    let ticketId: string;
    let token: string;
    try {
      ({ id: ticketId, token } = await createTicket(c.env.DB, {
        productId: product.id,
        typeId: type.id,
        ...request,
        now,
        tokenKey,
        testOrigin: c.var.testOrigin,
      }));
    } catch (error) {
      if (error instanceof AttachmentError) return c.json({ errors: { attachmentIds: MESSAGES.attachmentMissing } }, 400);
      throw error;
    }
    if (isTestTicket(c.env, product.id, request.email)) {
      const plan = { schedule: { clear: now + TEST_TICKET_CLEAR_MS }, cancel: [] };
      await c.env.TICKET_TIMER.get(c.env.TICKET_TIMER.idFromName(ticketId)).apply(ticketId, plan);
    }
    const testOrigin = c.var.testOrigin;
    const link = ticketLink(ticketPageFor(product, testOrigin), token);
    const lead = testOrigin === null ? undefined : testSiteReply(product.name, request.language);
    const mailed = await sendNoReply(c.env, product, request.email, link, deps.deliver, new Date(now), {
      ticketId,
      messageId: null,
      language: request.language,
      ...(lead === undefined ? {} : { lead }),
    });
    return c.json({ ticketLink: link, emailSent: mailed === 'sent' }, 201);
  });

  return app;
}
