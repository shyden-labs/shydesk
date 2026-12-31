import { describe, it, expect, beforeAll } from 'vitest';
import { SignJWT, createLocalJWKSet, type JWTVerifyGetKey } from 'jose';
import { PUBLIC_JWK, signingKey } from '../fixtures/access-keys.ts';
import { adminRoutes } from '../../src/admin/routes.ts';
import type { StaffEnv } from '../../src/auth/staff.ts';
import { hashKey } from '../../src/products.ts';
import { standInDb, type Answer, type Statement } from './d1-stand-in.ts';

/**
 * The admin settings screen (shyden-labs/shydesk#17 AC2, AC3): admin-only
 * routes under /admin, on a D1 stand-in. A rep gets 404 on every route, so a
 * rep cannot even learn the screen exists.
 */

const TEAM = 'shydesk-test.cloudflareaccess.com';
const AUD = 'aud-tag-for-the-desk';
const ADMIN = 'admin@example.com';
const REP = 'rep@example.com';
const ORIGIN = 'http://localhost';

let jwks: JWTVerifyGetKey;
let sign: (email: string) => Promise<string>;

beforeAll(async () => {
  const privateKey = await signingKey();
  jwks = createLocalJWKSet({ keys: [{ ...PUBLIC_JWK, kid: 'k1', alg: 'RS256' }] });
  sign = (email) =>
    new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setAudience(AUD)
      .setIssuer(`https://${TEAM}`)
      .setExpirationTime('5m')
      .sign(privateKey);
});

const productRow = (id: string, name = `Product ${id}`) => ({
  id,
  name,
  sender_address: `no-reply@${id}.example`,
  ticket_page_url: `https://${id}.example/ticket`,
  allowed_origins_json: JSON.stringify([`https://${id}.example`]),
  test_origins_json: '[]',
  monthly_email_share: 100,
  attachments_keep_days: 30,
  text_keep_days: 365,
  created_at: 1,
  // Release 2 settings (shyden-labs/shydesk#58), as getModeration reads them.
  punishments_json: '[]',
  callback_url: null as string | null,
  appeal_page_url: null as string | null,
  has_secret: 0,
});

interface World {
  products: ReturnType<typeof productRow>[];
  staff: { email: string; role: string }[];
  grants: { email: string; product_id: string }[];
  keys: { hash: string; label: string; created_at: number; revoked_at: number | null; product_id: string }[];
  /** The stored_bytes counter, and the rows the overdue query returns. */
  stored?: number;
  overdue?: { kind: string; id: string; product_id: string; due_at: number }[];
  /** Products that have a saved support ticket type (shyden-labs/shydesk#237). */
  typed?: string[];
}

const world = (): World => ({
  products: [productRow('shytalk'), productRow('yawelo-idle')],
  staff: [{ email: REP, role: 'rep' }],
  grants: [{ email: REP, product_id: 'shytalk' }],
  keys: [],
});

const answerFrom =
  (w: World): Answer =>
  (sql, values) => {
    if (/UNION ALL/.test(sql)) return w.overdue ?? [];
    if (/FROM counters/.test(sql)) return w.stored === undefined ? [] : [{ value: w.stored }];
    if (/NOT EXISTS/.test(sql)) return w.products.filter((p) => !(w.typed ?? []).includes(p.id)).map((p) => ({ id: p.id, name: p.name }));
    if (/FROM products WHERE id = \?/.test(sql)) return w.products.filter((p) => p.id === values[0]);
    if (/FROM products WHERE id IN/.test(sql)) return w.products.filter((p) => values.includes(p.id));
    if (/FROM products/.test(sql)) return w.products;
    if (/FROM staff_products WHERE lower/.test(sql)) return w.grants.filter((g) => g.email === values[0]);
    if (/FROM staff_products/.test(sql)) return w.grants;
    if (/FROM staff WHERE lower/.test(sql)) return w.staff.filter((s) => s.email === values[0]);
    if (/FROM staff/.test(sql)) return w.staff;
    if (/FROM api_keys/.test(sql)) return w.keys.filter((k) => k.product_id === values[0]);
    return [];
  };

function setup(w: World = world()): { env: StaffEnv; statements: Statement[] } {
  const { db, statements } = standInDb(answerFrom(w));
  return { env: { DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, FIRST_ADMIN_EMAIL: ADMIN }, statements };
}

const app = () => adminRoutes(jwks);

async function get(path: string, who: string, env: StaffEnv): Promise<Response> {
  return app().request(path, { headers: { 'Cf-Access-Jwt-Assertion': await sign(who) } }, env);
}

