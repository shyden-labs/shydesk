import { describe, expect, it } from 'vitest';
import { hashKey } from '../../src/products.ts';
import { createHash } from 'node:crypto';
import {
  cspFailure,
  cspViolation,
  demoPage,
  pageStylePolicy,
  seedSql,
  shydeskOrigin,
  wranglerDevArgs,
  DEVICE_WORDS,
  NON_PROD_SHYDESK,
  SEEDED_PHOTO_TICKET_TOKEN,
  SEEDED_TICKET_TOKEN,
  seededFiles,
  measuredAppealToken,
  seededAppealToken,
} from '../../tests/e2e/harness/local-shydesk.ts';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import { TARGETS } from '../../tests/e2e/harness/targets.ts';

// The e2e suite runs this branch's ShyDesk locally (shyden-labs/shydesk#19):
// a demo product allowed on the suite's own origin, one allowed only
// elsewhere, and the demo page pointed at the local ShyDesk.
describe('shydeskOrigin', () => {
  it('is the suite origin host on port 8787', () => {
    expect(shydeskOrigin('http://localhost:8765')).toBe('http://localhost:8787');
    expect(shydeskOrigin('http://192.168.1.7:8765')).toBe('http://192.168.1.7:8787');
  });
});

describe('seedSql', () => {
  const sql = seedSql('http://localhost:8765');

  it('seeds a rep on both products and a canned reply with placeholders', () => {
    expect(sql).toContain("INSERT INTO staff (email, role, created_at) VALUES ('e2e-rep@example.com', 'rep', 0)");
    expect(sql).toContain(
      "('e2e-rep@example.com', 'demo'), ('e2e-rep@example.com', 'demo-elsewhere'), ('e2e-rep@example.com', 'demo-test')",
    );
    expect(sql).toContain('Hello {{customer_email}}, about {{ticket_subject}}.');
  });

  it('seeds a ticket found by its token, holding a removed attachment', async () => {
    expect(sql).toContain(`'${await hashKey(SEEDED_TICKET_TOKEN)}'`);
    expect(sql).toMatch(/INSERT INTO attachments[^;]*'deleted'/);
    expect(sql).not.toContain(SEEDED_TICKET_TOKEN);
  });

  // shyden-labs/shydesk#471: a stored photo, so a test can see its preview drawn.
  it('seeds a second ticket found by its own token, holding one stored photo whose files are put in the local bucket', async () => {
    expect(SEEDED_PHOTO_TICKET_TOKEN).not.toBe(SEEDED_TICKET_TOKEN);
    expect(sql).toContain(`'${await hashKey(SEEDED_PHOTO_TICKET_TOKEN)}'`);
    expect(sql).not.toContain(SEEDED_PHOTO_TICKET_TOKEN);
    const files = seededFiles();
    expect(files.map((one) => one.key)).toEqual(['demo/files/seeded-stored-photo', 'demo/thumbs/seeded-stored-photo']);
    expect(files.every((one) => one.path.endsWith('tests/fixtures/media/photo.jpg'))).toBe(true);
    expect(sql).toMatch(
      /INSERT INTO attachments[^;]*'seeded-stored-photo', 'demo', 'seeded-photo', 'seeded-photo-message', 'demo\/files\/seeded-stored-photo', 'demo\/thumbs\/seeded-stored-photo', 'image\/jpeg', \d+, 'stored'/,
    );
  });

  // shyden-labs/shydesk#61: each target appeals its own punishment, as every target runs against one seeded ShyDesk.
  it('seeds a report and one active, unappealed punishment per target, found by its appeal token alone', async () => {
    expect(sql).toMatch(/INSERT INTO ticket_types[^;]*'demo:report', 'demo', 'report'/);
    expect(sql).toMatch(/INSERT INTO tickets[^;]*'seeded-report', 'demo', 'demo:report'/);
    for (const target of TARGETS) {
      const token = seededAppealToken(target);
      expect(token).toBe(`e2e-appeal-${target}`);
      expect(sql).toMatch(
        new RegExp(`INSERT INTO punishments[^;]*'seeded-ban-${target}', 'demo', 'seeded-report'[^;]*'${await hashKey(token)}'`),
      );
      expect(sql).not.toContain(token);
    }
    expect(sql).not.toContain('INSERT INTO appeals');
    expect(sql).not.toMatch(/lifted_at/);
  });

  // shyden-labs/shydesk#176: the Playwright suite's browsers each appeal their own punishment too.
  it('seeds one unappealed punishment per Playwright desktop browser, found by its appeal token alone', async () => {
    for (const browser of desktopProjects().map((project) => project.name ?? '')) {
      const token = seededAppealToken(browser);
      expect(token).toBe(`e2e-appeal-${browser}`);
      expect(sql.match(new RegExp(`'seeded-ban-${browser}'`, 'g'))).toHaveLength(1);
      expect(sql).toMatch(
        new RegExp(`INSERT INTO punishments[^;]*'seeded-ban-${browser}', 'demo', 'seeded-report'[^;]*'${await hashKey(token)}'`),
      );
    }
  });

  // shyden-labs/shydesk#465: the reserved-height test opens an appeal form per browser that appeal.spec.ts never sends.
  it('seeds one more unappealed punishment per Playwright desktop browser, for measuring its appeal form', async () => {
    for (const browser of desktopProjects().map((project) => project.name ?? '')) {
      const token = measuredAppealToken(browser);
      expect(token).toBe(`e2e-measured-appeal-${browser}`);
      expect(sql.match(new RegExp(`'measured-ban-${browser}'`, 'g'))).toHaveLength(1);
      expect(sql).toMatch(
        new RegExp(`INSERT INTO punishments[^;]*'measured-ban-${browser}', 'demo', 'seeded-report'[^;]*'${await hashKey(token)}'`),
      );
      expect(sql).not.toContain(token);
    }
  });

  it('allows the demo product only on the suite origin, with its ticket page there', () => {
    expect(sql).toContain(`('demo', 'Demo', 'no-reply@example.com', 'http://localhost:8765/support/ticket', '["http://localhost:8765"]'`);
  });

  // shyden-labs/shydesk#78: the contact form only shows once both privacy policy links are set.
  it('gives each product its English and Indonesian privacy policy links', () => {
    expect(sql).toContain("100, 'http://localhost:8765/privacy-en.html', 'http://localhost:8765/privacy-id.html', 0);");
    expect(sql).toContain("100, 'https://elsewhere.example/privacy-en.html', 'https://elsewhere.example/privacy-id.html', 0);");
  });

  it('also allows the demo product on the other origins a target reads the suite from', () => {
    expect(seedSql('http://192.168.1.7:8765', ['http://localhost:8765', 'http://192.168.1.7:8765'])).toContain(
      `'http://192.168.1.7:8765/support/ticket', '["http://192.168.1.7:8765","http://localhost:8765"]'`,
    );
  });

  it('refuses another origin that would break out of the SQL', () => {
    expect(() => seedSql('http://localhost:8765', ["http://x'; --"])).toThrow('not a plain origin');
  });

  it('allows the second product only somewhere else', () => {
    expect(sql).toContain(
      `('demo-elsewhere', 'Elsewhere', 'no-reply@example.com', 'https://elsewhere.example/support/ticket', '["https://elsewhere.example"]'`,
    );
  });

  // shyden-labs/shydesk#263: a product whose TEST site is the suite, its live site elsewhere.
  it('seeds a TEST product whose TEST origins are the suite origins and whose live page is elsewhere', () => {
    expect(seedSql('http://192.168.1.7:8765', ['http://localhost:8765'])).toContain(
      `('demo-test', 'Demo Test', 'no-reply@example.com', 'https://live.demo-test.example/support/ticket?product=demo-test', '["https://live.demo-test.example"]', '["http://192.168.1.7:8765","http://localhost:8765"]'`,
    );
    expect(sql).toContain(`('demo-test:support', 'demo-test', 'support', 'Support', '[]', '[]', 1)`);
  });

  it('gives the demo product a support type with a required Device field, named in each language', () => {
    const fields = [{ label: 'Device', kind: 'text', required: true, words: DEVICE_WORDS }];
    expect(sql).toContain(`('demo:support', 'demo', 'support', 'Support', '${JSON.stringify(fields)}', '[]', 1)`);
    expect(Object.keys(DEVICE_WORDS)).toEqual(['id', 'th', 'vi', 'zh']);
  });

  it('refuses an origin that would break out of the SQL', () => {
    expect(() => seedSql("http://x'; DROP TABLE products; --")).toThrow('not a plain origin');
  });
});

