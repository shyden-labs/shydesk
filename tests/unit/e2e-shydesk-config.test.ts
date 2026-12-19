import { afterEach, describe, expect, it, vi } from 'vitest';
import deployed from '../../cloudflare.config.ts';
import local from '../e2e/harness/shydesk/cloudflare.config.ts';

/**
 * The Worker the e2e suite runs (shyden-labs/shydesk#386): live's own configuration with the test entry point and
 * the run's own values, so a binding added to live is in the suite with nothing to remember.
 */
const context = (mode: string) => ({ mode }) as Parameters<typeof deployed>[0];
const live = deployed(context('prod')).worker;
const worker = () => local(context('prod')).worker;

describe("the e2e suite's local Worker", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs the test entry point under its own name, on no domain and no workers.dev address', () => {
    expect(worker()).toMatchObject({ name: 'shydesk-e2e', entrypoint: '../worker.ts', workersDev: false, domains: [] });
  });

  it("keeps live's runtime date, static file rule and Durable Object classes", () => {
    const { compatibilityDate, assets, exports } = live;
    expect(worker()).toMatchObject({ compatibilityDate, assets, exports });
  });

  it("has every binding live has, with the timer bound to itself and the run's database", () => {
    vi.stubEnv('SHYDESK_E2E_DATABASE', 'run-database');
    expect(Object.keys(worker().env)).toEqual(expect.arrayContaining(Object.keys(live.env)));
    expect(worker().env).toMatchObject({
      TICKET_TIMER: { type: 'durable-object', worker: 'shydesk-e2e', exportName: 'TicketTimer' },
      DB: { type: 'd1', id: 'run-database' },
    });
  });

  it.each([
    'TURNSTILE_SITE_KEY',
    'TURNSTILE_SECRET',
    'TICKET_TOKEN_KEY',
    'ACCESS_TEAM_DOMAIN',
    'ACCESS_AUD',
    'FIRST_ADMIN_EMAIL',
    'E2E_ACCESS_JWKS',
  ])('takes %s from the run', (name) => {
    vi.stubEnv(name, 'given by the run');
    expect(worker().env).toMatchObject({ [name]: { type: 'text', value: 'given by the run' } });
  });
});
