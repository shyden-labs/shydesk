import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * ws and glob advisories held open by package.json's own `overrides`
 * (shyden-labs/shydesk#512, same pattern as shyden-labs/shydesk#505):
 * - ws `>= 8.0.0, < 8.23.4`: GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr,
 *   GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525 (high).
 * - glob `>= 9.2.0, < 15.0.14`: the union of GHSA-c2rc-mfgr-7g6v,
 *   GHSA-hp5p-9wvv-f553, GHSA-ph72-6qx5-m2gq and GHSA-w4g8-mp59-hhc3.
 * This test keeps the lockfile out of both ranges.
 */

/** Compares two `major.minor.patch` versions: negative when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether a version is inside the range `>= from, < below`. */
export function isInRange(version: string, from: string, below: string): boolean {
  return compareVersions(version, from) >= 0 && compareVersions(version, below) < 0;
}

/** Every version package-lock.json installs for one package name. */
function lockedVersions(name: string): string[] {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
    packages: Record<string, { version?: string }>;
  };
  return Object.entries(lock.packages)
    .filter(([path]) => path.endsWith(`node_modules/${name}`))
    .map(([, entry]) => entry.version ?? '');
}

describe('version ranges', () => {
  it('compares by major, then minor, then patch, numerically', () => {
    expect(compareVersions('8.23.1', '8.23.4')).toBeLessThan(0);
    expect(compareVersions('8.23.4', '8.23.4')).toBe(0);
    expect(compareVersions('15.0.20', '15.0.14')).toBeGreaterThan(0);
    expect(compareVersions('14.9.0', '15.0.0')).toBeLessThan(0);
    expect(compareVersions('10.0.0', '9.9.9')).toBeGreaterThan(0);
  });

  it('a range includes its lower bound and excludes its upper bound', () => {
    expect(isInRange('8.0.0', '8.0.0', '8.23.4')).toBe(true);
    expect(isInRange('8.23.3', '8.0.0', '8.23.4')).toBe(true);
    expect(isInRange('8.23.4', '8.0.0', '8.23.4')).toBe(false);
    expect(isInRange('7.5.10', '8.0.0', '8.23.4')).toBe(false);
  });
});

describe('ws stays past its four high advisories', () => {
  it('the lockfile has a ws to check', () => {
    expect(lockedVersions('ws').length).toBeGreaterThan(0);
  });

  it('no ws in the lockfile is inside >= 8.0.0, < 8.23.4', () => {
    expect(lockedVersions('ws').filter((version) => isInRange(version, '8.0.0', '8.23.4'))).toEqual([]);
  });
});

describe('glob stays past its four advisories', () => {
  it('the lockfile has a glob to check', () => {
    expect(lockedVersions('glob').length).toBeGreaterThan(0);
  });

  it('no glob in the lockfile is inside >= 9.2.0, < 15.0.14', () => {
    expect(lockedVersions('glob').filter((version) => isInRange(version, '9.2.0', '15.0.14'))).toEqual([]);
  });
});