async function post(path: string, who: string, env: StaffEnv, form: Record<string, string | string[]>, origin = ORIGIN): Promise<Response> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) for (const one of [v].flat()) body.append(k, one);
  return app().request(
    path,
    {
      method: 'POST',
      body,
      headers: { 'Cf-Access-Jwt-Assertion': await sign(who), 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
    },
    env,
  );
}

const writes = (statements: Statement[]) => statements.filter((s) => s.method === 'run' || s.method === 'batch');

const PRODUCT_FORM = {
  id: 'new-app',
  name: 'New App',
  senderAddress: 'no-reply@new.example',
  ticketPageUrl: 'https://new.example/ticket',
  allowedOrigins: 'https://new.example\nhttps://dev.new.example',
  testOrigins: ' https://test.new.example \n\n',
  monthlyEmailShare: '50',
  attachmentsKeepDays: '30',
  textKeepDays: '365',
  privacyPolicyUrlEn: 'https://new.example/privacy',
  privacyPolicyUrlId: 'https://new.example/id/privacy',
};

describe('who may use /admin', () => {
  it.each([
    ['GET', '/admin'],
    ['GET', '/admin/products/shytalk'],
    ['GET', '/admin/products/yawelo-idle'],
    ['GET', '/admin/staff'],
    ['GET', '/admin/no-such-page'],
    ['POST', '/admin/products'],
    ['POST', '/admin/products/shytalk/support'],
    ['POST', '/admin/products/shytalk/canned'],
    ['POST', '/admin/products/shytalk/api-keys'],
    ['POST', '/admin/products/shytalk/api-keys/abc/revoke'],
    ['POST', '/admin/staff'],
    ['POST', '/admin/products/shytalk/punishments'],
    ['POST', '/admin/products/shytalk/report-reasons'],
    ['POST', '/admin/products/shytalk/callback'],
    ['POST', '/admin/products/shytalk/signing-secret'],
  ])('a rep gets 404 on %s %s and nothing is written', async (method, path) => {
    const { env, statements } = setup();
    const response = method === 'GET' ? await get(path, REP, env) : await post(path, REP, env, PRODUCT_FORM);
    expect(response.status).toBe(404);
    expect(writes(statements)).toEqual([]);
  });

  it('refuses a request with no Access token with 401', async () => {
    const { env } = setup();
    expect((await app().request('/admin', {}, env)).status).toBe(401);
  });

  it('refuses someone Access let in who is not staff with 403', async () => {
    const { env } = setup();
    expect((await get('/admin', 'stranger@example.com', env)).status).toBe(403);
  });

  it("refuses an admin's form post from another origin and writes nothing", async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products', ADMIN, env, PRODUCT_FORM, 'https://evil.example');
    expect(response.status).toBe(403);
    expect(writes(statements)).toEqual([]);
  });

  it('answers 404 for a page that does not exist', async () => {
    const { env } = setup();
    expect((await get('/admin/no-such-page', ADMIN, env)).status).toBe(404);
  });
});

