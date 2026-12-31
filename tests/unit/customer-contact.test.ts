import { afterEach, describe, expect, it, vi } from 'vitest';
import { contactRoutes, type ContactDeps } from '../../src/customer/contact.ts';
import { bugQuestionsFor } from '../../src/customer/bug-questions.ts';
import { MESSAGES } from '../../src/customer/messages.ts';
import type { SmtpLogin, SmtpMail } from '../../src/mail/smtp.ts';
import { standInDb, type Statement } from './d1-stand-in.ts';
import { EMAIL_LANGUAGES, emailIn } from '../fixtures/email-words.ts';

// The contact form's API (shyden-labs/shydesk#19; plan Task 5): the form's
// settings, and a new ticket checked field by field, by Turnstile (solved on
// one of the product's own hosts), and by two rate limits (5 per email and
// 20 per client IP per hour), answered with the private link and whether the
// notice email went.
const ORIGIN = 'https://shytalk.app';
/** ShyTalk's TEST site (shyden-labs/shydesk#263). */
const TEST_ORIGIN = 'https://test.shytalk.app';
const PRODUCT = {
  id: 'shytalk',
  name: 'ShyTalk',
  sender_address: 'no-reply@shytalk.app',
  ticket_page_url: 'https://shytalk.app/support/ticket',
  allowed_origins_json: JSON.stringify([ORIGIN, 'http://localhost:8788']),
  test_origins_json: JSON.stringify([TEST_ORIGIN]),
  monthly_email_share: 100,
  attachments_keep_days: 30,
  text_keep_days: 365,
  privacy_url_en: 'https://shytalk.app/privacy',
  privacy_url_id: 'https://shytalk.app/id/privacy',
  created_at: 1,
};
const TYPE = {
  id: 'shytalk:support',
  name: 'Support',
  fields_json: JSON.stringify([
    { label: 'Device', kind: 'text', required: true },
    { label: 'Plan', kind: 'select', required: false, options: ['Free', 'Plus'] },
  ]),
  bug_lists_json: '{}',
};

interface World {
  product?: Record<string, unknown>;
  type?: (Omit<typeof TYPE, 'bug_lists_json'> & { bug_lists_json?: string }) | null;
  counts?: { email?: number; ip?: number };
  attachments?: string[];
  turnstile?: { success: boolean; hostname?: string; metadata?: { result_with_testing_key: boolean } };
  mailFails?: boolean;
  /** Sets BOUNCE_DOMAIN, so each notice is written down (shyden-labs/shydesk#232). */
  bounceDomain?: string;
  noSecret?: boolean;
  noTokenKey?: boolean;
  ticketWriteFails?: boolean;
  /** Sets dev's test-ticket setting (shyden-labs/shydesk#254) for product shytalk. */
  testTickets?: boolean;
  /** The page's origin; ShyTalk's live site unless set (shyden-labs/shydesk#263). */
  origin?: string;
}

