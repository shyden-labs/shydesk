import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { requireProductOrigin, type CustomerEnv } from '../../src/customer/origin.ts';
import { standInDb } from './d1-stand-in.ts';

// The customer API answers only a known product called from one of its own
// allowed origins (shyden-labs/shydesk#19). CORS names that exact origin,
// never `*`; anything else is a 404 with no CORS header, so a page elsewhere
// learns nothing, not even whether the product exists.
const SHYTALK = {
  id: 'shytalk',
  name: 'ShyTalk',
  sender_address: 'no-reply@shytalk.app',
  ticket_page_url: 'https://shytalk.app/support/ticket',
  allowed_origins_json: JSON.stringify(['https://shytalk.app', 'https://www.shytalk.app']),
  test_origins_json: JSON.stringify(['https://test.shytalk.app']),
  monthly_email_share: 100,
  attachments_keep_days: 30,
  text_keep_days: 365,
  created_at: 1,
};

function appWith(secrets: { FORWARDER_SECRET?: string } = {}) {
  const { db } = standInDb((sql, values) => (sql.includes('FROM products') && values[0] === 'shytalk' ? [SHYTALK] : []));
  const app = new Hono<CustomerEnv>();
  app.use('/support-api/*', requireProductOrigin());
  app.get('/support-api/whoami', (c) => c.json({ product: c.var.product.id, ip: c.var.clientIp }));
  app.post('/support-api/whoami', (c) => c.json({ product: c.var.product.id }));
  app.get('/support-api/test-origin', (c) => c.json({ testOrigin: c.var.testOrigin }));
  const call = (path: string, init: RequestInit = {}) => app.request(path, init, { DB: db, ...secrets });
  return { call };
}

const from = (origin: string, extra: Record<string, string> = {}) => ({ headers: { Origin: origin, ...extra } });

