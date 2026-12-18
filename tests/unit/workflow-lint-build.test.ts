import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { build } from 'esbuild';
import { main } from '../../scripts/workflow-lint/build.ts';

// esbuild is stood in: a unit test starts no process, and esbuild runs its own binary.
vi.mock('esbuild', () => ({ build: vi.fn() }));
const esbuild = vi.mocked(build);

let out: string[] = [];
beforeEach(() => {
  out = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    out.push(String(text));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const answer = (warnings: string[]) =>
  ({ warnings: warnings.map((text) => ({ text })), errors: [] }) as unknown as Awaited<ReturnType<typeof build>>;

describe('the workflow checker bundle', () => {
  it('bundles the runner for node into the git-ignored dist folder, giving it a require for the CommonJS it carries', async () => {
    esbuild.mockResolvedValue(answer([]));
    expect(await main()).toBe(0);
    expect(esbuild).toHaveBeenCalledWith({
      entryPoints: ['scripts/workflow-lint/lint.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: 'scripts/workflow-lint/dist/lint.mjs',
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      logLevel: 'silent',
    });
    expect(out).toEqual([]);
  });

  it('fails on any warning, naming each (warnings are build failures)', async () => {
    esbuild.mockResolvedValue(answer(['one', 'two']));
    expect(await main()).toBe(1);
    expect(out.join('')).toBe('workflow-lint build: one\nworkflow-lint build: two\n');
  });
});