describe('demoPage', () => {
  const html = `<script src="${NON_PROD_SHYDESK}/embed.js" defer></script>\n<shydesk-support product="demo" view="contact" lang="en"></shydesk-support>`;

  it('loads the piece from the local ShyDesk for the product asked for', () => {
    expect(demoPage(html, 'http://localhost:8787', 'demo-elsewhere')).toBe(
      `<script src="http://localhost:8787/embed.js" defer></script>\n<shydesk-support product="demo-elsewhere" view="contact" lang="en"></shydesk-support>`,
    );
  });

  it('sets the page and its piece to the language asked for, and refuses anything that is not one', () => {
    const page = demoPage('<html lang="en">' + html, 'http://localhost:8787', 'demo', 'zh-Hans');
    expect(page).toContain('<html lang="zh-Hans">');
    expect(page).not.toContain('lang="en"');
    expect(() => demoPage(html, 'http://localhost:8787', 'demo', '"><script>')).toThrow('not a language tag');
  });

  it('refuses a product id that is not plain', () => {
    expect(() => demoPage(html, 'http://localhost:8787', '"><script>')).toThrow('not a product id');
  });

  it('fails when the page no longer loads the Non-Prod piece', () => {
    expect(() => demoPage('<p>moved</p>', 'http://localhost:8787', 'demo')).toThrow('demo page no longer loads');
  });
});