describe('products', () => {
  it('lists every product with links to each', async () => {
    const { env } = setup();
    const page = await (await get('/admin', ADMIN, env)).text();
    expect(page).toContain('href="/admin/products/shytalk"');
    expect(page).toContain('href="/admin/products/yawelo-idle"');
  });

  it('escapes what admins typed', async () => {
    const w = world();
    w.products = [productRow('shytalk', '<script>alert(1)</script>')];
    const page = await (await get('/admin', ADMIN, setup(w).env)).text();
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('adds a product from the form and goes to its page', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products', ADMIN, env, PRODUCT_FORM);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/admin/products/new-app');
    const write = writes(statements)[0];
    expect(write?.sql).toMatch(/INSERT INTO products/);
    expect(write?.values.slice(0, 11)).toEqual([
      'new-app',
      'New App',
      'no-reply@new.example',
      'https://new.example/ticket',
      '["https://new.example","https://dev.new.example"]',
      // Its TEST sites, one per line, trimmed (shyden-labs/shydesk#263 AC1).
      '["https://test.new.example"]',
      50,
      30,
      365,
      'https://new.example/privacy',
      'https://new.example/id/privacy',
    ]);
  });

  // shyden-labs/shydesk#78 AC1: a product is saved only with both privacy policy links.
  it.each([
    ['privacyPolicyUrlEn', 'English privacy policy URL must be an https address.'],
    ['privacyPolicyUrlId', 'Indonesian privacy policy URL must be an https address.'],
  ] as const)('asks for %s on the product page and refuses to save without it', async (field, message) => {
    const { env } = setup();
    const page = await (await get('/admin', ADMIN, env)).text();
    expect(page).toContain(`<input id="${field}" name="${field}" type="url" value="" required />`);
    const response = await post('/admin/products', ADMIN, env, { ...PRODUCT_FORM, [field]: '' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(message);
  });

  it('shows every error and keeps what was typed when the form is invalid', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products', ADMIN, env, { ...PRODUCT_FORM, id: 'Bad Id', monthlyEmailShare: '' });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Product id must be 2 to 40 lowercase letters, digits or hyphens.');
    expect(page).toContain('Monthly email share must be a whole number of 0 or more.');
    expect(page).toContain('value="Bad Id"');
    expect(page).toContain('role="alert"');
    expect(writes(statements)).toEqual([]);
  });

  it("shows a product's settings page", async () => {
    const { env } = setup();
    const response = await get('/admin/products/shytalk', ADMIN, env);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('value="no-reply@shytalk.example"');
  });

  it("shows the product's TEST origins in their own box, which may be left empty (shyden-labs/shydesk#263)", async () => {
    const page = await (await get('/admin/products/shytalk', ADMIN, setup().env)).text();
    expect(page).toContain('<label for="testOrigins">TEST site origins, one per line (their tickets are marked TEST)</label>');
    expect(page).toContain('<textarea id="testOrigins" name="testOrigins" rows="2"></textarea>');
  });

  it('keeps the typed TEST origins when the form is refused', async () => {
    const response = await post('/admin/products', ADMIN, setup().env, { ...PRODUCT_FORM, testOrigins: 'https://new.example' });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Test origin &quot;https://new.example&quot; is already an allowed origin.');
    expect(page).toContain('name="testOrigins" rows="2">https://new.example</textarea>');
  });

  it('answers 404 for a product that does not exist', async () => {
    const { env } = setup();
    expect((await get('/admin/products/ghost', ADMIN, env)).status).toBe(404);
  });

  it('saves a product from its own page under its own id', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk', ADMIN, env, { ...PRODUCT_FORM, id: 'something-else' });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/admin/products/shytalk');
    expect(writes(statements)[0]?.values[0]).toBe('shytalk');
  });
});

