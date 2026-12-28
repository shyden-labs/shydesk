import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bookmarkIn, ENVIRONMENTS, main, plan } from '../../scripts/release.ts';

/**
 * The commands repo-template's release workflows call (shyden-labs/shydesk#365, its docs/adopting.md, "The
 * script contract"): one build per release, each environment's database saved, migrated and put back, and
 * that same build deployed. No command runs here: each test reads the commands a step would run.
 */

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/command-path.ts', () => ({ commandPath: (name: string) => `/fixed/${name}` }));
const started = vi.mocked(execFileSync);

const CF = './node_modules/.bin/cf';
const CODE = 'output/v1/workers/default/bundle/index.js';
const PROD_DB = ENVIRONMENTS.prod?.database ?? 'no live database';

describe('a release step', () => {
  // cf takes a database by its id alone, so the id is written in both places.
  it("uses live's database as cloudflare.config.ts names it", () => {
    const live = /^const PROD = \{$[^]*?\bDB: bindings\.d1\(\{ name: 'shydesk', id: '([0-9a-f-]{36})' \}\)/m;
    expect(live.exec(readFileSync('cloudflare.config.ts', 'utf8'))?.[1]).toBe(PROD_DB);
  });

  it('builds every environment once and packs them into release/build.tgz, naming the code by its SHA-256', () => {
    expect(plan(['build'], {})).toEqual([
      ['rm', '-rf', 'release'],
      ['node', 'scripts/build-api-docs.ts'],
      ['mkdir', '-p', 'release/prod'],
      [CF, 'build', '--mode', 'prod'],
      ['cp', '-R', '.cloudflare/output', 'release/prod/output'],
      ['shasum', '-a', '256', `release/prod/${CODE}`],
      ['tar', '-czf', 'release/build.tgz', '-C', 'release', 'prod'],
    ]);
  });

  it('deploys the build it is given, unpacked over nothing older, and never builds', () => {
    expect(plan(['deploy', 'prod'], { BUILD: '/tmp/build.tgz' })).toEqual([
      ['rm', '-rf', '.cloudflare/output'],
      ['mkdir', '-p', '.cloudflare'],
      ['tar', '-xzf', '/tmp/build.tgz', '-C', '.cloudflare', '--strip-components=1', 'prod/output'],
      ['shasum', '-a', '256', `.cloudflare/${CODE}`],
      [CF, 'deploy', '--prebuilt', '--mode', 'prod'],
    ]);
  });

  it("migrates the environment's own database", () => {
    expect(plan(['migrate', 'prod'], {})).toEqual([[CF, 'd1', 'migrations', 'apply', PROD_DB, '--mode', 'prod']]);
  });

  it("restores the environment's own database to the saved point, with nobody there to confirm", () => {
    expect(plan(['restore', 'prod'], { BOOKMARK: '0000-a-b' })).toEqual([
      [CF, 'd1', 'time-travel', 'restore', PROD_DB, '--bookmark', '0000-a-b', '--force', '--mode', 'prod'],
    ]);
  });

  it("smokes the environment's own address, the one cloudflare.config.ts serves it on", () => {
    const live =
      /mode === 'prod'\) return \{ worker: \{ \.\.\.WORKER, domains: \['([^']+)'\]/.exec(
        readFileSync('cloudflare.config.ts', 'utf8'),
      )?.[1] ?? 'no live address';
    expect(plan(['smoke', 'prod'], {})).toEqual([['env', `SMOKE_ADDRESS=https://${live}`, process.execPath, 'scripts/smoke.ts']]);
  });

  it.each([
    ['an environment with no database here', ['migrate', 'staging'], {}, 'no environment "staging"'],
    ['a name every object carries', ['migrate', 'constructor'], {}, 'no environment "constructor"'],
    ['no environment', ['deploy'], { BUILD: 'b.tgz' }, 'no environment ""'],
    ['a deploy with no build', ['deploy', 'prod'], {}, 'BUILD is not set'],
    ['a restore with no saved point', ['restore', 'prod'], { BOOKMARK: '' }, 'BOOKMARK is not set'],
    ['an unknown step', ['publish', 'prod'], {}, 'usage: node scripts/release.ts'],
  ])('refuses %s', (_, args, env, message) => {
    expect(() => plan(args, env)).toThrow(message);
  });
});

describe('the saved point', () => {
  // The shape cf gave for dev's database on CI, run 50501821648.
  it("is read from cf's answer", () => {
    expect(bookmarkIn('{\n  "bookmark": "0000-a-b"\n}\n')).toBe('0000-a-b');
  });

  it.each(['{}', '{"bookmark":""}', '{"bookmark":7}'])('is refused when the answer %s holds none', (answer) => {
    expect(() => bookmarkIn(answer)).toThrow('holds no bookmark');
  });
});

describe('the command', () => {
  const shown = { stdio: 'inherit' };
  beforeEach(() => {
    started.mockReset();
  });

  it("runs a step's commands in order, on the screen, each tool from its fixed folder", () => {
    expect(main(['build'], {})).toBe(0);
    expect(started.mock.calls).toEqual([
      ['/fixed/rm', ['-rf', 'release'], shown],
      [process.execPath, ['scripts/build-api-docs.ts'], shown],
      ['/fixed/mkdir', ['-p', 'release/prod'], shown],
      [CF, ['build', '--mode', 'prod'], shown],
      ['/fixed/cp', ['-R', '.cloudflare/output', 'release/prod/output'], shown],
      ['/fixed/shasum', ['-a', '256', `release/prod/${CODE}`], shown],
      ['/fixed/tar', ['-czf', 'release/build.tgz', '-C', 'release', 'prod'], shown],
    ]);
  });

  it('stops at the first command that fails', () => {
    started.mockImplementationOnce(() => {
      throw new Error('rm failed');
    });
    expect(() => main(['build'], {})).toThrow('rm failed');
    expect(started).toHaveBeenCalledTimes(1);
  });

  it('prints the saved point as its last line', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    started.mockReturnValueOnce('{"bookmark":"0000-a-b"}');
    expect(main(['bookmark', 'prod'], {})).toBe(0);
    expect(started.mock.calls).toEqual([
      [CF, ['d1', 'time-travel', 'get-bookmark', PROD_DB, '--mode', 'prod'], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] }],
    ]);
    expect(log.mock.calls).toEqual([['0000-a-b']]);
    log.mockRestore();
  });
});

describe('package.json', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

  it.each([
    ['release:build', 'build'],
    ['db:bookmark', 'bookmark'],
    ['db:migrate', 'migrate'],
    ['db:restore', 'restore'],
    ['deploy:release', 'deploy'],
    ['test:smoke', 'smoke'],
  ])('%s, as the release workflows call it, runs the %s step', (script, step) => {
    expect(scripts[script]).toBe(`node scripts/release.ts ${step}`);
  });
});
