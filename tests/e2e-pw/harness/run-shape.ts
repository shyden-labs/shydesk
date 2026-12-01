/**
 * Which run this is (shyden-labs/shydesk#176): a phone run (`E2E_PHONES=1`, under
 * `playwright-devices start`) adds shyden-labs/playwright-devices' phone projects and serves the
 * suite on the Mac's LAN address, which the phones reach over the Wi-Fi. Any other run is the
 * desktop browsers alone, on localhost or `E2E_ORIGIN`, as CI runs it.
 */
export type RunEnv = Readonly<{ E2E_PHONES?: string; E2E_ORIGIN?: string }>;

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
