import { bindings, defineConfig, exports } from 'cf/config';

/**
 * ShyDesk's one Worker (shyden-labs/shydesk#14) as `cf` deploys it (shyden-labs/shydesk#386): `--mode prod`
 * is the live "ShyDesk" account, `--mode dev` is "ShyDesk Non-Prod". The account comes from
 * CLOUDFLARE_ACCOUNT_ID in each GitHub environment, never from this file. Any other mode is refused, so
 * no command reaches live because its mode was left out.
 */

/** Set on the Worker itself, never here: these lines only name them. */
const SECRETS = {
  TURNSTILE_SECRET: bindings.secret(),
  SMTP_LOGINS: bindings.secret(),
  TICKET_TOKEN_KEY: bindings.secret(),
  FIRST_ADMIN_EMAIL: bindings.secret(),
};

/** What live and dev share. */
const SHARED = {
  SMTP_HOST: bindings.text('web-par-01.sparkedhost.us'),
  FILES: bindings.r2({ name: 'shydesk-attachments' }),
  // Each ticket's own timer (shyden-labs/shydesk#22).
  TICKET_TIMER: bindings.durableObject({ worker: 'shydesk', exportName: 'TicketTimer' }),
  ASSETS: bindings.assets(),
  ...SECRETS,
};

const PROD = {
  ...SHARED,
  TURNSTILE_SITE_KEY: bindings.text('0x4AAAAAAFzxpu4P-1-Vh2oT'),
  ACCESS_TEAM_DOMAIN: bindings.text('mute-hall-8342.cloudflareaccess.com'),
  ACCESS_AUD: bindings.text('7348351af5ffa113214ae16277b0d288153984854337eb2cade7cf4d18bd1ea0'),
  DB: bindings.d1({ name: 'shydesk', id: 'ac3be099-947d-4afc-9859-46fd3e4f52a8' }),
};

const DEV = {
  ...SHARED,
  // Cloudflare's always-pass test key (Shyden 2026-11-21, shyden-labs/shydesk#251).
  TURNSTILE_SITE_KEY: bindings.text('1x00000000000000000000AA'),
  ACCESS_TEAM_DOMAIN: bindings.text('dawn-lab-ed42.cloudflareaccess.com'),
  ACCESS_AUD: bindings.text('cecc27a55c169053120557c748cd105f9b4199f3a66d9ef313eaf5700db39973'),
  DB: bindings.d1({ name: 'shydesk', id: '482eef16-a848-488a-a1fa-e859031aabd1' }),
  // The API docs let staff try requests that write here only (shyden-labs/shydesk#83).
  TRY_WRITES: bindings.text('true'),
  // Failure reports for dev's notices come back here through Email Routing (shyden-labs/shydesk#232).
  BOUNCE_DOMAIN: bindings.text('shydeskdev.dpdns.org'),
  // shyden.co.uk's journey tickets clear themselves an hour after creation (shyden-labs/shydesk#254).
  TEST_TICKET_PRODUCT: bindings.text('shyden-co-uk'),
  TEST_TICKET_EMAIL: bindings.text('support-test+*@shyden.co.uk'),
};

const WORKER = {
  name: 'shydesk',
  compatibilityDate: '2026-10-20',
  entrypoint: 'src/index.ts',
  // Live is also served on its workers.dev address, which support.shyden.co.uk's forwarder targets (shyden-labs/shydesk#273).
  workersDev: true,
  // Workers Logs (shyden-labs/shydesk#218).
  observability: { enabled: true },
  // The API docs are served only through the Worker's staff check (shyden-labs/shydesk#26).
  assets: { runWorkerFirst: true },
  exports: { TicketTimer: exports.durableObject({ storage: 'sqlite' }) },
};

export default defineConfig(({ mode }) => {
  if (mode === 'prod') return { worker: { ...WORKER, domains: ['shydesk.dpdns.org'], env: PROD } };
  if (mode === 'dev') return { worker: { ...WORKER, env: DEV } };
  throw new Error(`cloudflare.config.ts: name the mode, --mode prod or --mode dev (got ${JSON.stringify(mode)}).`);
});
