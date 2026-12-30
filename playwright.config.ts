/**
 * The e2e suite on Playwright, through the shared device layer (shyden-labs/shydesk#176):
 * every desktop browser shyden-labs/playwright-devices gives, each a real desktop browser
 * with no phone emulation. One local ShyDesk and its database serve the run, so tests run
 * one at a time.
 *
 *   npm run test:browsers          Chromium, Chrome, Firefox and Edge, on CI's Linux machine
 *   npm run test:browsers:webkit   WebKit, on CI's macOS machine (the laptop runs neither)
 */
import { defineConfig } from '@playwright/test';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import { SUITE_BASE } from './tests/e2e-pw/global-setup.ts';

export default defineConfig({
  testDir: 'tests/e2e-pw',
  testMatch: '**/*.spec.ts',
  forbidOnly: true,
  retries: 0,
  // Stops its own run 2 minutes inside browsers.yml's 17-minute step, so its reports are kept
  // (shyden-labs/repo-template#500).
  globalTimeout: 15 * 60 * 1000,
  workers: 1,
  fullyParallel: false,
  // Playwright's own default, named because repo-template's `browsers` check keeps this folder of a failed run.
  outputDir: 'test-results',
  globalSetup: './tests/e2e-pw/global-setup.ts',
  use: { baseURL: SUITE_BASE },
  reporter: [
    ['list'],
    ['json', { outputFile: '.e2e-runs/playwright-report.json' }],
    ['@shyden-labs/playwright-devices/assertion-counter', { outputFile: '.e2e-runs/assertions.json', unnamedTarget: 'desktop' }],
  ],
  projects: desktopProjects(),
});