function appWith(world: World = {}) {
  const { db, statements } = standInDb((sql, values) => {
    if (world.ticketWriteFails && sql.includes('INSERT INTO tickets')) throw new Error('D1 is down');
    if (sql.includes('FROM products')) return values[0] === 'shytalk' ? [world.product ?? PRODUCT] : [];
    if (sql.includes('FROM ticket_types')) return world.type === null ? [] : [world.type ?? TYPE];
    if (sql.includes('INSERT INTO counters') && String(values[0]).startsWith('contact:email:'))
      return [{ value: world.counts?.email ?? 1 }];
    if (sql.includes('INSERT INTO counters') && String(values[0]).startsWith('contact:ip:')) return [{ value: world.counts?.ip ?? 1 }];
    if (sql.includes('INSERT INTO counters') && String(values[0]).startsWith('mail:')) return [{ value: 1 }];
    if (sql.includes('FROM attachments')) return (world.attachments ?? []).map((id) => ({ id }));
    return [];
  });
  const timers: { name: string; ticketId: string; plan: unknown }[] = [];
  const TICKET_TIMER = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      apply: (ticketId: string, plan: unknown) => Promise.resolve(void timers.push({ name, ticketId, plan })),
    }),
  };
  const sent: SmtpMail[] = [];
  const siteverify: URLSearchParams[] = [];
  const deps: ContactDeps = {
    fetcher: (_url, init) => {
      siteverify.push(new URLSearchParams(init?.body as URLSearchParams));
      return Promise.resolve(Response.json(world.turnstile ?? { success: true, hostname: 'shytalk.app' }));
    },
    deliver: (_login: SmtpLogin, mail: SmtpMail) => {
      if (world.mailFails) return Promise.reject(new Error('550 refused'));
      sent.push(mail);
      return Promise.resolve();
    },
  };
  const app = contactRoutes(deps);
  const env = {
    DB: db,
    ...(world.noSecret ? {} : { TURNSTILE_SECRET: 'secret' }),
    ...(world.noTokenKey ? {} : { TICKET_TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))) }),
    TURNSTILE_SITE_KEY: 'site-key',
    SMTP_LOGINS: JSON.stringify({ 'no-reply@shytalk.app': { user: 'u', pass: 'p' } }),
    ...(world.bounceDomain === undefined ? {} : { BOUNCE_DOMAIN: world.bounceDomain }),
    ...(world.testTickets ? { TEST_TICKET_PRODUCT: 'shytalk', TEST_TICKET_EMAIL: 'support-test+*@shyden.co.uk' } : {}),
    TICKET_TIMER,
  };
  const headers = { Origin: world.origin ?? ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' };
  const post = (body: unknown, product = 'shytalk') =>
    app.request(
      `/support-api/tickets?product=${product}`,
      { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) },
      env,
    );
  const config = (product = 'shytalk') => app.request(`/support-api/config?product=${product}`, { headers }, env);
  return { post, config, statements, sent, siteverify, timers };
}

const good = (over: Record<string, unknown> = {}) => ({
  email: 'ana@example.com',
  subject: 'Cannot sign in',
  category: 'account',
  message: 'The code never arrives.',
  fields: { Device: 'Pixel 9' },
  attachmentIds: [],
  turnstileToken: 'tok',
  ...over,
});

const ticketInserts = (statements: Statement[]) => statements.filter((s) => s.sql.includes('INSERT INTO tickets'));

