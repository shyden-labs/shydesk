import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { undeployedPaths, workerChanged, verdict, main } from '../../scripts/deploy-dev.ts';

/**
 * The dev deploy's areas (shyden-labs/shydesk#14): the Worker (src/,
 * public/, migrations/, openapi/, cloudflare.config.ts, vite.config.ts, package.json, package-lock.json) deploys; docs, tests, scripts,
 * workflows, hooks and root config never do. A change outside both fails,
 * naming the path, so new deployable code can never land without a dev deploy
 * defined for it.
 */

describe('undeployedPaths', () => {
  it('passes docs, tests, scripts, workflows, hooks and root config', () => {
    expect(
      undeployedPaths([
        'docs/superpowers/specs/2026-11-03-shydesk-v1-design.md',
        'tests/unit/deploy-areas.test.ts',
        'scripts/deploy-dev.ts',
        '.github/workflows/pull-request.yml',
        '.husky/pre-commit',
        '.githooks/pre-push',
        'README.md',
        'audit-exceptions.json',
        'tsconfig.json',
        'tsconfig.cloudflare.json',
        'eslint.config.js',
        'vitest.unit.config.ts',
        'vitest.integration.config.ts',
        'wdio.conf.ts',
        'playwright.config.ts',
        '.gitignore',
        '.npmrc',
        '.prettierignore',
        '.prettierrc.json',
        'LICENSE',
        'NOTICE',
      ]),
    ).toEqual([]);
  });

  // CI's Node pin is read by workflows only; any other file under docker/ is still named (shyden-labs/shydesk#112).
  // CI's after-deploy check reads it; nothing deploys it (shyden-labs/shydesk#340).
  it('passes the after-deploy checks file', () => {
    expect(undeployedPaths(['smoke-checks.json'])).toEqual([]);
  });

  it("passes CI's Node pin, and names any other file under docker/", () => {
    expect(undeployedPaths(['docker/node/Dockerfile', 'docker/app/Dockerfile'])).toEqual(['docker/app/Dockerfile']);
  });

  it('names every path no area covers, and leaves out the Worker area', () => {
    expect(undeployedPaths(['docs/a.md', 'src/worker.ts', 'netlify.toml', 'elsewhere/index.html'])).toEqual([
      'netlify.toml',
      'elsewhere/index.html',
    ]);
  });

  // A prefix match on the folder name alone would let `docsite/` or `tests-e2e/` through.
  it('matches folders by their full name, not a prefix', () => {
    expect(undeployedPaths(['docsite/index.html', 'tests-e2e/a.ts', 'README.md.bak'])).toEqual([
      'docsite/index.html',
      'tests-e2e/a.ts',
      'README.md.bak',
    ]);
  });

  it('ignores blank lines', () => {
    expect(undeployedPaths(['', '  '])).toEqual([]);
  });
});

describe('workerChanged', () => {
  it('is true for a change under src/, public/ or migrations/, or to what cf reads', () => {
    for (const path of ['src/index.ts', 'public/embed.js', 'migrations/0001_init.sql', 'cloudflare.config.ts', 'vite.config.ts']) {
      expect(workerChanged([path]), path).toBe(true);
    }
  });

  // The API docs page serves the spec (shyden-labs/shydesk#26), so a spec change redeploys dev.
  // The demo support page (shyden-labs/shydesk#19) deploys with the Worker.
  it('is true for a change to the demo page under demo-host/', () => {
    expect(workerChanged(['demo-host/public/index.html'])).toBe(true);
  });

  // The Worker bundles its npm dependencies and cf builds and deploys it, so a dependency
  // change is a Worker change (shyden-labs/shydesk#288).
  it('is true for a change to package.json or package-lock.json', () => {
    expect(workerChanged(['package.json']), 'package.json').toBe(true);
    expect(workerChanged(['package-lock.json']), 'package-lock.json').toBe(true);
    expect(undeployedPaths(['package.json', 'package-lock.json'])).toEqual([]);
  });

  it('is true for a change to the OpenAPI spec under openapi/', () => {
    expect(workerChanged(['openapi/shydesk.v1.yaml'])).toBe(true);
    expect(undeployedPaths(['openapi/shydesk.v1.yaml'])).toEqual([]);
  });

  // A prefix match would let `srcmap/` or `cloudflare.config.ts.bak` deploy the Worker.
  it('is false for docs alone, and for names that only start like a Worker path', () => {
    expect(workerChanged(['docs/a.md', 'srcmap/a.ts', 'public-old/a.js', 'cloudflare.config.ts.bak'])).toBe(false);
  });
});

describe('verdict', () => {
  it('deploys nothing and says so when nothing deployable changed', () => {
    expect(verdict(['docs/a.md'])).toEqual({
      code: 0,
      worker: false,
      lines: ['Nothing to deploy: no deployable file changed.'],
    });
  });

  it('deploys the Worker when a Worker file changed', () => {
    expect(verdict(['docs/a.md', 'src/index.ts'])).toEqual({
      code: 0,
      worker: true,
      lines: [
        'Deploying the Worker and the demo page: a file under src/, public/, migrations/, openapi/, demo-host/, cloudflare.config.ts, vite.config.ts, package.json or package-lock.json changed.',
      ],
    });
  });

  it('deploys the Worker when only the lockfile changed, as a Dependabot update does', () => {
    expect(verdict(['package-lock.json']).worker).toBe(true);
  });

  // Even with a Worker change, an unknown path fails the whole deploy.
  it('fails naming each path no area covers, and deploys nothing', () => {
    expect(verdict(['src/a.ts', 'elsewhere/a.html', 'other/b.ts'])).toEqual({
      code: 1,
      worker: false,
      lines: [
        '::error title=No dev deploy for elsewhere/a.html::Define the dev deploy for this area in scripts/deploy-dev.ts before it can merge.',
        '::error title=No dev deploy for other/b.ts::Define the dev deploy for this area in scripts/deploy-dev.ts before it can merge.',
      ],
    });
  });
});

describe('main', () => {
  const folder = (): string => mkdtempSync(join(tmpdir(), 'deploy-dev-'));
  const file = (text: string): string => {
    const path = join(folder(), 'changed-files.txt');
    writeFileSync(path, text);
    return path;
  };

  it('writes worker=true to the step output when the Worker changed', () => {
    const output = join(folder(), 'output');
    expect(main([file('docs/a.md\nsrc/a.ts\n'), output])).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('worker=true\n');
  });

  // Appends, as GitHub's step output file expects, never overwrites.
  it('appends worker=false after what the output file already holds', () => {
    const output = join(folder(), 'output');
    writeFileSync(output, 'earlier=1\n');
    expect(main([file('docs/a.md\n'), output])).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('earlier=1\nworker=false\n');
  });

  it('returns 1 and writes worker=false when a path no area covers changed', () => {
    const output = join(folder(), 'output');
    expect(main([file('src/a.ts\nother/b.ts\n'), output], () => true)).toBe(1);
    expect(readFileSync(output, 'utf8')).toBe('worker=false\n');
  });

  // Nothing is left of it to deploy, so it needs no dev deploy (shyden-labs/shydesk#386).
  it('passes a path no area covers that the change deleted', () => {
    const output = join(folder(), 'output');
    expect(main([file('src/a.ts\nother/deleted.ts\n'), output])).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('worker=true\n');
  });

  it('refuses a missing argument', () => {
    const usage = 'usage: node scripts/deploy-dev.ts <changed-files.txt> <step-output-file>';
    expect(() => main([])).toThrow(usage);
    expect(() => main([file('docs/a.md\n')])).toThrow(usage);
  });
});
