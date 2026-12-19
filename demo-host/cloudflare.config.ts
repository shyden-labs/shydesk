import { defineConfig } from 'cf/config';

/**
 * The demo support page (shyden-labs/shydesk#19): a static page on its own origin on the Non-Prod account,
 * embedding the Non-Prod piece the way docs/embedding.md tells products to. Static files only, no Worker code:
 * the deploy names their folder (`cf deploy public`).
 */
export default defineConfig({
  worker: { name: 'shydesk-demo', compatibilityDate: '2026-10-20', workersDev: true, assets: {} },
});
