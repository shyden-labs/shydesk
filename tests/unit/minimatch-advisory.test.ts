import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * GHSA-p9q2-3w37-w9wr: minimatch `>= 11.0.0, < 11.0.25` is vulnerable
 * (shyden-labs/shydesk#505). package.json's own `overrides` held every minimatch
 * at 11.0.10, so Dependabot's security update could not move it (run
 * 52658027006: security_update_not_possible), and npm audit did not report it
 * yet. This test keeps the lockfile out of that range.
 */

/** Whether a minimatch version is inside GHSA-p9q2-3w37-w9wr's vulnerable range. */
export function isVulnerableMinimatch(version: string): boolean {
  const parts = version.split('.').map(Number);
  const major = parts[0] ?? Number.NaN;
  const minor = parts[1] ?? Number.NaN;
  const patch = parts[2] ?? Number.NaN;
  return major === 11 && minor === 0 && patch < 25;
}

/** Every minimatch version package-lock.json installs. */
function lockedMinimatchVersions(): string[] {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
    packages: Record<string, { version?: string }>;
  };
  return Object.entries(lock.packages)
    .filter(([path]) => path.endsWith('node_modules/minimatch'))
    .map(([, entry]) => entry.version ?? '');
}

describe('minimatch stays past GHSA-p9q2-3w37-w9wr', () => {
  it('11.0.0 to 11.0.24 are inside the range; 11.0.25, 11.1.0 and 10.x are not', () => {
    expect(isVulnerableMinimatch('11.0.0')).toBe(true);
    expect(isVulnerableMinimatch('11.0.10')).toBe(true);
    expect(isVulnerableMinimatch('11.0.24')).toBe(true);
    expect(isVulnerableMinimatch('11.0.25')).toBe(false);
    expect(isVulnerableMinimatch('11.1.0')).toBe(false);
    expect(isVulnerableMinimatch('10.0.3')).toBe(false);
  });

  it('the lockfile has a minimatch to check', () => {
    expect(lockedMinimatchVersions().length).toBeGreaterThan(0);
  });

  it('no minimatch in the lockfile is inside the vulnerable range', () => {
    expect(lockedMinimatchVersions().filter(isVulnerableMinimatch)).toEqual([]);
  });
});