describe('wranglerDevArgs', () => {
  it('runs locally on every address on 8787 with the Turnstile always-pass test keys and its own state folder', () => {
    expect(wranglerDevArgs('/runs/state', '{"keys":[]}')).toEqual([
      'wrangler',
      'dev',
      'tests/e2e/harness/worker.ts',
      '--local',
      '--ip',
      '0.0.0.0',
      '--port',
      '8787',
      '--persist-to',
      '/runs/state',
      '--var',
      'TURNSTILE_SITE_KEY:1x00000000000000000000AA',
      '--var',
      'TURNSTILE_SECRET:1x0000000000000000000000000000000AA',
      '--var',
      `TICKET_TOKEN_KEY:${btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))}`,
      '--var',
      'ACCESS_TEAM_DOMAIN:shydesk-e2e.example',
      '--var',
      'ACCESS_AUD:shydesk-e2e',
      '--var',
      'FIRST_ADMIN_EMAIL:e2e-admin@example.com',
      '--var',
      'E2E_ACCESS_JWKS:{"keys":[]}',
    ]);
  });
});

// shyden-labs/shydesk#266: the suite serves its pages under a CSP that admits the page's own <style>
// blocks by hash and nothing else inline, so the piece must style itself without 'unsafe-inline'.
describe('pageStylePolicy', () => {
  const hash = (css: string) => `'sha256-${createHash('sha256').update(css).digest('base64')}'`;

  it("admits each of the page's own style blocks by hash, and no other inline style", () => {
    const html = '<style>body { margin: 0 }</style><p>x</p><style>\n  p { color: red }\n</style>';
    expect(pageStylePolicy(html)).toBe(
      `style-src 'self' ${hash('body { margin: 0 }')} ${hash('\n  p { color: red }\n')}; report-uri /csp-report`,
    );
  });

  it("admits only 'self' on a page with no style block", () => {
    expect(pageStylePolicy('<p>x</p>')).toBe("style-src 'self'; report-uri /csp-report");
  });
});

// shyden-labs/shydesk#447: every violation the browser reports fails the journey, named, so a
// change the size checks cannot see (a banner, a preview, Turnstile) still cannot need 'unsafe-inline'.
describe('cspViolation', () => {
  it('reads the page, directive, blocked source and sample from a report-uri report', () => {
    const body = JSON.stringify({
      'csp-report': {
        'document-uri': 'http://localhost:8765/contact.html?product=demo',
        'violated-directive': "style-src 'self'",
        'effective-directive': 'style-src-attr',
        'blocked-uri': 'inline',
        'script-sample': 'color: red',
      },
    });
    expect(cspViolation(body)).toEqual({
      page: 'http://localhost:8765/contact.html?product=demo',
      directive: 'style-src-attr',
      blocked: 'inline',
      sample: 'color: red',
    });
  });

  it('falls back to the violated directive and leaves out an empty sample', () => {
    const body = JSON.stringify({
      'csp-report': {
        'document-uri': 'http://localhost:8765/dark.html',
        'violated-directive': 'style-src-elem',
        'blocked-uri': 'https://challenges.cloudflare.com/x.css',
        'script-sample': '',
      },
    });
    expect(cspViolation(body)).toEqual({
      page: 'http://localhost:8765/dark.html',
      directive: 'style-src-elem',
      blocked: 'https://challenges.cloudflare.com/x.css',
    });
  });

  it('keeps a report it cannot read, its start as the blocked source, so nothing is dropped', () => {
    expect(cspViolation(`not json ${'x'.repeat(300)}`)).toEqual({
      page: 'unreadable report',
      directive: 'unknown',
      blocked: `not json ${'x'.repeat(191)}`,
    });
  });

  it('keeps a report with none of the expected fields, naming them unknown', () => {
    expect(cspViolation('{"something":"else"}')).toEqual({
      page: 'unknown',
      directive: 'unknown',
      blocked: 'unknown',
    });
  });
});

describe('cspFailure', () => {
  it('passes when no violation was reported', () => {
    expect(cspFailure([])).toBeUndefined();
  });

  it('names every violation, its page, directive, source and sample', () => {
    expect(
      cspFailure([
        { page: 'http://h/contact.html', directive: 'style-src-attr', blocked: 'inline', sample: 'color: red' },
        { page: 'http://h/dark.html', directive: 'style-src-elem', blocked: 'https://c.example/x.css' },
      ]),
    ).toBe(
      'a page with the support piece broke its style policy 2 times (shyden-labs/shydesk#447):\n' +
        '- http://h/contact.html: style-src-attr blocked inline ("color: red")\n' +
        '- http://h/dark.html: style-src-elem blocked https://c.example/x.css',
    );
  });

  it('says "1 time" for a single violation', () => {
    expect(cspFailure([{ page: 'p', directive: 'd', blocked: 'b' }])).toBe(
      'a page with the support piece broke its style policy 1 time (shyden-labs/shydesk#447):\n- p: d blocked b',
    );
  });
});
