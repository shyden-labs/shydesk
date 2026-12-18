import { afterEach, describe, it, expect, vi } from 'vitest';
import { REFS_SUFFIX, main, refsTicket, titleProblem } from '../../scripts/pr-title.ts';

/**
 * The pull-request title rule (shyden-labs/repo-template#316): a ticket's pull request ends its title with
 * `(Refs #N)` or `(Refs owner/repo#N)`, which previews take their address from. Dependabot's pull requests
 * have no ticket and pass without it.
 */

describe('titleProblem', () => {
  it('accepts a title ending in a same-repository reference', () => {
    expect(titleProblem('feat: add x (Refs #12)', 'ShydenMcM')).toBeNull();
  });

  it('accepts a title ending in a full owner/repo reference', () => {
    expect(titleProblem('feat: add x (Refs shyden-labs/site#12)', 'ShydenMcM')).toBeNull();
  });

  it('refuses a title with no reference, and says how to fix it', () => {
    expect(titleProblem('feat: add x', 'ShydenMcM')).toContain('end the title with (Refs #N)');
  });

  it('refuses a reference that is not at the very end', () => {
    expect(titleProblem('feat: (Refs #12) add x', 'ShydenMcM')).not.toBeNull();
  });

  it("passes Dependabot's pull requests without a reference", () => {
    expect(titleProblem('chore(deps): bump x', 'dependabot[bot]')).toBeNull();
  });

  it('does not exempt a person whose name merely contains dependabot', () => {
    expect(titleProblem('chore: bump x', 'not-dependabot[bot]')).not.toBeNull();
  });
});

describe('refsTicket', () => {
  it('reads the last reference when a title has two', () => {
    expect(refsTicket('fix: y (Refs #3) (Refs #40)')).toBe(40);
  });

  it('reads the number from a full owner/repo reference', () => {
    expect(refsTicket('fix: y (Refs shyden-labs/site#7)')).toBe(7);
  });

  it('is null when the title has no reference', () => {
    expect(refsTicket('fix: y')).toBeNull();
  });
});

describe('REFS_SUFFIX', () => {
  it('does not match a reference with no number', () => {
    expect(REFS_SUFFIX.test('fix: y (Refs #)')).toBe(false);
  });
});

describe('main', () => {
  function run(env: Record<string, string | undefined>) {
    const errors: string[] = [];
    const code = main([], env, (line) => void errors.push(line));
    return { code, errors };
  }

  it('exits 0 and prints nothing for a good title', () => {
    expect(run({ TITLE: 'feat: x (Refs #1)', AUTHOR: 'ShydenMcM' })).toEqual({ code: 0, errors: [] });
  });

  it('exits 1 and prints the problem as a GitHub error for a bad title', () => {
    const { code, errors } = run({ TITLE: 'feat: x', AUTHOR: 'ShydenMcM' });
    expect(code).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^::error title=pull request title::.*end the title with \(Refs #N\)/);
  });

  it('treats a missing AUTHOR as nobody, so the rule still applies', () => {
    expect(run({ TITLE: 'chore(deps): bump x' }).code).toBe(1);
  });

  it('exits 1 naming the missing variable when TITLE is not set', () => {
    const { code, errors } = run({ AUTHOR: 'ShydenMcM' });
    expect(code).toBe(1);
    expect(errors[0]).toContain('TITLE');
  });

  describe('with its defaults', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it("reads the process's own environment and writes the problem to stderr, one line", () => {
      vi.stubEnv('TITLE', 'feat: x');
      vi.stubEnv('AUTHOR', 'ShydenMcM');
      const written: string[] = [];
      vi.spyOn(process.stderr, 'write').mockImplementation((text) => (written.push(String(text)), true));
      expect(main([])).toBe(1);
      expect(written).toHaveLength(1);
      expect(written[0]).toMatch(/^::error title=pull request title::.*\(Refs #N\).*\n$/);
    });
  });
});
