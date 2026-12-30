import type { ViteUserConfig } from 'vitest/config';
import { UNIT_SETUP } from './tests/setup/files.ts';
import { failOnWarnings } from './tests/setup/warnings.ts';

// The unit suite: tests under tests/unit, 1 s per test and hook, no process or
// connection (tests/setup/unit-refusal.ts). `npm run test:coverage` runs the
// same suite with V8 coverage over the TypeScript under scripts/ and src/, held to one
// overall threshold (shyden-labs/repo-template#149). A type-only import: `defineConfig` only types the object.
export default {
  plugins: [failOnWarnings],
  // The Workers runtime modules, which only exist on Cloudflare: a stand-in base class and a refusing connect.
  resolve: {
    alias: {
      'cloudflare:workers': new URL('./tests/unit/cloudflare-workers-stand-in.ts', import.meta.url).pathname,
      'cloudflare:sockets': new URL('./tests/unit/cloudflare-sockets-stand-in.ts', import.meta.url).pathname,
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: UNIT_SETUP,
    // At most 3 workers: at the default (cores minus one) other load starved a worker past
    // the 1 s limit (shyden-labs/shydesk#479; tests/unit/unit-workers.test.ts).
    maxWorkers: 3,
    testTimeout: 1_000,
    hookTimeout: 1_000,
    coverage: {
      provider: 'v8',
      include: ['scripts/**/*.ts', 'src/**/*.ts', 'public/**/*.js'],
      reporter: ['text-summary', 'lcov'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
} satisfies ViteUserConfig;
