import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

/**
 * How cf builds the Worker (shyden-labs/shydesk#386). Its static files are the API docs and the support
 * piece, which scripts/build-api-docs.ts puts in .assets before every build.
 */
export default defineConfig({ plugins: [cloudflare()], publicDir: '.assets' });