describe('support fields', () => {
  it('leaves the type name blank and says none is saved when the product has no type (shyden-labs/shydesk#237 AC4)', async () => {
    const page = await (await get('/admin/products/shytalk', ADMIN, setup().env)).text();
    expect(page).toContain('<input id="supportName" name="name" value="" required />');
    expect(page).toContain('<p role="alert">No ticket type is saved yet, so the support form cannot draw. Save one below.</p>');
  });

  it('saves the support type with one field per line', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/support', ADMIN, env, {
      name: 'Support',
      fields: 'Device; text; required\nArea; select; optional; Chat, Profile\n\n',
    });
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values[4]).toBe(
      JSON.stringify([
        { label: 'Device', kind: 'text', required: true },
        { label: 'Area', kind: 'select', required: false, options: ['Chat', 'Profile'] },
      ]),
    );
  });

  it('refuses a field line it cannot read, naming the line', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/support', ADMIN, env, { name: 'Support', fields: 'Device; text; maybe' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Line 1: write label; text or select; required or optional; then options for a choice list.');
    expect(writes(statements)).toEqual([]);
  });

  it('refuses a choice list with no options', async () => {
    const { env } = setup();
    const response = await post('/admin/products/shytalk/support', ADMIN, env, { name: 'Support', fields: 'Area; select; required' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Field &quot;Area&quot; is a choice list and needs at least one option.');
  });

  // shyden-labs/shydesk#309: each field's label and choices, as the customer reads them in another language.
  describe('in other languages', () => {
    const FIELDS = 'Device; text; required\nArea; select; optional; Chat, Profile';
    const save = (env: ReturnType<typeof setup>['env'], words: Record<string, string>) =>
      post('/admin/products/shytalk/support', ADMIN, env, { name: 'Support', fields: FIELDS, ...words });

    it('saves the words of each language filled in, and none for a box left empty', async () => {
      const { env, statements } = setup();
      const response = await save(env, { words_id: 'Perangkat\nBagian; Obrolan, Profil\n', words_th: ' \n' });
      expect(response.status).toBe(303);
      expect(JSON.parse(String(writes(statements)[0]?.values[4]))).toEqual([
        { label: 'Device', kind: 'text', required: true, words: { id: { label: 'Perangkat' } } },
        {
          label: 'Area',
          kind: 'select',
          required: false,
          options: ['Chat', 'Profile'],
          words: { id: { label: 'Bagian', options: ['Obrolan', 'Profil'] } },
        },
      ]);
    });

    it.each([
      ['too few lines', 'Perangkat', 'Indonesian: write one line for each of the 2 fields, in the same order.'],
      ['too many lines', 'a\nb; c, d\ne', 'Indonesian: write one line for each of the 2 fields, in the same order.'],
      ['a line with no label', 'Perangkat\n; Obrolan, Profil', 'Indonesian line 2: write label; then the 2 options of &quot;Area&quot;.'],
      ['a choice missing', 'Perangkat\nBagian; Obrolan', 'Indonesian line 2: write label; then the 2 options of &quot;Area&quot;.'],
      [
        'choices on a text field',
        'Perangkat; x\nBagian; Obrolan, Profil',
        'Indonesian line 1: write only the label of &quot;Device&quot;.',
      ],
    ])('refuses %s, and keeps what was typed', async (_what, typed, error) => {
      const { env, statements } = setup();
      const response = await save(env, { words_id: typed });
      expect(response.status).toBe(400);
      const page = await response.text();
      expect(page).toContain(error);
      expect(page).toContain(`<textarea id="words_id" name="words_id" rows="4" lang="id">${typed}</textarea>`);
      expect(writes(statements)).toEqual([]);
    });
  });
  // shyden-labs/shydesk#516 AC3: each product's own choices for a bug report's where and device questions.
  describe('bug report choices', () => {
    const save = (env: ReturnType<typeof setup>['env'], typed: Record<string, string>) =>
      post('/admin/products/shytalk/support', ADMIN, env, { name: 'Support', fields: '', ...typed });
    const savedLists = (statements: ReturnType<typeof setup>['statements']): unknown =>
      JSON.parse(String(writes(statements)[0]?.values[7]));

    it('saves the where and device choices and their words in each language filled in', async () => {
      const { env, statements } = setup();
      const response = await save(env, {
        bug_lists: 'where; Chat, Profile\ndevice; An Android phone\n',
        bug_words_id: 'where; Obrolan, Profil\n',
        bug_words_th: ' \n',
      });
      expect(response.status).toBe(303);
      expect(savedLists(statements)).toEqual({
        where: ['Chat', 'Profile'],
        device: ['An Android phone'],
        words: { id: { where: ['Obrolan', 'Profil'] } },
      });
    });

    it('saves no lists of its own while the box is left empty', async () => {
      const { env, statements } = setup();
      expect((await save(env, {})).status).toBe(303);
      expect(savedLists(statements)).toEqual({});
    });

    it.each([
      [
        'a list other than where or device',
        { bug_lists: 'room; A' },
        'Bug report choices line 1: write where or device; then its choices, separated by commas.',
      ],
      [
        'a list with no choices',
        { bug_lists: 'where; Chat\ndevice;' },
        'Bug report choices line 2: write where or device; then its choices, separated by commas.',
      ],
      ['a list given twice', { bug_lists: 'where; A\nwhere; B' }, 'Bug report choices line 2: where is already given.'],
      [
        'words with a choice missing',
        { bug_lists: 'where; Chat, Profile', bug_words_id: 'where; Obrolan' },
        'Indonesian bug report choices: write where; then its 2 choices, in the same order.',
      ],
      [
        'words for a list left to the default',
        { bug_lists: 'where; Chat', bug_words_id: 'device; Ponsel' },
        'Indonesian bug report choices: device has no choices of its own to translate.',
      ],
      [
        'a words line it cannot read',
        { bug_lists: 'where; Chat', bug_words_vi: 'Trò chuyện' },
        'Vietnamese bug report choices line 1: write where or device; then its choices, separated by commas.',
      ],
    ])('refuses %s, and keeps what was typed', async (_what, typed, error) => {
      const { env, statements } = setup();
      const response = await save(env, typed);
      expect(response.status).toBe(400);
      const page = await response.text();
      expect(page).toContain(error);
      expect(page).toContain(`<textarea id="bug_lists" name="bug_lists" rows="2">${typed.bug_lists}</textarea>`);
      expect(writes(statements)).toEqual([]);
    });
  });
});

describe('canned replies', () => {
  it('adds a canned reply for every type of the product', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/canned', ADMIN, env, { name: 'Thanks', body: 'Thanks for writing.', typeId: '' });
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values.slice(1)).toEqual(['shytalk', null, 'Thanks', 'Thanks for writing.']);
  });

  it('refuses an empty reply with the reason on the page', async () => {
    const { env } = setup();
    const response = await post('/admin/products/shytalk/canned', ADMIN, env, { name: 'Thanks', body: '', typeId: '' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Reply text is required.');
  });
});

