/**
 * Starts what the Playwright suite needs once, before any browser opens: the same local
 * ShyDesk, pages and sign-in key as the WebdriverIO run (shyden-labs/shydesk#176).
 */
import { mkdirSync, rmSync } from 'node:fs';
import { lanBaseURL } from '@shyden-labs/playwright-devices/phones';
import { startSuite } from '../e2e/harness/suite-start.ts';
import { suiteBase } from './harness/run-shape.ts';

const RUNS = '.e2e-runs';
const PORT = 8765;
/** localhost (or `E2E_ORIGIN`) on a desktop run; the Mac's LAN address on a phone run (`E2E_PHONES=1`). */
export const SUITE_BASE = suiteBase(process.env, PORT, () => lanBaseURL(PORT));

/** Playwright calls the function this returns once every test has run. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  rmSync(RUNS, { recursive: true, force: true });
  mkdirSync(RUNS);
  const suite = await startSuite({ runsDir: RUNS, port: PORT, base: SUITE_BASE, suiteOrigins: [SUITE_BASE] });
  return () => suite.stop();
}
