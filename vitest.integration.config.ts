import type { ViteUserConfig } from 'vitest/config';
import { failOnWarnings } from './tests/setup/warnings.ts';

// The integration suite: tests under tests/integration against workerd's D1 on the
// runner (shyden-labs/shydesk#394), run in CI only (the laptop runs unit tests alone).
// A minute per test was set for journeys over D1's REST API (shyden-labs/shydesk#247);
// it stays, and still fails a hang.
export default {
  plugins: [failOnWarnings],
  test: {
    include: ['tests/integration/**/*.test.ts'],
    globalSetup: ['tests/integration/global-setup.ts'],
    // Prints the assertions each test ran (shyden-labs/shydesk#132).
    // The second refuses every connection outside the runner (shyden-labs/shydesk#394).
    setupFiles: ['tests/integration/assertion-log.ts', 'tests/integration/outside-network-setup.ts', 'tests/integration/close-d1.ts'],
    // One shared database: a file reading the running total must not see another file change it.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
} satisfies ViteUserConfig;
