import { bindings, defineConfig } from 'cf/config';
import live from '../../../../cloudflare.config.ts';

/**
 * The Worker the e2e suite runs on this machine (shyden-labs/shydesk#386): live's configuration with the
 * suite's entry point (../worker.ts) and the run's own values, which suite-start.ts puts in the environment.
 * It is never deployed, and its own name keeps it off ShyDesk's Worker if it ever were.
 */
const NAME = 'shydesk-e2e';

const fromRun = (name: string) => bindings.text(process.env[name] ?? '');

export default defineConfig((context) => {
  const { worker } = live({ ...context, mode: 'prod' });
  return {
    worker: {
      ...worker,
      name: NAME,
      entrypoint: '../worker.ts',
      domains: [],
      workersDev: false,
      env: {
        ...worker.env,
        TICKET_TIMER: bindings.durableObject({ worker: NAME, exportName: 'TicketTimer' }),
        DB: bindings.d1({ name: 'shydesk', id: process.env.SHYDESK_E2E_DATABASE ?? '' }),
        TURNSTILE_SITE_KEY: fromRun('TURNSTILE_SITE_KEY'),
        TURNSTILE_SECRET: fromRun('TURNSTILE_SECRET'),
        TICKET_TOKEN_KEY: fromRun('TICKET_TOKEN_KEY'),
        ACCESS_TEAM_DOMAIN: fromRun('ACCESS_TEAM_DOMAIN'),
        ACCESS_AUD: fromRun('ACCESS_AUD'),
        FIRST_ADMIN_EMAIL: fromRun('FIRST_ADMIN_EMAIL'),
        E2E_ACCESS_JWKS: fromRun('E2E_ACCESS_JWKS'),
      },
    },
  };
});