describe('API keys', () => {
  it('shows a new key once and stores only its hash', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/api-keys', ADMIN, env, { label: 'Feed reader' });
    expect(response.status).toBe(200);
    const page = await response.text();
    const key = /<output[^>]*>([A-Za-z0-9_-]{43})<\/output>/.exec(page)?.[1] ?? '';
    expect(key).toHaveLength(43);
    expect(page).toContain('shown once');
    expect(writes(statements)[0]?.values[0]).toBe(await hashKey(key));
    expect(JSON.stringify(statements)).not.toContain(key);
  });

  it('never shows a stored key again, only the start of its hash', async () => {
    const w = world();
    const hash = await hashKey('the-key');
    w.keys = [{ hash, label: 'Feed reader', created_at: 1, revoked_at: null, product_id: 'shytalk' }];
    const page = await (await get('/admin/products/shytalk', ADMIN, setup(w).env)).text();
    expect(page).toContain('Feed reader');
    expect(page).toContain(hash.slice(0, 12));
    expect(page).not.toContain('the-key');
  });

  it('refuses an empty label', async () => {
    const { env } = setup();
    const response = await post('/admin/products/shytalk/api-keys', ADMIN, env, { label: ' ' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Label is required.');
  });

  it("revokes a key within the product's page", async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/api-keys/abc123/revoke', ADMIN, env, {});
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values.slice(1)).toEqual(['abc123', 'shytalk']);
  });
});

describe('staff', () => {
  it('lists staff with their products', async () => {
    const { env } = setup();
    const page = await (await get('/admin/staff', ADMIN, env)).text();
    expect(page).toContain(REP);
    expect(page).toContain('shytalk');
  });

  it('grants a rep products from ticked boxes', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/staff', ADMIN, env, {
      email: 'new@example.com',
      role: 'rep',
      products: ['shytalk', 'yawelo-idle'],
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/admin/staff');
    expect(writes(statements).map((s) => s.values)).toEqual([
      ['new@example.com', 'rep', expect.any(Number)],
      ['new@example.com'],
      ['new@example.com', 'shytalk'],
      ['new@example.com', 'yawelo-idle'],
    ]);
  });

  it('refuses a grant to a product that does not exist', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/staff', ADMIN, env, { email: 'new@example.com', role: 'rep', products: 'ghost' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('No such product: ghost.');
    expect(writes(statements)).toEqual([]);
  });
});

describe('product routes for a product that does not exist', () => {
  it.each([
    '/admin/products/ghost',
    '/admin/products/ghost/support',
    '/admin/products/ghost/canned',
    '/admin/products/ghost/api-keys',
    '/admin/products/ghost/api-keys/abc/revoke',
  ])('an admin gets 404 on POST %s and nothing is written', async (path) => {
    const { env, statements } = setup();
    expect((await post(path, ADMIN, env, { ...PRODUCT_FORM, label: 'A', body: 'B', fields: '' })).status).toBe(404);
    expect(writes(statements)).toEqual([]);
  });
});

describe('refusals and failures', () => {
  it("shows the errors on the product's own page when its settings are invalid", async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk', ADMIN, env, { ...PRODUCT_FORM, name: ' ' });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Name is required.');
    expect(page).toContain('value="shytalk"');
    expect(writes(statements)).toEqual([]);
  });

  it('treats a file sent in a text field as empty', async () => {
    const { env } = setup();
    const body = new FormData();
    for (const [k, v] of Object.entries(PRODUCT_FORM)) body.append(k, v);
    body.set('name', new File(['x'], 'name.txt'));
    const response = await app().request(
      '/admin/products',
      { method: 'POST', body, headers: { 'Cf-Access-Jwt-Assertion': await sign(ADMIN), Origin: ORIGIN } },
      env,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Name is required.');
  });

  it('answers 500 when the database fails, rather than saying it saved', async () => {
    const w = world();
    const { db } = standInDb((sql, values) => {
      if (/INSERT INTO products/.test(sql)) throw new Error('D1 is down');
      return answerFrom(w)(sql, values);
    });
    const env: StaffEnv = { DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, FIRST_ADMIN_EMAIL: ADMIN };
    expect((await post('/admin/products', ADMIN, env, PRODUCT_FORM)).status).toBe(500);
  });
});

