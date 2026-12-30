import { describe, it, expect } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { app, workerDeliver } from '../../src/index.ts';
import { connections } from './cloudflare-sockets-stand-in.ts';
import type { StaffEnv } from '../../src/auth/staff.ts';
import { standInDb } from './d1-stand-in.ts';

// The Worker serves the admin screen (shyden-labs/shydesk#17). Until Access is
// configured on a deploy (shyden-labs/shydesk#13), /admin refuses everyone
// with 401 and never reads the database.
const unconfigured: StaffEnv = { DB: {} as unknown as D1Database, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', FIRST_ADMIN_EMAIL: '' };

describe('/admin on the Worker', () => {
  it('is served, and refuses a request with no Access token with 401', async () => {
    expect((await app.request('/admin', {}, unconfigured)).status).toBe(401);
  });

  it('refuses a forged Access token with 401 while Access is not configured', async () => {
    const response = await app.request('/admin/staff', { headers: { 'Cf-Access-Jwt-Assertion': 'a.b.c' } }, unconfigured);
    expect(response.status).toBe(401);
  });
});

// The product API (shyden-labs/shydesk#26) is mounted on the Worker: a call
// with no key is refused with 401 before any database read.
describe('/api/v1 on the Worker', () => {
  it('is served, and refuses a feed request with no API key with 401', async () => {
    const response = await app.request('/api/v1/products/shytalk/feed', {}, unconfigured);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'A valid API key is required.' });
  });
});

// The API docs (shyden-labs/shydesk#26) are mounted on the Worker behind the
// staff check: with Access not configured, everyone gets 401.
describe('/api/docs on the Worker', () => {
  it('is served, and refuses a request with no Access token with 401', async () => {
    expect((await app.request('/api/docs/', {}, unconfigured)).status).toBe(401);
  });
});

// The customer API and the shared piece (shyden-labs/shydesk#19) are mounted
// on the Worker: a product's own origin gets its form settings, and the
// piece is served from the static assets.
describe('/support-api and /embed.js on the Worker', () => {
  const { db } = standInDb((sql) =>
    sql.includes('FROM products')
      ? [
          {
            id: 'shytalk',
            name: 'ShyTalk',
            sender_address: 'n@shytalk.app',
            ticket_page_url: 'https://shytalk.app/t',
            allowed_origins_json: '["https://shytalk.app"]',
            test_origins_json: '[]',
            monthly_email_share: 1,
            attachments_keep_days: 30,
            text_keep_days: 365,
            privacy_url_en: 'https://example.com/privacy',
            privacy_url_id: 'https://example.com/id/privacy',
            created_at: 1,
          },
        ]
      : [],
  );
  const env = { ...unconfigured, DB: db, ASSETS: { fetch: () => Promise.resolve(new Response('/* piece */')) } };

  it("answers a product's own origin with the form settings and that origin in CORS", async () => {
    const response = await app.request('/support-api/config?product=shytalk', { headers: { Origin: 'https://shytalk.app' } }, env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://shytalk.app');
  });

  // shyden-labs/shydesk#508: private answers are never kept by a browser or proxy cache (OWASP REST Security).
  it('answers the form settings with Cache-Control: no-store', async () => {
    const response = await app.request('/support-api/config?product=shytalk', { headers: { Origin: 'https://shytalk.app' } }, env);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers a ticket request with a wrong token with Cache-Control: no-store', async () => {
    const response = await app.request(
      '/support-api/ticket?product=shytalk',
      { headers: { Origin: 'https://shytalk.app', Authorization: 'Ticket wrong' } },
      env,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers a file request with Cache-Control: no-store', async () => {
    const response = await app.request('/support-api/files/f1?product=shytalk', { headers: { Origin: 'https://shytalk.app' } }, env);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves the piece', async () => {
    const response = await app.request('/embed.js', {}, env);
    expect(await response.text()).toBe('/* piece */');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300');
  });
});

// shyden-labs/shydesk#68: the Worker sends mail over a socket from cloudflare:sockets
// (stood in for the unit suite by tests/unit/cloudflare-sockets-stand-in.ts).
describe('the Worker mail delivery', () => {
  it('connects to the mail host on 587 with STARTTLS through cloudflare:sockets', async () => {
    connections.length = 0;
    await expect(
      workerDeliver({ user: 'u', pass: 'p' }, { from: 'a@b.co', to: 'c@d.co', subject: 's', text: 't' }, 'mail.example'),
    ).rejects.toThrow('no sockets in the unit suite');
    expect(connections).toEqual([
      { address: { hostname: 'mail.example', port: 587 }, options: { secureTransport: 'starttls', allowHalfOpen: false } },
    ]);
  });
});

// shyden-labs/shydesk#508: staff and partner answers carry personal data, so no cache keeps them.
describe('private answers on the Worker', () => {
  it('answers /admin with Cache-Control: no-store', async () => {
    expect((await app.request('/admin', {}, unconfigured)).headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers /admin/staff with Cache-Control: no-store', async () => {
    expect((await app.request('/admin/staff', {}, unconfigured)).headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers /desk with Cache-Control: no-store', async () => {
    expect((await app.request('/desk', {}, unconfigured)).headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers /desk/tickets/:id with Cache-Control: no-store', async () => {
    expect((await app.request('/desk/tickets/t1', {}, unconfigured)).headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers the product API with Cache-Control: no-store', async () => {
    const response = await app.request('/api/v1/products/shytalk/feed', {}, unconfigured);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
