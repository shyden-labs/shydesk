/**
 * Which run this is (shyden-labs/shydesk#176): a phone run (`E2E_PHONES=1`, under
 * `playwright-devices start`) adds shyden-labs/playwright-devices' phone projects and serves the
 * suite on the Mac's LAN address, which the phones reach over the Wi-Fi. Any other run is the
 * desktop browsers alone, on localhost or `E2E_ORIGIN`, as CI runs it.
 */
import type { Project } from '@playwright/test';

export type RunEnv = Readonly<{ E2E_PHONES?: string; E2E_ORIGIN?: string }>;

/** A test on a real phone: its taps and keys go through the phone itself, so far slower than a desktop browser's. */
const PHONE_TEST_TIMEOUT_MS = 300_000;
/** One expect on a real phone, as shyden-labs/playwright-devices' own phone journey allows. */
const PHONE_EXPECT_TIMEOUT_MS = 30_000;

/** Each phone project with a phone's time limits (shyden-labs/shydesk#176), keeping the rest of its settings. */
export function withPhoneTimeouts(projects: readonly Project[]): Project[] {
  return projects.map((project) => ({
    ...project,
    timeout: PHONE_TEST_TIMEOUT_MS,
    expect: { ...project.expect, timeout: PHONE_EXPECT_TIMEOUT_MS },
  }));
}

export function phonesRun(env: RunEnv): boolean {
  if (env.E2E_PHONES === undefined) return false;
  if (env.E2E_PHONES === '1') return true;
  throw new Error(`E2E_PHONES must be 1 or unset, not "${env.E2E_PHONES}"`);
}

/** The suite's origin; `lan` gives the LAN address and is read on a phone run only. */
export function suiteBase(env: RunEnv, port: number, lan: () => string): string {
  if (!phonesRun(env)) return env.E2E_ORIGIN ?? `http://localhost:${String(port)}`;
  if (env.E2E_ORIGIN !== undefined) {
    throw new Error('E2E_ORIGIN cannot be set on a phone run (E2E_PHONES=1): the phones reach the suite on the LAN address');
  }
  return lan();
}