describe('pages with saved settings', () => {
  const FIELDS = [
    { label: 'Device', kind: 'text', required: true, words: { vi: { label: 'Thiết bị' } } },
    {
      label: 'Area',
      kind: 'select',
      required: false,
      options: ['Chat', 'Profile'],
      words: { vi: { label: 'Khu vực', options: ['Trò chuyện', 'Hồ sơ'] } },
    },
  ];

  const BUG_LISTS = { where: ['Chat', 'Profile'], device: ['An iPhone'], words: { vi: { where: ['Trò chuyện', 'Hồ sơ'] } } };

  function filled(): StaffEnv {
    const w = world();
    const base = answerFrom(w);
    const { db } = standInDb((sql, values) => {
      if (/FROM ticket_types WHERE product_id = \? AND kind = 'support'/.test(sql))
        return [{ id: 'shytalk:support', name: 'Help', fields_json: JSON.stringify(FIELDS), bug_lists_json: JSON.stringify(BUG_LISTS) }];
      if (/FROM canned_replies/.test(sql)) return [{ id: 'c1', type_id: null, name: 'Thanks', body: 'Thanks for writing.' }];
      if (/FROM api_keys/.test(sql)) return [{ hash: 'f'.repeat(64), label: 'Old feed', created_at: 1, revoked_at: 2 }];
      return base(sql, values);
    });
    return { DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, FIRST_ADMIN_EMAIL: ADMIN };
  }

  it.each([
    ['shows the support fields one per line', 'Device; text; required\nArea; select; optional; Chat, Profile'],
    [
      'shows the words saved for a language',
      '<textarea id="words_vi" name="words_vi" rows="4" lang="vi">Thiết bị\nKhu vực; Trò chuyện, Hồ sơ</textarea>',
    ],
    ['shows an empty box for a language with none', '<textarea id="words_zh" name="words_zh" rows="4" lang="zh"></textarea>'],
    ['offers canned replies on the support type', '<option value="shytalk:support">Help</option>'],
    ['lists the canned replies', '<strong>Thanks</strong>: Thanks for writing.'],
    ['shows the saved type name', '<input id="supportName" name="name" value="Help" required />'],
    [
      'shows the bug report choices one list per line',
      '<textarea id="bug_lists" name="bug_lists" rows="2">where; Chat, Profile\ndevice; An iPhone</textarea>',
    ],
    [
      'shows the bug report words saved for a language',
      '<textarea id="bug_words_vi" name="bug_words_vi" rows="2" lang="vi">where; Trò chuyện, Hồ sơ</textarea>',
    ],
    [
      'shows an empty bug words box for a language with none',
      '<textarea id="bug_words_zh" name="bug_words_zh" rows="2" lang="zh"></textarea>',
    ],
  ])('%s', async (_what, shown) => {
    const page = await (await get('/admin/products/shytalk', ADMIN, filled())).text();
    expect(page).toContain(shown);
  });

  it('says nothing about a missing type when one is saved', async () => {
    const page = await (await get('/admin/products/shytalk', ADMIN, filled())).text();
    expect(page).not.toContain('No ticket type is saved yet');
  });

  it('marks a revoked key and offers no revoke button for it', async () => {
    const page = await (await get('/admin/products/shytalk', ADMIN, filled())).text();
    expect(page).toMatch(/Old feed\s+\(ffffffffffff…\) revoked/);
    expect(page).not.toContain('Revoke Old feed');
  });

  it('adds a canned reply on the support type', async () => {
    const answer = answerFrom(world());
    const { db, statements } = standInDb((sql, values) =>
      /FROM ticket_types/.test(sql) ? [{ id: 'shytalk:support' }] : answer(sql, values),
    );
    const env: StaffEnv = { DB: db, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, FIRST_ADMIN_EMAIL: ADMIN };
    const response = await post('/admin/products/shytalk/canned', ADMIN, env, { name: 'A', body: 'B', typeId: 'shytalk:support' });
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values.slice(1)).toEqual(['shytalk', 'shytalk:support', 'A', 'B']);
  });

  it('shows an admin with no product list and a rep with none granted', async () => {
    const w = world();
    w.staff = [
      { email: 'boss@example.com', role: 'admin' },
      { email: 'new@example.com', role: 'rep' },
    ];
    w.grants = [];
    const page = await (await get('/admin/staff', ADMIN, setup(w).env)).text();
    expect(page).toContain('<li>boss@example.com: admin</li>');
    expect(page).toContain('<li>new@example.com: rep, no products</li>');
  });
});