describe('requireProductOrigin', () => {
  it('lets an allowed origin through, naming the product and the client IP, with that exact origin in CORS', async () => {
    const { call } = appWith();
    const response = await call(
      '/support-api/whoami?product=shytalk',
      from('https://www.shytalk.app', { 'CF-Connecting-IP': '203.0.113.9' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ product: 'shytalk', ip: '203.0.113.9' });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://www.shytalk.app');
    expect(response.headers.get('Vary')).toBe('Origin');
  });

  it('answers a preflight from an allowed origin with that origin, the methods and the content-type header', async () => {
    const { call } = appWith();
    const response = await call('/support-api/whoami?product=shytalk', {
      method: 'OPTIONS',
      ...from('https://shytalk.app', { 'Access-Control-Request-Method': 'POST' }),
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://shytalk.app');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, PUT');
    expect(response.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Authorization');
    expect(response.headers.get('Vary')).toBe('Origin');
  });

  // shyden-labs/shydesk#61: the appeal token travels in its own header, allowed on the appeals path alone.
  it('adds the ShyDesk-Appeal header to a preflight for the appeals path, and only there', async () => {
    const { call } = appWith();
    const preflight = (path: string, origin: string) =>
      call(path, { method: 'OPTIONS', ...from(origin, { 'Access-Control-Request-Method': 'POST' }) });
    const appeals = await preflight('/support-api/appeals?product=shytalk', 'https://shytalk.app');
    expect(appeals.status).toBe(204);
    expect(appeals.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Authorization, ShyDesk-Appeal');
    const elsewhere = await preflight('/support-api/appeals/more?product=shytalk', 'https://shytalk.app');
    expect(elsewhere.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Authorization');
    const stranger = await preflight('/support-api/appeals?product=shytalk', 'https://evil.example');
    expect(stranger.status).toBe(404);
    expect(stranger.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(stranger.headers.get('Access-Control-Allow-Headers')).toBeNull();
  });

  it.each([
    ['an unknown product', '/support-api/whoami?product=nope', from('https://shytalk.app')],
    ['an origin not on the list', '/support-api/whoami?product=shytalk', from('https://evil.example')],
    ['a near-miss origin with a port', '/support-api/whoami?product=shytalk', from('https://shytalk.app:8443')],
    ['no product named', '/support-api/whoami', from('https://shytalk.app')],
    ['no Origin header', '/support-api/whoami?product=shytalk', {}],
  ])('answers %s with 404 and no CORS header', async (_case, path, init) => {
    const { call } = appWith();
    const response = await call(path, init);
    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('refuses a preflight from an origin not on the list with 404 and no CORS header', async () => {
    const { call } = appWith();
    const response = await call('/support-api/whoami?product=shytalk', { method: 'OPTIONS', ...from('https://evil.example') });
    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('names an empty client IP when Cloudflare sent none', async () => {
    const { call } = appWith();
    const response = await call('/support-api/whoami?product=shytalk', from('https://shytalk.app'));
    expect(await response.json()).toEqual({ product: 'shytalk', ip: '' });
  });

  // shyden-labs/shydesk#263 AC1: a TEST site is let through like a live one, and named as TEST.
  it('lets a TEST origin through with that exact origin in CORS, naming it as the TEST origin', async () => {
    const { call } = appWith();
    const response = await call('/support-api/test-origin?product=shytalk', from('https://test.shytalk.app'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ testOrigin: 'https://test.shytalk.app' });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://test.shytalk.app');
  });

  it('answers a preflight from a TEST origin with that origin', async () => {
    const { call } = appWith();
    const response = await call('/support-api/test-origin?product=shytalk', {
      method: 'OPTIONS',
      ...from('https://test.shytalk.app', { 'Access-Control-Request-Method': 'POST' }),
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://test.shytalk.app');
  });

  it('names no TEST origin for a call from a live allowed origin', async () => {
    const { call } = appWith();
    const response = await call('/support-api/test-origin?product=shytalk', from('https://shytalk.app'));
    expect(await response.json()).toEqual({ testOrigin: null });
  });
  it('names the customer IP the forwarder sends when its secret matches (shyden-labs/shydesk#273)', async () => {
    const { call } = appWith({ FORWARDER_SECRET: 'the-forwarder-secret' });
    const response = await call(
      '/support-api/whoami?product=shytalk',
      from('https://shytalk.app', {
        'CF-Connecting-IP': '2a06:98c0:3600::103',
        'ShyDesk-Client-IP': '203.0.113.44',
        'ShyDesk-Forwarder-Secret': 'the-forwarder-secret',
      }),
    );
    expect(await response.json()).toEqual({ product: 'shytalk', ip: '203.0.113.44' });
  });

  it('ignores a forwarded IP whose secret does not match, naming CF-Connecting-IP', async () => {
    const { call } = appWith({ FORWARDER_SECRET: 'the-forwarder-secret' });
    const response = await call(
      '/support-api/whoami?product=shytalk',
      from('https://shytalk.app', {
        'CF-Connecting-IP': '203.0.113.9',
        'ShyDesk-Client-IP': '198.51.100.1',
        'ShyDesk-Forwarder-Secret': 'guessed',
      }),
    );
    expect(await response.json()).toEqual({ product: 'shytalk', ip: '203.0.113.9' });
  });
});

// A refused call says why in the server's log, so a red e2e run can name which
// test's call was refused and for what (shyden-labs/shydesk#473). Product ids
// and origins are not personal data; both are written JSON-quoted, so nothing
// from the request can forge a log line.
describe('requireProductOrigin logs every refusal', () => {
  afterEach(() => vi.restoreAllMocks());

  const refusal = async (path: string, init: RequestInit): Promise<unknown> => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await appWith().call(path, init);
    expect(response.status).toBe(404);
    expect(warn).toHaveBeenCalledTimes(1);
    return warn.mock.calls[0]?.[0] as unknown;
  };

  it('names an unknown product with its origin', async () => {
    expect(await refusal('/support-api/whoami?product=nobody-has-this', from('https://shytalk.app'))).toBe(
      'support-api refused GET "/support-api/whoami": unknown product, product="nobody-has-this" origin="https://shytalk.app"',
    );
  });

  it("names an origin missing from the product's lists", async () => {
    expect(await refusal('/support-api/whoami?product=shytalk', from('https://evil.example'))).toBe(
      'support-api refused GET "/support-api/whoami": origin not listed, product="shytalk" origin="https://evil.example"',
    );
  });

  it('names a call with no Origin header', async () => {
    expect(await refusal('/support-api/whoami?product=shytalk', {})).toBe(
      'support-api refused GET "/support-api/whoami": no Origin header, product="shytalk" origin=""',
    );
  });

  it('names a call with no product', async () => {
    expect(await refusal('/support-api/whoami', { method: 'POST', ...from('https://shytalk.app') })).toBe(
      'support-api refused POST "/support-api/whoami": no product named, product="" origin="https://shytalk.app"',
    );
  });

  it('quotes a value carrying a line break, so it cannot start a new log line', async () => {
    const line = await refusal('/support-api/whoami?product=a%0Ab', from('https://shytalk.app'));
    expect(line).toContain('product="a\\nb"');
    expect(line).not.toContain('\n');
  });

  it('quotes a path carrying a line break, so it cannot start a new log line', async () => {
    const line = await refusal('/support-api/whoami%0Aforged?product=shytalk', {});
    expect(line).toContain('"/support-api/whoami\\nforged"');
    expect(line).not.toContain('\n');
  });

  it('logs nothing for an admitted call', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await appWith().call('/support-api/whoami?product=shytalk', from('https://shytalk.app'));
    expect(response.status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
  });
});
