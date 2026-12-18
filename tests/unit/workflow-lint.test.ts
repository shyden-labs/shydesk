import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { validate } from '@actions/languageservice';
import { main, placeholdExpressions } from '../../scripts/workflow-lint/lint.ts';

// Shellcheck's process, the files and the network are stood in: a unit test starts no process and connects
// nowhere. GitHub's checker (@actions/languageservice) is stood in too: its published source maps name files it
// leaves out, so loading it makes Vite warn, and no warning is skipped (Shyden, 2026-12-08). The real checker runs
// on real files in CI, in self-test.yml's lint-pass and lint-fail scenarios.
vi.mock('@actions/languageservice', () => ({ validate: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
vi.mock('node:fs', () => ({ existsSync: vi.fn(), readdirSync: vi.fn(), readFileSync: vi.fn(), statSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const shellcheck = vi.mocked(spawnSync);
const checker = vi.mocked(validate);
type Diagnostic = Awaited<ReturnType<typeof validate>>[number];
const diagnostic = (line: number, character: number, message: Diagnostic['message']): Diagnostic => ({
  range: { start: { line, character }, end: { line, character: character + 1 } },
  message,
});
type Config = NonNullable<Parameters<typeof validate>[1]>;

/** The file reader and action reader the runner hands the checker, taken from one run over a clean file. */
async function readers(): Promise<{ files: NonNullable<Config['fileProvider']>; actions: NonNullable<Config['actionsMetadataProvider']> }> {
  const saved = files;
  files = { ...saved, 'readers.yml': CLEAN };
  await main(['readers.yml']);
  files = saved;
  const config = checker.mock.calls.at(-1)?.[1];
  if (config?.fileProvider === undefined || config.actionsMetadataProvider === undefined) throw new Error('the checker got no readers');
  return { files: config.fileProvider, actions: config.actionsMetadataProvider };
}

/** The repository the runner reads: path -> text. A folder is any prefix of a listed path. */
let files: Record<string, string> = {};
const isDir = (path: string) => Object.keys(files).some((file) => file.startsWith(`${path}/`));

let out: string[] = [];
let fetched: string[] = [];
/** URL -> the text served for it; any other URL answers 404. */
let served: Record<string, string> = {};

beforeEach(() => {
  files = {};
  out = [];
  fetched = [];
  served = {};
  vi.mocked(existsSync).mockImplementation((path) => String(path) in files || isDir(String(path)));
  vi.mocked(statSync).mockImplementation((path) => ({ isDirectory: () => isDir(String(path)) }) as ReturnType<typeof statSync>);
  vi.mocked(readdirSync).mockImplementation(((dir: string) =>
    Object.keys(files)
      .filter((file) => file.startsWith(`${dir}/`))
      .map((file) => file.slice(dir.length + 1))) as unknown as typeof readdirSync);
  vi.mocked(readFileSync).mockImplementation(((path: string) => {
    const text = files[path];
    if (text === undefined) throw new Error(`ENOENT: ${path}`);
    return text;
  }) as unknown as typeof readFileSync);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      fetched.push(url);
      const body = served[url];
      return Promise.resolve(
        body === undefined
          ? { ok: false, status: 404, text: () => Promise.resolve('') }
          : { ok: true, status: 200, text: () => Promise.resolve(body) },
      );
    }),
  );
  shellcheck.mockReturnValue({ status: 0, stdout: '{"comments":[]}', stderr: '' } as ReturnType<typeof spawnSync>);
  checker.mockReset();
  checker.mockResolvedValue([]);
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    out.push(String(text));
    return true;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const job = (body: string) => `on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n${body}`;
const CLEAN = job('    steps:\n      - run: echo hi\n');

describe('the workflow checker', () => {
  it('passes a clean workflow, exit 0, naming how many files it read', async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    expect(await main(['.github/workflows/ci.yml'])).toBe(0);
    expect(out.join('')).toBe('workflow-lint: 1 file clean\n');
  });

  it("hands GitHub's checker each file under its own path, with a file reader and an action reader", async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    await main(['.github/workflows/ci.yml']);
    const [document, config] = checker.mock.calls[0] ?? [];
    expect([document?.uri, document?.getText(), typeof config?.fileProvider, typeof config?.actionsMetadataProvider]).toEqual([
      '.github/workflows/ci.yml',
      CLEAN,
      'object',
      'object',
    ]);
  });

  it('fails on every diagnostic, warnings included, naming file, line and column, the message plain or marked up', async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockResolvedValue([
      diagnostic(4, 4, "Unexpected value 'bogus'"),
      { ...diagnostic(5, 11, "Value 'nope' is not valid"), severity: 2 },
      diagnostic(0, 0, { kind: 'markdown', value: 'marked' }),
    ]);
    expect(await main(['.github/workflows/ci.yml'])).toBe(1);
    expect(out.join('')).toBe(
      ".github/workflows/ci.yml:5:5: Unexpected value 'bogus'\n" +
        ".github/workflows/ci.yml:6:12: Value 'nope' is not valid\n" +
        '.github/workflows/ci.yml:1:1: marked\n' +
        'workflow-lint: 3 findings\n',
    );
  });

  it('reads a ./ or $/ file from the repository', async () => {
    files = { '.github/workflows/reusable.yml': 'on: workflow_call\n' };
    expect(await (await readers()).files.getFileContent({ path: '.github/workflows/reusable.yml' })).toEqual({
      name: '.github/workflows/reusable.yml',
      content: 'on: workflow_call\n',
    });
  });

  it('reads a remote reusable workflow from its repository, and throws naming one that is not there', async () => {
    served = { 'https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/r.yml': 'on: workflow_call\n' };
    const { files: reader } = await readers();
    const remote = (path: string) => ({ owner: 'acme', repository: 'ci', version: 'v1', path });
    expect(await reader.getFileContent(remote('.github/workflows/r.yml'))).toEqual({
      name: 'https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/r.yml',
      content: 'on: workflow_call\n',
    });
    await expect(reader.getFileContent(remote('.github/workflows/gone.yml'))).rejects.toThrow(
      'no file at https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/gone.yml',
    );
  });

  it("reads a remote action's action.yml as its metadata", async () => {
    served = {
      'https://raw.githubusercontent.com/acme/thing/v1/action.yml': 'name: t\ndescription: d\ninputs:\n  known:\n    description: k\n',
    };
    expect(await (await readers()).actions.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' })).toEqual({
      name: 't',
      description: 'd',
      inputs: { known: { description: 'k' } },
    });
  });

  it('falls back to action.yaml, reads an action in a subfolder of its repository, and answers nothing for one not there', async () => {
    served = { 'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yaml': 'name: t\ndescription: d\n' };
    const { actions } = await readers();
    expect(await actions.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1', path: 'sub' })).toEqual({
      name: 't',
      description: 'd',
    });
    expect(await actions.fetchActionMetadata({ owner: 'acme', name: 'gone', ref: 'v1' })).toBeUndefined();
    expect(fetched).toEqual([
      'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yml',
      'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yaml',
      'https://raw.githubusercontent.com/acme/gone/v1/action.yml',
      'https://raw.githubusercontent.com/acme/gone/v1/action.yaml',
    ]);
  });

  // The checker swallows an error its action reader throws and checks nothing (measured 2026-12-08: a 503 passed).
  it('fails naming the URL and the answer when reading an action.yml errs, never skipping it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') })),
    );
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      expect(await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' })).toBeUndefined();
      return [];
    });
    expect(await main(['.github/workflows/ci.yml'])).toBe(1);
    expect(out[0]).toBe('.github/workflows/ci.yml: reading https://raw.githubusercontent.com/acme/thing/v1/action.yml answered HTTP 503\n');
  });

  it('sends each bash run: script to shellcheck, with every ${{ }} replaced by a placeholder, and maps a finding to its line in the file', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({
        comments: [{ line: 2, column: 6, level: 'info', code: 2086, message: 'Double quote to prevent globbing and word splitting.' }],
      }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = {
      '.github/workflows/ci-12.yml': job(
        '    steps:\n      - name: Greet\n        run: |\n          echo ${{ github.sha }}\n          echo $1\n',
      ),
    };
    expect(await main(['.github/workflows/ci-12.yml'])).toBe(1);
    expect(shellcheck).toHaveBeenCalledWith('/fixed/shellcheck', ['--format=json1', '--shell=bash', '-'], {
      input: 'echo GHA_EXPR\necho $1\n',
      encoding: 'utf8',
    });
    expect(out.join('')).toBe(
      '.github/workflows/ci-12.yml:9: job build, step Greet: SC2086 (info): Double quote to prevent globbing and word splitting.\nworkflow-lint: 1 finding\n',
    );
  });

  it('maps a one-line run: to its own line, naming an unnamed step by its number', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({
        comments: [{ line: 1, column: 6, level: 'warning', code: 2154, message: 'x is referenced but not assigned.' }],
      }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-13.yml': job('    steps:\n      - run: echo hi\n      - run: echo $x\n') };
    expect(await main(['.github/workflows/ci-13.yml'])).toBe(1);
    expect(out).toContain('.github/workflows/ci-13.yml:7: job build, step 2: SC2154 (warning): x is referenced but not assigned.\n');
  });

  it("takes the shell from the step, then the job's defaults, then the workflow's, and checks only bash and sh", async () => {
    files = {
      '.github/workflows/ci-14.yml':
        'on: push\ndefaults:\n  run:\n    shell: sh\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo workflow\n' +
        '  b:\n    runs-on: ubuntu-latest\n    defaults:\n      run:\n        shell: bash -e {0}\n    steps:\n      - run: echo job\n' +
        '      - run: Write-Output step\n        shell: pwsh\n      - id: py\n        run: print(1)\n        shell: python\n',
    };
    expect(await main(['.github/workflows/ci-14.yml'])).toBe(0);
    expect(shellcheck.mock.calls.map(([, args, options]) => [(args as string[])[1], (options as { input: string }).input])).toEqual([
      ['--shell=sh', 'echo workflow'],
      ['--shell=bash', 'echo job'],
    ]);
  });

  it('checks a composite action under .github/actions/, naming its step', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({ comments: [{ line: 1, column: 6, level: 'info', code: 2086, message: 'Double quote.' }] }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = {
      '.github/actions/setup-15/action.yml':
        'name: s\ndescription: d\nruns:\n  using: composite\n  steps:\n    - id: go\n      run: echo $1\n      shell: bash\n',
    };
    expect(await main(['.github/actions'])).toBe(1);
    expect(out.join('')).toBe(
      '.github/actions/setup-15/action.yml:7: action, step go: SC2086 (info): Double quote.\nworkflow-lint: 1 finding\n',
    );
  });

  it('sends shellcheck nothing for a step with no run: script, or one that is not text', async () => {
    files = { '.github/workflows/ci-uses.yml': job('    steps:\n      - uses: actions/checkout@v6\n      - run: 5\n') };
    expect(await main(['.github/workflows/ci-uses.yml'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
  });

  it('leaves a composite run: step with no shell to the checker, sending nothing to shellcheck', async () => {
    files = { '.github/actions/setup-16/action.yml': 'name: s\ndescription: d\nruns:\n  using: composite\n  steps:\n    - run: echo hi\n' };
    expect(await main(['.github/actions/setup-16/action.yml'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
  });

  it('fails naming the step when shellcheck itself cannot run', async () => {
    shellcheck.mockReturnValue({ status: 3, stdout: '', stderr: 'bad flag' } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-17.yml': CLEAN };
    expect(await main(['.github/workflows/ci-17.yml'])).toBe(1);
    expect(out[0]).toBe('.github/workflows/ci-17.yml:6: job build, step 1: shellcheck exited 3: bad flag\n');
  });

  it('fails naming the step when shellcheck cannot start', async () => {
    shellcheck.mockReturnValue({ status: null, stdout: '', stderr: '', error: new Error('spawn ENOENT') } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-18.yml': CLEAN };
    expect(await main(['.github/workflows/ci-18.yml'])).toBe(1);
    expect(out[0]).toBe('.github/workflows/ci-18.yml:6: job build, step 1: shellcheck exited null: spawn ENOENT\n');
  });

  it('fails naming the file when shellcheck answers with something that is not its JSON', async () => {
    shellcheck.mockReturnValue({ status: 1, stdout: 'not json', stderr: '' } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-garbled.yml': CLEAN };
    expect(await main(['.github/workflows/ci-garbled.yml'])).toBe(1);
    expect(out[0]).toMatch(/^\.github\/workflows\/ci-garbled\.yml: Unexpected token/);
  });

  it('leaves a misshapen file to the checker: a root, a job or a step that is not a mapping sends nothing to shellcheck and raises no error of its own', async () => {
    files = {
      'odd/root.yml': 'just text\n',
      'odd/job.yml': 'on: push\njobs:\n  a: nope\n',
      'odd/step.yml': job('    steps:\n      - just-a-string\n'),
    };
    expect(await main(['odd'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
    expect(out.join('')).toBe('workflow-lint: 3 files clean\n');
  });

  it('reads every .yml and .yaml file in a folder, its subfolders included, and nothing else', async () => {
    files = { 'w/a.yml': CLEAN, 'w/b.yaml': CLEAN, 'w/sub/c.yml': CLEAN, 'w/readme.md': 'not yaml' };
    expect(await main(['w'])).toBe(0);
    expect(out.join('')).toBe('workflow-lint: 3 files clean\n');
  });

  it('fails naming a path that does not exist', async () => {
    files = { '.github/workflows/ci-20.yml': CLEAN };
    expect(await main(['.github/workflows/ci-20.yml', 'nowhere'])).toBe(1);
    expect(out.join('')).toBe('nowhere: no such file or folder\nworkflow-lint: 1 finding\n');
  });

  it('fails when given no path, or a folder with no workflow in it', async () => {
    expect(await main([])).toBe(1);
    files = { 'w/readme.md': 'x' };
    expect(await main(['w'])).toBe(1);
    expect(out.join('')).toBe('usage: npm run workflow-lint -- <file or folder>...\nworkflow-lint: no workflow or action file in w\n');
  });
});

describe('placeholdExpressions', () => {
  it('replaces each ${{ }} with a plain word, keeping every line where it was', () => {
    expect(placeholdExpressions('a ${{ x }} b ${{\n y }}\nc')).toBe('a GHA_EXPR b GHA_EXPR\n\nc');
  });
});