describe('storage and missed timers on /admin (shyden-labs/shydesk#22 AC3)', () => {
  it('lists each item still stored past its due date', async () => {
    const w = { ...world(), overdue: [{ kind: 'attachment', id: 'a1', product_id: 'shytalk', due_at: Date.UTC(2026, 9, 1, 8, 5) }] };
    const page = await (await get('/admin', ADMIN, setup(w).env)).text();
    expect(page).toContain('<h2>Storage and timers</h2>');
    expect(page).toContain('<li>Attachment a1 (shytalk) was due for deletion at 2026-10-01 08:05 UTC and is still stored.</li>');
  });

  // shyden-labs/shydesk#492 AC3: an upload overdue from before the sweeper existed has no alarm, so
  // the panel that lists it arms the sweeper for now, and the next alarm clears it.
  const sweeperSpy = () => {
    const armed: { name: string; at: number }[] = [];
    const ns = {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        arm: (at: number) => {
          armed.push({ name, at });
          return Promise.resolve();
        },
      }),
    };
    return { armed, ns };
  };

  for (const kind of ['upload', 'unattached']) {
    it(`arms the upload sweeper for now when it lists an overdue ${kind} (shyden-labs/shydesk#492 AC3)`, async () => {
      const w = { ...world(), overdue: [{ kind, id: 'u1', product_id: 'shytalk', due_at: Date.UTC(2026, 11, 1, 1, 33) }] };
      const sweeper = sweeperSpy();
      const before = Date.now();
      await get('/admin', ADMIN, { ...setup(w).env, UPLOAD_SWEEPER: sweeper.ns } as StaffEnv);
      expect(sweeper.armed).toHaveLength(1);
      expect(sweeper.armed[0]?.name).toBe('uploads');
      expect(sweeper.armed[0]?.at).toBeGreaterThanOrEqual(before);
      expect(sweeper.armed[0]?.at).toBeLessThanOrEqual(Date.now());
    });
  }

  it('leaves the upload sweeper alone when no upload is overdue', async () => {
    const w = { ...world(), overdue: [{ kind: 'attachment', id: 'a1', product_id: 'shytalk', due_at: Date.UTC(2026, 9, 1, 8, 5) }] };
    const sweeper = sweeperSpy();
    await get('/admin', ADMIN, { ...setup(w).env, UPLOAD_SWEEPER: sweeper.ns } as StaffEnv);
    expect(sweeper.armed).toEqual([]);
  });

  it('says so when nothing is past its due date', async () => {
    const page = await (await get('/admin', ADMIN, setup().env)).text();
    expect(page).toContain('<p>Nothing is past its due date.</p>');
  });

  it('shows the storage warning at 80 %', async () => {
    const page = await (await get('/admin', ADMIN, setup({ ...world(), stored: 8_000_000_000 }).env)).text();
    expect(page).toContain('<p role="alert">Attachment storage at 80 % of the free 10 GB.</p>');
  });

  it('hides the storage warning at 79.9 %', async () => {
    const page = await (await get('/admin', ADMIN, setup({ ...world(), stored: 7_990_000_000 }).env)).text();
    expect(page).not.toContain('Attachment storage at');
  });

  it('names each product with no ticket type, whose support form cannot draw (shyden-labs/shydesk#237 AC4)', async () => {
    const page = await (await get('/admin', ADMIN, setup().env)).text();
    expect(page).toContain('<p role="alert">Product shytalk has no ticket type, so its support form cannot draw.</p>');
    expect(page).toContain('<p role="alert">Product yawelo-idle has no ticket type, so its support form cannot draw.</p>');
  });

  it('names only the products still missing a ticket type', async () => {
    const page = await (await get('/admin', ADMIN, setup({ ...world(), typed: ['shytalk'] }).env)).text();
    expect(page).not.toContain('Product shytalk has no ticket type');
    expect(page).toContain('Product yawelo-idle has no ticket type, so its support form cannot draw.');
  });

  it('names no product once every product has a ticket type', async () => {
    const page = await (await get('/admin', ADMIN, setup({ ...world(), typed: ['shytalk', 'yawelo-idle'] }).env)).text();
    expect(page).not.toContain('has no ticket type');
  });

  it('shows the same panel when an added product is refused', async () => {
    const w = { ...world(), stored: 9_000_000_000 };
    const response = await post('/admin/products', ADMIN, setup(w).env, { ...PRODUCT_FORM, name: '' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Attachment storage at 90 % of the free 10 GB.');
  });
});

