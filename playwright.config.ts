/**
 * The e2e suite on Playwright, through the shared device layer (shyden-labs/shydesk#176):
 * every desktop browser shyden-labs/playwright-devices gives, each a real desktop browser
 * with no phone emulation. One local ShyDesk and its database serve the run, so tests run
 * one at a time.
 *
 *   npm run test:e2e:pw   (CI's e2e-playwright job; the laptop runs no e2e suite)
 *
 * A phone run (`E2E_PHONES=1`, real phones, the laptop's one exception) adds the layer's phone
 * projects and serves the suite on the Mac's LAN address; see docs/e2e.md.
 */
import { defineConfig } from '@playwright/test';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import { phoneProjects } from '@shyden-labs/playwright-devices/phones';
import { SUITE_BASE } from './tests/e2e-pw/global-setup.ts';
import { phonesRun, withPhoneTimeouts } from './tests/e2e-pw/harness/run-shape.ts';

export default defineConfig({
  testDir: 'tests/e2e-pw',
  testMatch: '**/*.spec.ts',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  outputDir: '.e2e-runs/playwright-output',
  globalSetup: './tests/e2e-pw/global-setup.ts',
  use: { baseURL: SUITE_BASE },
  reporter: [
    ['list'],
    ['json', { outputFile: '.e2e-runs/playwright-report.json' }],
    ['@shyden-labs/playwright-devices/assertion-counter', { outputFile: '.e2e-runs/assertions.json', unnamedTarget: 'desktop' }],
  ],
  projects: phonesRun(process.env) ? [...desktopProjects(), ...withPhoneTimeouts(phoneProjects())] : desktopProjects(),
});
