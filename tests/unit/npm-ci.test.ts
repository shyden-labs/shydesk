import { NPM_CLI } from '../../scripts/command-path.ts';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { spawn as spawnProcess, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { main, warnings } from '../../scripts/npm-ci.ts';
import { withoutYamlComments } from './source-text.ts';

// npm is stood in: a unit test starts no process.
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
const spawn = vi.mocked(spawnProcess);

/**
 * Every dependency install in CI fails on any warning npm prints (issue shyden-labs/repo-template#140;
 * global rule: warnings are build failures). `scripts/npm-ci.ts` runs `npm ci`,
 * passes its output through as it arrives, logging each package as it is fetched
 * (shyden-labs/shydesk#305: a stalled install shows its last download before the
 * step's timeout), and fails naming each warning line, or naming npm's exit when
 * the install itself failed.
 */

/** A stand-in npm: each stream emits the chunks a test gives it, then the process closes. */
interface FakeNpm extends EventEmitter {
  stdout: EventEmitter & { setEncoding: ReturnType<typeof vi.fn> };
  stderr: EventEmitter & { setEncoding: ReturnType<typeof vi.fn> };
}

function fakeNpm(): FakeNpm {
  const stream = () => Object.assign(new EventEmitter(), { setEncoding: vi.fn() });
  const child = Object.assign(new EventEmitter(), { stdout: stream(), stderr: stream() });
  spawn.mockReturnValue(child as unknown as ChildProcess);
  return child;
}

/** Runs `main` against a stand-in npm that prints `stdout` and `stderr` chunks, then closes. */
async function install({
  stdout = [],
  stderr = [],
  status = 0,
  signal = null,
}: {
  stdout?: string[];
  stderr?: string[];
  status?: number | null;
  signal?: NodeJS.Signals | null;
} = {}): Promise<number> {
  const npm = fakeNpm();
  const done = main();
  for (const chunk of stdout) npm.stdout.emit('data', chunk);
  for (const chunk of stderr) npm.stderr.emit('data', chunk);
  npm.emit('close', status, signal);
  return done;
}

describe('warnings', () => {
  it.each([
    ['npm warn', 'npm warn config production Use `--omit=dev` instead.'],
    ['npm WARN', 'npm WARN EBADENGINE Unsupported engine'],
    ['a deprecation', 'npm warn deprecated inflight@1.0.6: This module is not supported'],
    ['a node warning', '(node:4242) [DEP0040] DeprecationWarning: The `punycode` module is deprecated.'],
  ])('finds %s', (_, line) => {
    expect(warnings(`added 1 package\n${line}\n`)).toEqual([line]);
  });

  it('finds nothing in a clean install', () => {
    expect(warnings('\nadded 212 packages, and audited 213 packages in 3s\n\nfound 0 vulnerabilities\n')).toEqual([]);
  });

  it('does not take a package named after a warning for one', () => {
    expect(warnings('added npm-warn-checker@1.0.0\n')).toEqual([]);
  });
});

describe('main', () => {
  const out = vi.spyOn(process.stdout, 'write');
  const err = vi.spyOn(process.stderr, 'write');

  beforeEach(() => {
    spawn.mockReset();
    out.mockReset().mockReturnValue(true);
    err.mockReset().mockReturnValue(true);
  });

  afterAll(() => {
    out.mockRestore();
    err.mockRestore();
  });

  it('runs npm ci logging each fetch, with its output piped as text, and passes a clean install', async () => {
    await expect(install({ stdout: ['added 212 packages\n'] })).resolves.toBe(0);
    expect(spawn).toHaveBeenCalledWith(process.execPath, [NPM_CLI, 'ci', '--loglevel', 'http'], {
      stdio: ['inherit', 'pipe', 'pipe'],
    });
    const npm = spawn.mock.results[0]?.value as FakeNpm;
    expect(npm.stdout.setEncoding).toHaveBeenCalledWith('utf8');
    expect(npm.stderr.setEncoding).toHaveBeenCalledWith('utf8');
    expect(out).toHaveBeenCalledWith('added 212 packages\n');
  });

  it('passes each chunk through the moment npm prints it, before npm ends', () => {
    const npm = fakeNpm();
    void main();
    npm.stderr.emit('data', 'npm http fetch GET 200 https://registry.npmjs.org/hono/-/hono-4.13.23.tgz 41ms\n');
    npm.stdout.emit('data', 'added 1 package\n');
    expect(err).toHaveBeenCalledWith('npm http fetch GET 200 https://registry.npmjs.org/hono/-/hono-4.13.23.tgz 41ms\n');
    expect(out).toHaveBeenCalledWith('added 1 package\n');
    npm.emit('close', 0, null);
  });

  it('fails a warning on stderr, naming each line', async () => {
    await expect(install({ stderr: ['npm warn deprecated a@1: gone\nnpm WARN b\n'] })).rejects.toThrow(
      'npm ci printed 2 warning(s):\nnpm warn deprecated a@1: gone\nnpm WARN b',
    );
    expect(err).toHaveBeenCalledWith('npm warn deprecated a@1: gone\nnpm WARN b\n');
  });

  it('finds a warning split across two chunks', async () => {
    await expect(install({ stderr: ['npm http fetch GET 200 x 1ms\nnpm wa', 'rn deprecated a@1: gone\n'] })).rejects.toThrow(
      'npm ci printed 1 warning(s):\nnpm warn deprecated a@1: gone',
    );
  });

  it('fails a warning on stdout', async () => {
    await expect(install({ stdout: ['npm warn x\n'] })).rejects.toThrow('npm ci printed 1 warning(s):\nnpm warn x');
  });

  it('does not take npm http fetch lines for warnings', async () => {
    await expect(
      install({ stderr: ['npm http fetch GET 200 https://registry.npmjs.org/a/-/a-1.0.0.tgz 5ms (cache hit)\n'] }),
    ).resolves.toBe(0);
  });

  it('fails closed on a failing install, naming the exit', async () => {
    await expect(install({ status: 1, stderr: ['npm error code EUSAGE\n'] })).rejects.toThrow('npm ci exited 1');
  });

  it('fails closed when npm is killed', async () => {
    await expect(install({ status: null, signal: 'SIGKILL' })).rejects.toThrow('npm ci exited on SIGKILL');
  });

  it('fails closed when npm cannot start', async () => {
    const npm = fakeNpm();
    const done = main();
    npm.emit('error', new Error('spawn npm ENOENT'));
    await expect(done).rejects.toThrow('npm ci did not run: spawn npm ENOENT');
  });
});

const WORKFLOWS = '.github/workflows';
const INSTALL = 'node scripts/npm-ci.ts';

/** Each `<file>:<line> <text>` that installs with npm other than through the script. */
function plainInstalls(file: string, text: string): string[] {
  return withoutYamlComments(text)
    .split('\n')
    .flatMap((line, i) => (/\bnpm\s+(?:ci|install|i)\b/.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : []));
}

describe('every workflow installs through the script', () => {
  const workflows = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));

  it('finds no plain npm install in any workflow', () => {
    expect(workflows.flatMap((f) => plainInstalls(f, readFileSync(`${WORKFLOWS}/${f}`, 'utf8')))).toEqual([]);
  });

  it.each([
    ['npm ci', '      - run: npm ci\n'],
    ['npm install', '      - run: npm install\n'],
    ['npm i', '      - run: npm i --no-audit\n'],
    ['a multi-line run', '      - run: |\n          npm ci\n'],
  ])('refuses %s', (_, text) => {
    expect(plainInstalls('ci.yml', text)).toHaveLength(1);
  });

  it('allows the script and a comment naming npm ci', () => {
    expect(plainInstalls('ci.yml', `      # was npm ci\n      - run: ${INSTALL}\n`)).toEqual([]);
  });
});
