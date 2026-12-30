import { describe, it, expect, vi } from 'vitest';
import globals from 'globals';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The lint config takes every rule from repo-template's shared package, `@shyden-labs/eslint-config`
 * (shyden-labs/shydesk#455), so every project lints the same way and a rule change arrives by
 * Dependabot. The package loads typescript-eslint, about half a second of CPU, over a unit
 * file's budget, so it is stood in here; CI's lint step runs the real one over the whole tree.
 */

const SHARED = { name: 'shared config (stand-in)' };
const shared = vi.hoisted(() => vi.fn());
vi.mock('@shyden-labs/eslint-config', () => ({ default: shared }));
shared.mockReturnValue([SHARED]);

const { default: config } = await import('../../eslint.config.js');
// Read at import, when the config is built: inside a test the mock's calls are already cleared
// (measured 29 Dec: one call here, none in the test).
const sharedCalls = [...shared.mock.calls];
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> };

describe('eslint.config.js', () => {
  it('takes its rules from the shared package once, with types read from the repository root', () => {
    expect(sharedCalls).toEqual([[{ tsconfigRootDir: ROOT }]]);
    expect(config.filter((c) => c === SHARED)).toHaveLength(1);
  });

  it('adds no rule of its own, so none repeats or loosens the package', () => {
    expect(config.filter((c) => c !== SHARED && c.rules !== undefined)).toEqual([]);
  });

  it('tells ESLint the browser scripts run in a browser, keeping its undefined-name rule on', () => {
    const browser = config.filter((c) => c.files !== undefined);
    expect(browser).toEqual([{ files: ['public/**/*.js'], languageOptions: { globals: globals.browser } }]);
  });

  it('leaves out generated folders and the local session notes, nothing else', () => {
    expect(config.flatMap((c) => (Object.keys(c).length === 1 ? (c.ignores ?? []) : []))).toEqual([
      'coverage/',
      'node_modules/',
      '.assets/',
      '.superpowers/',
    ]);
  });
});

describe('package.json', () => {
  it('pins the shared package exactly and lists none of the parts it brings itself', () => {
    expect(pkg.devDependencies['@shyden-labs/eslint-config']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Object.keys(pkg.devDependencies).filter((name) => name === '@eslint/js' || name === 'typescript-eslint')).toEqual([]);
  });

  it('takes the format settings from the shared package, with no settings file of its own (shyden-labs/shydesk#455)', () => {
    expect((pkg as { prettier?: unknown }).prettier).toBe('@shyden-labs/eslint-config/prettier');
    expect(existsSync(join(ROOT, '.prettierrc.json'))).toBe(false);
  });
});

describe('.gitignore', () => {
  // Prettier reads .gitignore but not a clone's .git/info/exclude, so the local
  // session notes must be named here or format:check reads them
  // (issue shyden-labs/shydesk#443).
  const ignored = readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n');

  it('keeps the local session notes out of git and out of format:check', () => {
    expect(ignored).toContain('.superpowers/');
  });
});
