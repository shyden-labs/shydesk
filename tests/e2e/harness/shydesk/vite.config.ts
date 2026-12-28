import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

/**
 * Builds the e2e suite's Worker and serves that build (shyden-labs/shydesk#386), its database, files and timers
 * in the run's own state folder. Every answer is the Worker's: Vite's own CORS headers are off.
 */
export default defineConfig({
  plugins: [cloudflare({ persistState: { path: process.env.SHYDESK_E2E_STATE ?? '' }, inspectorPort: false })],
  publicDir: '../../../../.assets',
  preview: { cors: false },
});