describe('Release 2 settings (shyden-labs/shydesk#58)', () => {
  it('saves punishments from one line each: key; label; seconds, blank for no end', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/punishments', ADMIN, env, {
      punishments: 'ban-7d; Ban 7 days; 604800\n\nremove-room; Remove room;',
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/admin/products/shytalk');
    expect(writes(statements)[0]?.values).toEqual([
      JSON.stringify([
        { key: 'ban-7d', label: 'Ban 7 days', duration_seconds: 604800 },
        { key: 'remove-room', label: 'Remove room', duration_seconds: null },
      ]),
      'shytalk',
    ]);
  });

  it('shows every punishment error, keeps what was typed and writes nothing', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/punishments', ADMIN, env, { punishments: 'Ban 7 days; Ban; 59\nnot a line' });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Line 2: write key; label; seconds, or leave seconds blank for no end.');
    expect(page).toContain('Ban 7 days; Ban; 59');
    expect(writes(statements)).toEqual([]);
  });

  it('refuses a duration that is not a whole number of seconds', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/punishments', ADMIN, env, { punishments: 'ban; Ban; a week' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(
      'Punishment &quot;ban&quot; must last 60 to 31536000 seconds (one year), or be left blank for no end.',
    );
    expect(writes(statements)).toEqual([]);
  });

  it('saves report reasons, one per line, as the report type', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/report-reasons', ADMIN, env, { reasons: 'Cheating\nHarassment\n' });
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values.slice(0, 6)).toEqual([
      'shytalk:report',
      'shytalk',
      'report',
      'Report',
      '[]',
      '["Cheating","Harassment"]',
    ]);
  });

  it('refuses an empty reason list and writes nothing', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/report-reasons', ADMIN, env, { reasons: '\n  \n' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('At least one report reason is required.');
    expect(writes(statements)).toEqual([]);
  });

  it('saves the callback and appeal page addresses', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/callback', ADMIN, env, {
      callbackUrl: ' https://api.shytalk.example/punish ',
      appealPageUrl: 'https://shytalk.example/appeal',
    });
    expect(response.status).toBe(303);
    expect(writes(statements)[0]?.values).toEqual(['https://api.shytalk.example/punish', 'https://shytalk.example/appeal', 'shytalk']);
  });

  it('refuses an http callback, keeps what was typed and writes nothing', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/callback', ADMIN, env, {
      callbackUrl: 'http://shytalk.example/x',
      appealPageUrl: 'https://shytalk.example/appeal',
    });
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain('Callback URL must be an https address with no user name, password or #fragment.');
    expect(page).toContain('value="http://shytalk.example/x"');
    expect(writes(statements)).toEqual([]);
  });

  it('shows a new signing secret once, on that response only', async () => {
    const { env, statements } = setup();
    const response = await post('/admin/products/shytalk/signing-secret', ADMIN, env, {});
    expect(response.status).toBe(200);
    const page = await response.text();
    const secret = /<output id="newSecret">([A-Za-z0-9_-]{43})<\/output>/.exec(page)?.[1];
    expect(secret).toBeDefined();
    expect(writes(statements)[0]?.values).toEqual([secret, 'shytalk']);
    expect(page).toContain('New signing secret, shown once.');
    const later = await (await get('/admin/products/shytalk', ADMIN, env)).text();
    expect(later).not.toContain(secret);
  });

  it("shows a product's saved Release 2 settings, and only whether a secret exists", async () => {
    const w = world();
    w.products = [
      {
        ...productRow('shytalk'),
        punishments_json: JSON.stringify([
          { key: 'ban-7d', label: 'Ban 7 days', duration_seconds: 604800 },
          { key: 'remove-room', label: 'Remove room', duration_seconds: null },
        ]),
        callback_url: 'https://api.shytalk.example/punish',
        appeal_page_url: 'https://shytalk.example/appeal',
        has_secret: 1,
      },
    ];
    const page = await (await get('/admin/products/shytalk', ADMIN, setup(w).env)).text();
    expect.soft(page).toContain('ban-7d; Ban 7 days; 604800\nremove-room; Remove room; </textarea>');
    expect.soft(page).toContain('value="https://api.shytalk.example/punish"');
    expect.soft(page).toContain('value="https://shytalk.example/appeal"');
    expect.soft(page).toContain('A signing secret is set.');
    expect.soft(page).toContain('Rotate signing secret');
  });

  it('offers to create a signing secret when none is set', async () => {
    const page = await (await get('/admin/products/shytalk', ADMIN, setup().env)).text();
    expect.soft(page).toContain('No signing secret yet.');
    expect.soft(page).toContain('Create signing secret');
  });

  it.each(['punishments', 'report-reasons', 'callback', 'signing-secret'])(
    'answers 404 for /admin/products/ghost/%s and writes nothing',
    async (route) => {
      const { env, statements } = setup();
      const response = await post(`/admin/products/ghost/${route}`, ADMIN, env, {});
      expect(response.status).toBe(404);
      expect(writes(statements)).toEqual([]);
    },
  );
});
