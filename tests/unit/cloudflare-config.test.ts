import { describe, expect, it } from 'vitest';
import config from '../../cloudflare.config.ts';
import { DATABASES } from '../../scripts/release.ts';

/**
 * What cf deploys (shyden-labs/shydesk#386): the Worker as each mode describes it, `prod` for the live
 * account and `dev` for Non-Prod. The account comes from CLOUDFLARE_ACCOUNT_ID, never from the config.
 */
interface Worker {
  assets?: unknown;
  domains?: string[];
  env: Record<string, unknown>;
  exports?: unknown;
}
const workerIn = (mode: string): Worker => config({ mode } as Parameters<typeof config>[0]).worker;
const MODES = ['prod', 'dev'];

describe('cloudflare.config.ts', () => {
  it.each([undefined, '', 'production', 'staging'])('refuses the mode %j by name, so no command reaches live by leaving it out', (mode) => {
    expect(() => workerIn(mode as string)).toThrow(/--mode prod or --mode dev/);
  });

  it.each(MODES)('%s runs src/index.ts as the Worker shydesk, with Workers Logs on', (mode) => {
    expect(workerIn(mode)).toMatchObject({
      name: 'shydesk',
      entrypoint: 'src/index.ts',
      compatibilityDate: '2026-10-20',
      workersDev: true,
      observability: { enabled: true },
    });
  });

  // The release commands take a database by its id alone (shyden-labs/shydesk#365).
  it("a release to live uses live's own database", () => {
    expect(workerIn('prod').env).toMatchObject({ DB: { id: DATABASES.prod } });
    expect(DATABASES.prod).toMatch(/^[0-9a-f-]{36}$/);
  });

  // The API docs (shyden-labs/shydesk#26) are served only through the Worker's staff check in src/api/docs.ts.
  it.each(MODES)('%s sends every request to the Worker before any static file', (mode) => {
    expect(workerIn(mode).assets).toEqual({ runWorkerFirst: true });
    expect(workerIn(mode).env).toMatchObject({ ASSETS: { type: 'assets' } });
  });

  // shyden-labs/shydesk#22: SQLite storage, the kind the Free plan allows, and the kind the class already has.
  it.each(MODES)('%s binds TICKET_TIMER to this Worker and keeps the class on SQLite storage', (mode) => {
    expect(workerIn(mode).env).toMatchObject({ TICKET_TIMER: { type: 'durable-object', worker: 'shydesk', exportName: 'TicketTimer' } });
    expect(workerIn(mode).exports).toEqual({ TicketTimer: { type: 'durable-object', storage: 'sqlite' } });
  });

  it.each([
    ['prod', 'ac3be099-947d-4afc-9859-46fd3e4f52a8'],
    ['dev', '482eef16-a848-488a-a1fa-e859031aabd1'],
  ])("%s uses its own account's database and the file bucket", (mode, id) => {
    expect(workerIn(mode).env).toMatchObject({
      DB: { type: 'd1', name: 'shydesk', id },
      FILES: { type: 'r2', name: 'shydesk-attachments' },
    });
  });

  // Every secret is declared, so a deploy knows of it, and none carries a value.
  it.each(MODES)('%s declares each secret the Worker reads, with no value', (mode) => {
    for (const name of ['TURNSTILE_SECRET', 'SMTP_LOGINS', 'TICKET_TOKEN_KEY', 'FIRST_ADMIN_EMAIL']) {
      expect(workerIn(mode).env[name], name).toEqual({ type: 'secret' });
    }
  });

  // FORWARDER_SECRET (shyden-labs/shydesk#273) is not set on dev, and a declared secret must exist before a deploy.
  it('dev does not declare FORWARDER_SECRET', () => {
    expect(workerIn('dev').env).not.toHaveProperty('FORWARDER_SECRET');
  });

  // Public values: the Turnstile site key and the Access team and audience appear in every page and sign-in address.
  // Dev runs Cloudflare's always-pass Turnstile key (Shyden 2026-11-21, shyden-labs/shydesk#251).
  it.each([
    [
      'prod',
      '0x4AAAAAAFzxpu4P-1-Vh2oT',
      'mute-hall-8342.cloudflareaccess.com',
      '7348351af5ffa113214ae16277b0d288153984854337eb2cade7cf4d18bd1ea0',
    ],
    [
      'dev',
      '1x00000000000000000000AA',
      'dawn-lab-ed42.cloudflareaccess.com',
      'cecc27a55c169053120557c748cd105f9b4199f3a66d9ef313eaf5700db39973',
    ],
  ])("%s has its own account's Turnstile key and Access sign-in, and sends mail through Sparked Host", (mode, siteKey, team, audience) => {
    expect(workerIn(mode).env).toMatchObject({
      TURNSTILE_SITE_KEY: { type: 'text', value: siteKey },
      ACCESS_TEAM_DOMAIN: { type: 'text', value: team },
      ACCESS_AUD: { type: 'text', value: audience },
      SMTP_HOST: { type: 'text', value: 'web-par-01.sparkedhost.us' },
    });
  });

  // shyden-labs/shydesk#83 (writes from the docs), shyden-labs/shydesk#232 (bounces) and shyden-labs/shydesk#254
  // (shyden.co.uk's journey tickets clear themselves): dev alone.
  it('dev alone lets the docs try writes, takes bounces and clears the journey tickets', () => {
    const devOnly = {
      TRY_WRITES: 'true',
      BOUNCE_DOMAIN: 'shydeskdev.dpdns.org',
      TEST_TICKET_PRODUCT: 'shyden-co-uk',
      TEST_TICKET_EMAIL: 'support-test+*@shyden.co.uk',
    };
    for (const [name, value] of Object.entries(devOnly)) {
      expect(workerIn('dev').env[name], `dev ${name}`).toEqual({ type: 'text', value });
      expect(workerIn('prod').env, `prod ${name}`).not.toHaveProperty(name);
    }
  });

  // shyden-labs/shydesk#273 AC1: live answers on its own domain and on workers.dev; dev never claims live's domain.
  it('prod alone serves shydesk.dpdns.org', () => {
    expect(workerIn('prod').domains).toEqual(['shydesk.dpdns.org']);
    expect(workerIn('dev').domains ?? []).toEqual([]);
  });
});
