import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The demo support page (shyden-labs/shydesk#19) is its own static Worker on
// the Non-Prod account, and the dev deploy upserts its product into
// Non-Prod's D1, allowed only on the demo page's own origin.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const NON_PROD_SUBDOMAIN = 'shydesk-non-prod';

describe('the demo host', () => {
  // JSONC with comments: YAML reads it once the comment lines are dropped.
  const config = parse(read('demo-host/wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;
  const origin = `https://${String(config.name)}.${NON_PROD_SUBDOMAIN}.workers.dev`;
  const seed = read('demo-host/seed.sql');

  it('is a static page on workers.dev with no Worker code', () => {
    expect(config).toEqual({
      $schema: '../node_modules/wrangler/config-schema.json',
      name: 'shydesk-demo',
      compatibility_date: expect.any(String) as unknown,
      workers_dev: true,
      assets: { directory: './public' },
    });
  });

  it("allows the demo product only on the demo page's own origin, and gives it a support type", () => {
    expect(seed).toContain(`'["${origin}"]'`);
    expect(seed).toContain(`'${origin}/support/ticket'`);
    expect(seed).toMatch(/INSERT INTO ticket_types[\s\S]*'demo:support', 'demo', 'support'/);
  });

  it('can run on every deploy, updating what is there', () => {
    // Without them its form does not show (shyden-labs/shydesk#78); updated too, as dev's row is already there.
    expect(seed).toContain("'https://shyden.co.uk/privacy/', 'https://shyden.co.uk/id/privacy/'");
    expect(seed).toMatch(/privacy_url_en = excluded\.privacy_url_en,\s+privacy_url_id = excluded\.privacy_url_id/);
    expect(seed.match(/ON CONFLICT \(id\) DO UPDATE/g)).toHaveLength(2);
  });

  it('has an appeal page loading the piece in its appeal view (shyden-labs/shydesk#61)', () => {
    const page = read('demo-host/public/support/appeal/index.html');
    expect(page).toContain(`<script src="https://shydesk.${NON_PROD_SUBDOMAIN}.workers.dev/embed.js" defer></script>`);
    expect(page).toContain('<shydesk-support product="demo" view="appeal" lang="en"></shydesk-support>');
  });

  it('loads the piece from the Non-Prod ShyDesk for the demo product', () => {
    const page = read('demo-host/public/index.html');
    expect(page).toContain(`<script src="https://shydesk.${NON_PROD_SUBDOMAIN}.workers.dev/embed.js" defer></script>`);
    expect(page).toContain('<shydesk-support product="demo" view="contact" lang="en"></shydesk-support>');
  });
  // The demo's monthly email share is 0, so it never sends mail: each page says so, rather than a customer reading
  // "The email could not be sent" as a fault (shyden-labs/shydesk#475).
  const NEVER_SENDS = '<p>This demo never sends email: keep the link it shows to follow a request.</p>';
  it('gives the demo product a monthly email share of 0', () => {
    expect(read('demo-host/seed.sql')).toMatch(/'\["https:\/\/shydesk-demo[^']*"\]', 0, /);
  });
  it('says on the contact page that the demo never sends email', () => {
    expect(read('demo-host/public/index.html')).toContain(NEVER_SENDS);
  });
  it('says on the dark contact page that the demo never sends email', () => {
    expect(read('demo-host/public/dark/index.html')).toContain(NEVER_SENDS);
  });
  it('says on the ticket page that the demo never sends email', () => {
    expect(read('demo-host/public/support/ticket/index.html')).toContain(NEVER_SENDS);
  });
  it('says on the appeal page that the demo never sends email', () => {
    expect(read('demo-host/public/support/appeal/index.html')).toContain(NEVER_SENDS);
  });
});