describe('GET /support-api/config', () => {
  it('gives the product, its support type and fields, the categories, the Turnstile site key and the attachment limits', async () => {
    const { config } = appWith();
    const response = await config();
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(await response.json()).toEqual({
      product: { id: 'shytalk', name: 'ShyTalk' },
      types: [{ id: 'shytalk:support', name: 'Support', fields: JSON.parse(TYPE.fields_json) as unknown }],
      categories: ['question', 'bug', 'account', 'payment', 'other'],
      bug: { questions: bugQuestionsFor({}) },
      turnstileSiteKey: 'site-key',
      maxAttachments: 10,
      maxVideoSeconds: 30,
      // shyden-labs/shydesk#78: what the notice above Send says, and where it links.
      privacy: { en: 'https://shytalk.app/privacy', id: 'https://shytalk.app/id/privacy' },
      keepDays: { attachments: 30, text: 365 },
    });
  });

  // shyden-labs/shydesk#78 AC1: the notice above Send needs both policies, so without either the form does not show,
  // and the owner is told which product to fix.
  it.each(['privacy_url_en', 'privacy_url_id'])('does not show the form, and names the product, without %s', async (column) => {
    const { config } = appWith({ product: { ...PRODUCT, [column]: null } });
    const response = await config();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'The support form for ShyTalk is not set up yet: its English and Indonesian privacy policy links are missing.',
    });
  });

  it('gives no types while the product has no support type set up', async () => {
    const { config } = appWith({ type: null });
    expect(((await (await config()).json()) as { types: unknown[] }).types).toEqual([]);
  });

  it('answers an unknown product with 404 and no CORS header', async () => {
    const { config } = appWith();
    const response = await config('nope');
    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

/** The value a ticket insert binds to `column`: its place among the VALUES that are `?`, not literals. */
const boundTo = (insert: Statement | undefined, column: string): unknown => {
  const sql = insert?.sql ?? '';
  const columns =
    /\(([^)]*)\)/
      .exec(sql)?.[1]
      ?.split(',')
      .map((c) => c.trim()) ?? [];
  const values =
    /VALUES \((.*)\)\s*$/s
      .exec(sql)?.[1]
      ?.split(/,\s*(?![^(]*\))/)
      .map((v) => v.trim()) ?? [];
  const at = columns.indexOf(column);
  if (at === -1 || values[at] !== '?') return 'column not written';
  return insert?.values[values.slice(0, at).filter((v) => v === '?').length];
};

/** Shyden's wording, approved 2026-11-22 (shyden-labs/shydesk#263). */
const TEST_SITE_REPLY =
  'Thanks for trying the test version of ShyTalk. Your message has arrived safely. Requests from the live version of ShyTalk ' +
  'are always answered first, so messages from the test version have no set reply time and may not always get a reply. ' +
  'Every report still helps make ShyTalk better.';

// shyden-labs/shydesk#263: a TEST site's tickets go to the live desk, marked TEST, with the test-version reply.
describe('POST /support-api/tickets from a TEST site', () => {
  const fromTest = { origin: TEST_ORIGIN, turnstile: { success: true, hostname: 'test.shytalk.app' } };

  it('accepts a Turnstile result solved on the TEST host', async () => {
    const { post } = appWith(fromTest);
    expect((await post(good())).status).toBe(201);
  });

  it('stores the TEST site the ticket came from', async () => {
    const { post, statements } = appWith(fromTest);
    await post(good());
    expect(boundTo(ticketInserts(statements)[0], 'test_origin')).toBe(TEST_ORIGIN);
  });

  it('stores no TEST site for a ticket from the live site', async () => {
    const { post, statements } = appWith();
    await post(good());
    expect(boundTo(ticketInserts(statements)[0], 'test_origin')).toBeNull();
  });

  it("links to the ticket on the TEST site's own ticket page", async () => {
    const { post, sent } = appWith(fromTest);
    const body = (await (await post(good())).json()) as { ticketLink: string };
    expect(body.ticketLink).toMatch(/^https:\/\/test\.shytalk\.app\/support\/ticket#t=[A-Za-z0-9_-]{43}$/);
    expect(sent[0]?.text).toContain(body.ticketLink);
  });

  it('opens the notice email with the test-version reply', async () => {
    const { post, sent } = appWith(fromTest);
    await post(good());
    expect(sent[0]?.text).toContain(TEST_SITE_REPLY);
  });

  it('sends no test-version reply for a ticket from the live site', async () => {
    const { post, sent } = appWith();
    await post(good());
    expect(sent[0]?.text).not.toContain('test version');
  });
});

// shyden-labs/shydesk#363: the ticket keeps the language its form was shown in, and its emails speak it.
describe('POST /support-api/tickets from a form in another language', () => {
  it.each(EMAIL_LANGUAGES)('keeps %s with the ticket and sends the notice in it', async (language) => {
    const { post, statements, sent } = appWith();
    expect((await post(good({ language }))).status).toBe(201);
    expect(boundTo(ticketInserts(statements)[0], 'language')).toBe(language);
    expect(sent[0]?.subject).toBe(emailIn(language, 'ShyTalk').subject);
  });

  it.each(EMAIL_LANGUAGES)('opens the notice with the test-version reply in %s for a TEST ticket', async (language) => {
    const { post, sent } = appWith({ origin: TEST_ORIGIN, turnstile: { success: true, hostname: 'test.shytalk.app' } });
    await post(good({ language }));
    expect(sent[0]?.text).toContain(emailIn(language, 'ShyTalk').testSite);
  });

  it.each([
    ['none was sent', {}],
    ['it was English', { language: 'en' }],
    ['ShyDesk has no words for it', { language: 'fr' }],
    ['it names something every object has', { language: 'toString' }],
    ['it is not text', { language: ['id'] }],
  ])('keeps no language and writes in English when %s', async (_why, over) => {
    const { post, statements, sent } = appWith();
    expect((await post(good(over))).status).toBe(201);
    expect(boundTo(ticketInserts(statements)[0], 'language')).toBeNull();
    expect(sent[0]?.subject).toBe('Your ShyTalk support request');
  });
});

describe('POST /support-api/tickets', () => {
  // shyden-labs/shydesk#452: a request is taken only where the privacy notice could be shown, as the form is.
  const NOT_SET_UP = 'The support form for ShyTalk is not set up yet: its English and Indonesian privacy policy links are missing.';

  it.each(['privacy_url_en', 'privacy_url_id'])('refuses a request, storing nothing, for a product without %s', async (column) => {
    const { post, statements, siteverify, sent } = appWith({ product: { ...PRODUCT, [column]: null } });
    const response = await post(good());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: NOT_SET_UP });
    expect(ticketInserts(statements)).toHaveLength(0);
    expect(siteverify).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('refuses before reading the body, for a product without its privacy links', async () => {
    const { post } = appWith({ product: { ...PRODUCT, privacy_url_id: null } });
    const response = await post('not json at all');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: NOT_SET_UP });
  });

  it('writes the new-ticket notice down against the new ticket, with no message (shyden-labs/shydesk#232)', async () => {
    const { post, statements, sent } = appWith({ bounceDomain: 'bounce.example' });
    expect((await post(good())).status).toBe(201);
    const ticketId = ticketInserts(statements)[0]?.values[0];
    const notice = statements.find((s) => s.sql.startsWith('INSERT INTO notices'));
    expect(notice?.values.slice(1, 4)).toEqual([ticketId, null, 'ana@example.com']);
    expect(sent[0]?.envelopeFrom).toBe(`bounce-${String(notice?.values[0])}@bounce.example`);
  });

  it('creates the ticket, mails the notice and answers with the private link', async () => {
    const { post, statements, sent } = appWith();
    const response = await post(good());
    expect(response.status).toBe(201);
    const body = (await response.json()) as { ticketLink: string; emailSent: boolean };
    expect(body.emailSent).toBe(true);
    expect(body.ticketLink).toMatch(/^https:\/\/shytalk\.app\/support\/ticket#t=[A-Za-z0-9_-]{43}$/);
    expect(ticketInserts(statements)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('ana@example.com');
    expect(sent[0]?.text).toContain(body.ticketLink);
  });

  it('still creates the ticket and gives the link when the email could not be sent', async () => {
    const { post, statements } = appWith({ mailFails: true });
    const response = await post(good());
    expect(response.status).toBe(201);
    expect(((await response.json()) as { emailSent: boolean }).emailSent).toBe(false);
    expect(ticketInserts(statements)).toHaveLength(1);
  });

  it('keeps only the type fields, trimmed, and stores the email lower-cased', async () => {
    const { post, statements } = appWith();
    await post(good({ email: ' Ana@Example.COM ', fields: { Device: ' Pixel 9 ', Plan: 'Plus', Extra: 'dropped' } }));
    const values = ticketInserts(statements)[0]?.values ?? [];
    expect(values[3]).toBe('ana@example.com');
    expect(values[6]).toBe(JSON.stringify({ Device: 'Pixel 9', Plan: 'Plus' }));
  });

  it('checks Turnstile with the secret and the client IP', async () => {
    const { post, siteverify } = appWith();
    await post(good());
    expect(Object.fromEntries(siteverify[0] ?? [])).toEqual({ secret: 'secret', response: 'tok', remoteip: '203.0.113.9' });
  });

  it('refuses a failed Turnstile, creating nothing', async () => {
    const { post, statements } = appWith({ turnstile: { success: false } });
    const response = await post(good());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { turnstileToken: MESSAGES.turnstile } });
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it("refuses a Turnstile result solved on a host that is not one of the product's", async () => {
    const { post, statements } = appWith({ turnstile: { success: true, hostname: 'evil.example' } });
    const response = await post(good());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { turnstileToken: MESSAGES.turnstile } });
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('accepts a result from a testing key, which names no real host', async () => {
    const { post } = appWith({ turnstile: { success: true, hostname: 'example.com', metadata: { result_with_testing_key: true } } });
    expect((await post(good())).status).toBe(201);
  });

  it('accepts a Turnstile result solved on any of the product hosts, port or not', async () => {
    const { post } = appWith({ turnstile: { success: true, hostname: 'localhost' } });
    expect((await post(good())).status).toBe(201);
  });

  it('refuses the 6th ticket from one email within the hour', async () => {
    const { post, statements } = appWith({ counts: { email: 6 } });
    const response = await post(good());
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: MESSAGES.tooMany });
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('lets the 5th ticket from one email through', async () => {
    const { post } = appWith({ counts: { email: 5 } });
    expect((await post(good())).status).toBe(201);
  });

  it('refuses the 21st ticket from one IP within the hour', async () => {
    const { post, statements } = appWith({ counts: { ip: 21 } });
    const response = await post(good());
    expect(response.status).toBe(429);
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('counts the email limit by the lower-cased email and the IP limit by the client IP, an hour each', async () => {
    const { post, statements } = appWith({ counts: { ip: 20 } });
    await post(good({ email: 'Ana@Example.com' }));
    const counted = statements.filter((s) => String(s.values[0]).startsWith('contact:'));
    expect(counted.map((s) => s.values[0])).toEqual(['contact:ip:203.0.113.9', 'contact:email:ana@example.com']);
    expect(counted.every((s) => (s.values[1] as number) - (s.values[2] as number) === 3_600_000)).toBe(true);
  });

  it('does not count a request that failed Turnstile', async () => {
    const { post, statements } = appWith({ turnstile: { success: false } });
    await post(good());
    expect(statements.some((s) => String(s.values[0]).startsWith('contact:'))).toBe(false);
  });

  it('takes the attachments the product finished uploading', async () => {
    const { post, statements } = appWith({ attachments: ['a1'] });
    expect((await post(good({ attachmentIds: ['a1'] }))).status).toBe(201);
    expect(statements.some((s) => s.sql.startsWith('UPDATE attachments'))).toBe(true);
  });

  it('refuses an attachment it cannot take, creating nothing', async () => {
    const { post, statements } = appWith({ attachments: [] });
    const response = await post(good({ attachmentIds: ['theirs'] }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { attachmentIds: MESSAGES.attachmentMissing } });
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it.each([
    ['email', { email: '' }, MESSAGES.emailInvalid],
    ['email', { email: 'not-an-email' }, MESSAGES.emailInvalid],
    ['email', { email: `${'a'.repeat(250)}@b.co` }, MESSAGES.emailInvalid],
    ['subject', { subject: '   ' }, MESSAGES.subjectRequired],
    ['subject', { subject: 's'.repeat(151) }, MESSAGES.subjectTooLong],
    ['category', { category: 'refund' }, MESSAGES.categoryInvalid],
    ['message', { message: '' }, MESSAGES.messageRequired],
    ['message', { message: 'm'.repeat(10_001) }, MESSAGES.messageTooLong],
    ['fields.Device', { fields: {} }, MESSAGES.fieldRequired],
    ['fields.Device', { fields: { Device: 'd'.repeat(1_001) } }, MESSAGES.fieldTooLong],
    ['fields.Plan', { fields: { Device: 'x', Plan: 'Gold' } }, MESSAGES.fieldChoice],
    ['attachmentIds', { attachmentIds: Array.from({ length: 11 }, (_, i) => `a${i}`) }, MESSAGES.tooManyAttachments],
    ['turnstileToken', { turnstileToken: '' }, MESSAGES.turnstile],
  ])('refuses a bad %s with its own message', async (field, over, message) => {
    const { post, statements, siteverify } = appWith();
    const response = await post(good(over));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { [field]: message } });
    expect(ticketInserts(statements)).toHaveLength(0);
    expect(siteverify).toHaveLength(0);
  });

  // A bug is reported by answering the set questions (shyden-labs/shydesk#516 AC1);
  // `happened` is the Message box, so it is never sent under `bug`.
  const bugAnswers = (over: Record<string, string> = {}) => ({
    where: 'Not sure',
    expected: 'The code arrives.',
    steps: '1. Open sign-in\n2. Ask for a code',
    output: '',
    often: 'Every time',
    device: 'A web browser on a computer',
    system: '',
    version: '',
    ...over,
  });
  const bug = (answers: Record<string, unknown>) => good({ category: 'bug', bug: answers });

  it.each(['where', 'expected', 'steps', 'often', 'device'])('refuses a bug with no %s answer', async (key) => {
    const { post, statements } = appWith();
    const response = await post(bug(bugAnswers({ [key]: '  ' })));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { [`bug.${key}`]: MESSAGES.fieldRequired } });
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it.each([
    ['often', 'Daily', MESSAGES.fieldChoice],
    ['where', 'The moon', MESSAGES.fieldChoice],
    ['device', 'A toaster', MESSAGES.fieldChoice],
    ['expected', 'e'.repeat(10_001), MESSAGES.messageTooLong],
    ['steps', 's'.repeat(10_001), MESSAGES.messageTooLong],
    ['output', 'o'.repeat(10_001), MESSAGES.messageTooLong],
    ['system', 's'.repeat(1_001), MESSAGES.fieldTooLong],
    ['version', 'v'.repeat(1_001), MESSAGES.fieldTooLong],
  ])('refuses a bad bug %s answer with its own message', async (key, answer, message) => {
    const { post } = appWith();
    const response = await post(bug(bugAnswers({ [key]: answer })));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { [`bug.${key}`]: message } });
  });

  it('lets a long answer up to its limit through', async () => {
    const { post } = appWith();
    const response = await post(bug(bugAnswers({ steps: 's'.repeat(10_000), version: 'v'.repeat(1_000) })));
    expect(response.status).toBe(201);
  });

  it('refuses a bug with no answers at all, naming every required one', async () => {
    const { post } = appWith();
    const response = await post(good({ category: 'bug' }));
    expect(response.status).toBe(400);
    const required = ['where', 'expected', 'steps', 'often', 'device'];
    expect(await response.json()).toEqual({
      errors: Object.fromEntries(required.map((key) => [`bug.${key}`, MESSAGES.fieldRequired])),
    });
  });

  it('cannot read bug answers that are not text', async () => {
    const { post } = appWith();
    for (const answers of [['Not sure'], 'Not sure', bugAnswers({ often: 3 as unknown as string })]) {
      const response = await post(bug(answers as Record<string, unknown>));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: MESSAGES.badRequest });
    }
  });

  it('stores each bug answer under its question with the type fields, the output exactly as typed', async () => {
    const { post, statements } = appWith();
    const output = '  Error 42\n    at signIn ';
    const response = await post(
      bug(bugAnswers({ where: ' Something else ', output, system: ' Android 15 ', version: '', happened: 'dropped', Extra: 'dropped' })),
    );
    expect(response.status).toBe(201);
    const values = ticketInserts(statements)[0]?.values ?? [];
    expect(values[6]).toBe(
      JSON.stringify({
        Device: 'Pixel 9',
        'Where did it go wrong?': 'Something else',
        'What did you expect to happen?': 'The code arrives.',
        'What steps lead to it?': '1. Open sign-in\n2. Ask for a code',
        'Any message or output, exactly as shown': output,
        'How often does it happen?': 'Every time',
        'Device or computer': 'A web browser on a computer',
        'System and version, such as Android 15 or Windows 11': 'Android 15',
      }),
    );
  });

  // A product's own where and device lists (shyden-labs/shydesk#516 AC3).
  const OWN_LISTS = { where: ['Chat', 'Profile'], device: ['An Android phone'], words: { id: { where: ['Obrolan', 'Profil'] } } };

  it("answers the bug questions with the product's own lists", async () => {
    const { config } = appWith({ type: { ...TYPE, bug_lists_json: JSON.stringify(OWN_LISTS) } });
    const body = (await (await config()).json()) as { bug: unknown };
    expect(body.bug).toEqual({ questions: bugQuestionsFor(OWN_LISTS) });
  });

  it('answers the bug questions with the default lists while the product has no support type', async () => {
    const { config } = appWith({ type: null });
    const body = (await (await config()).json()) as { bug: unknown };
    expect(body.bug).toEqual({ questions: bugQuestionsFor({}) });
  });

  it("takes a bug's where and device from the product's own lists and refuses the defaults", async () => {
    const { post } = appWith({ type: { ...TYPE, bug_lists_json: JSON.stringify(OWN_LISTS) } });
    const own = await post(bug(bugAnswers({ where: 'Profile', device: 'An Android phone' })));
    expect(own.status).toBe(201);
    const defaults = await post(bug(bugAnswers()));
    expect(defaults.status).toBe(400);
    expect(await defaults.json()).toEqual({ errors: { 'bug.where': MESSAGES.fieldChoice, 'bug.device': MESSAGES.fieldChoice } });
  });

  it('takes no bug answers for any other category', async () => {
    const { post, statements } = appWith();
    const response = await post(good({ bug: bugAnswers({ steps: '' }) }));
    expect(response.status).toBe(201);
    expect(ticketInserts(statements)[0]?.values[6]).toBe(JSON.stringify({ Device: 'Pixel 9' }));
  });

  it('treats a field sent as something other than text as empty', async () => {
    const { post } = appWith();
    const response = await post(good({ email: 42 }));
    expect(await response.json()).toEqual({ errors: { email: MESSAGES.emailInvalid } });
  });

  it('reads missing extra fields and attachments as none', async () => {
    const { post } = appWith();
    const { fields: _fields, attachmentIds: _ids, ...bare } = good();
    const response = await post(bare);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ errors: { 'fields.Device': MESSAGES.fieldRequired } });
  });

  it('refuses any answer to a choice field that has no options', async () => {
    const type = { ...TYPE, fields_json: JSON.stringify([{ label: 'Plan', kind: 'select', required: false }]) };
    const { post } = appWith({ type });
    const response = await post(good({ fields: { Plan: 'Free' } }));
    expect(await response.json()).toEqual({ errors: { 'fields.Plan': MESSAGES.fieldChoice } });
  });

  it('answers 503 and names the missing setting when the Turnstile secret is not set, asking nothing of siteverify', async () => {
    const { post, statements, siteverify } = appWith({ noSecret: true });
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.join(' '));
    try {
      const response = await post(good());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: MESSAGES.unavailable });
    } finally {
      console.error = original;
    }
    expect(logged).toEqual(['TURNSTILE_SECRET is not set: no support request can be checked']);
    expect(siteverify).toHaveLength(0);
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('answers 503 and names the missing setting when the token key is not set, writing nothing', async () => {
    const { post, statements } = appWith({ noTokenKey: true });
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.join(' '));
    try {
      const response = await post(good());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: MESSAGES.unavailable });
    } finally {
      console.error = original;
    }
    expect(logged).toEqual(['TICKET_TOKEN_KEY is not set: no support request can be saved']);
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('fails the request when the ticket cannot be written, sending no email', async () => {
    const { post, sent } = appWith({ ticketWriteFails: true });
    const response = await post(good());
    expect(response.status).toBe(500);
    expect(sent).toHaveLength(0);
  });

  it('accepts a subject of exactly 150 and a message of exactly 10,000 characters', async () => {
    const { post } = appWith();
    expect((await post(good({ subject: 's'.repeat(150), message: 'm'.repeat(10_000) }))).status).toBe(201);
  });

  it('names every bad field at once', async () => {
    const { post } = appWith();
    const response = await post(good({ email: 'x', subject: '', message: '' }));
    expect(Object.keys(((await response.json()) as { errors: object }).errors).sort()).toEqual(['email', 'message', 'subject']);
  });

  it.each([
    ['a body that is not JSON', '{'],
    ['a body that is not an object', '[]'],
    ['fields that are not an object', JSON.stringify(good({ fields: ['Pixel'] }))],
    ['attachment ids that are not a list of strings', JSON.stringify(good({ attachmentIds: [1] }))],
    ['a field value that is not text', JSON.stringify(good({ fields: { Device: 9 } }))],
  ])('refuses %s', async (_case, body) => {
    const { post, statements } = appWith();
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('answers 404 while the product has no support type set up', async () => {
    const { post, statements } = appWith({ type: null });
    expect((await post(good())).status).toBe(404);
    expect(ticketInserts(statements)).toHaveLength(0);
  });

  it('answers an unknown product with 404 and no CORS header', async () => {
    const { post } = appWith();
    const response = await post(good(), 'nope');
    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

// shyden-labs/shydesk#254: on dev, a test request from shyden.co.uk's journey arms its ticket's timer to clear it an
// hour after creation; any other sender's ticket gets no timer at creation.
describe('POST /support-api/tickets with the dev test-ticket setting', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("arms the new ticket's timer to clear it an hour later when the sender matches", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = Date.UTC(2026, 10, 22, 1);
    vi.setSystemTime(now);
    const { post, statements, timers } = appWith({ testTickets: true });
    const res = await post(good({ email: 'support-test+webkit-1763769600@shyden.co.uk' }));
    expect(res.status).toBe(201);
    const ticketId = ticketInserts(statements)[0]?.values[0];
    expect(timers).toHaveLength(1);
    expect(timers[0]?.name).toBe(ticketId);
    expect(timers[0]?.ticketId).toBe(ticketId);
    const plan = timers[0]?.plan as { schedule: { clear: number }; cancel: unknown[] };
    expect(plan.cancel).toEqual([]);
    expect(plan.schedule).toEqual({ clear: now + 3_600_000 });
  });

  it('arms nothing for any other sender', async () => {
    const { post, timers } = appWith({ testTickets: true });
    expect((await post(good())).status).toBe(201);
    expect(timers).toEqual([]);
  });

  it('arms nothing without the setting, as on live', async () => {
    const { post, timers } = appWith();
    expect((await post(good({ email: 'support-test+webkit-1@shyden.co.uk' }))).status).toBe(201);
    expect(timers).toEqual([]);
  });
});
