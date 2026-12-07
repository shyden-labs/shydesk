import { describe, expect, it } from 'vitest';
import { phonesRun, suiteBase, withPhoneTimeouts } from '../e2e-pw/harness/run-shape.ts';

// Real taps and keys on a phone are slow: the appeal journey ran past Playwright's 30 s test limit on
// both phones while typing and waiting (shyden-labs/shydesk#176, run 3). playwright-devices' own phone
// journey allows 5 minutes a test and 30 s an expect.
describe('withPhoneTimeouts', () => {
  it('gives each phone project 5 minutes a test and 30 s an expect, keeping what it had', () => {
    expect(withPhoneTimeouts([{ name: 'iphone', use: { browserName: 'webkit' } }, { name: 'android-cdp' }])).toEqual([
      { name: 'iphone', use: { browserName: 'webkit' }, timeout: 300_000, expect: { timeout: 30_000 } },
      { name: 'android-cdp', timeout: 300_000, expect: { timeout: 30_000 } },
    ]);
  });

  it('keeps any other expect setting a project had', () => {
    expect(withPhoneTimeouts([{ name: 'iphone', expect: { toHaveScreenshot: { maxDiffPixels: 1 } } }])).toEqual([
      { name: 'iphone', timeout: 300_000, expect: { toHaveScreenshot: { maxDiffPixels: 1 }, timeout: 30_000 } },
    ]);
  });
});

// A phone run (shyden-labs/shydesk#176) adds the shared layer's phone projects and serves the
// suite on the Mac's LAN address, which the phones reach over the Wi-Fi; any other run is the
// desktop browsers alone on localhost, as CI runs it.
const LAN = (): string => 'http://192.168.1.20:8765';
const NO_LAN = (): string => {
  throw new Error('the LAN address was read on a desktop run');
};

describe('phonesRun', () => {
  it('is a phone run when E2E_PHONES is 1', () => {
    expect(phonesRun({ E2E_PHONES: '1' })).toBe(true);
  });

  it('is a desktop run when E2E_PHONES is unset', () => {
    expect(phonesRun({})).toBe(false);
  });

  it('refuses any other E2E_PHONES value, naming it', () => {
    expect(() => phonesRun({ E2E_PHONES: 'yes' })).toThrow('E2E_PHONES must be 1 or unset, not "yes"');
  });
});

describe('suiteBase', () => {
  it('serves a desktop run on localhost without reading the LAN address', () => {
    expect(suiteBase({}, 8765, NO_LAN)).toBe('http://localhost:8765');
  });

  it('serves a phone run on the LAN address', () => {
    expect(suiteBase({ E2E_PHONES: '1' }, 8765, LAN)).toBe('http://192.168.1.20:8765');
  });

  it('takes E2E_ORIGIN on a desktop run', () => {
    expect(suiteBase({ E2E_ORIGIN: 'http://10.0.0.5:8765' }, 8765, NO_LAN)).toBe('http://10.0.0.5:8765');
  });

  it('refuses E2E_ORIGIN on a phone run, which needs the LAN address', () => {
    expect(() => suiteBase({ E2E_PHONES: '1', E2E_ORIGIN: 'http://localhost:8765' }, 8765, LAN)).toThrow(
      'E2E_ORIGIN cannot be set on a phone run (E2E_PHONES=1): the phones reach the suite on the LAN address',
    );
  });
});
