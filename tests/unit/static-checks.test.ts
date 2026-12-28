import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { withoutCommentLines, withoutYamlComments, withoutYamlQuotes, yamlBlock } from './source-text.ts';

/**
 * The static checks (issue shyden-labs/repo-template#61): typecheck, lint and format-check run as
 * named steps of CI's required build-and-test job and before every push, with
 * no test suite in the hook. Every text is read with its comments stripped,
 * so a check left only in a comment does not count.
 */

const json = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const scripts = (json('package.json') as { scripts: Record<string, string> }).scripts;
const ci = withoutYamlQuotes(withoutYamlComments(readFileSync('.github/workflows/ci.yml', 'utf8')));

/** Each step of a job as its name and run line ('' where it has none). */
const steps = (job: string) =>
  job
    .split(/\n(?= {6}- )/)
    .slice(1)
    .map((step) => ({
      name: /^ {6}(?:- | {2})name: (.*)/m.exec(step)?.[1] ?? '',
      run: /^ {6}(?:- | {2})run: (.*)/m.exec(step)?.[1] ?? '',
    }));

describe('package.json', () => {
  it.each([
    ['typecheck', 'tsc --noEmit -p .'],
    ['lint', 'eslint --max-warnings 0 .'],
    ['format:check', 'prettier --check .'],
    ['format', 'prettier --write .'],
    ['prepare', 'git config core.hooksPath .githooks'],
  ])('runs %s as %s', (name, command) => {
    expect(scripts[name]).toBe(command);
  });
});

describe('ci.yml', () => {
  it('runs the audit, typecheck, lint and format check as named steps of build-and-test, after the install and before the unit suite', () => {
    expect(steps(yamlBlock(ci, 'build-and-test', '  '))).toEqual([
      { name: 'The default branch is develop', run: '|' },
      { name: '', run: '' },
      { name: '', run: '|' },
      { name: '', run: '' },
      { name: '', run: '' },
      { name: 'Refuse a merge commit that does not bring in main', run: 'node scripts/develop-history.ts $BEFORE $AFTER' },
      { name: 'The branch contains main', run: '|' },
      { name: '', run: 'node scripts/npm-ci.ts' },
      { name: 'Audit', run: 'node scripts/audit.ts' },
      { name: 'Typecheck', run: 'npm run typecheck' },
      { name: 'Lint', run: 'npm run lint' },
      { name: 'Format', run: 'npm run format:check' },
      { name: '', run: 'npm run test:unit' },
    ]);
  });
});

// Issue shyden-labs/shydesk#364, copying shyden-labs/repo-template#236 (Shyden 2026-12-06): every branch takes main in,
// and branch protection enforces it. build-and-test is a required check, so a pull request whose branch lacks main
// cannot merge.
describe('the branch contains main', () => {
  it('fails a pull request whose branch lacks origin/main, naming the fix', () => {
    expect(yamlBlock(ci, 'build-and-test', '  ')).toContain(
      withoutYamlQuotes(
        [
          '      - name: The branch contains main',
          "        if: ${{ github.event_name == 'pull_request' }}",
          '        env:',
          '          HEAD_SHA: ${{ github.event.pull_request.head.sha }}',
          '        run: |',
          '          git fetch --quiet origin main',
          '          if ! git merge-base --is-ancestor origin/main "$HEAD_SHA"; then',
          '            echo "::error title=The branch lacks main::Run git merge origin/main on this branch and push again; every branch takes main in (shyden-labs/shydesk#364)."',
          '            exit 1',
          '          fi',
        ].join('\n'),
      ),
    );
  });
});

describe('.githooks/pre-push', () => {
  // Issue shyden-labs/repo-template#65: the checks run on each pushed commit, in scripts/pre-push.ts (tested in pre-push.test.ts), never on the working tree.
  it('hands the push, stdin included, to the script that checks each pushed commit, and runs no test suite', () => {
    const commands = withoutCommentLines(readFileSync('.githooks/pre-push', 'utf8'))
      .split('\n')
      .filter((line) => line.trim() !== '');
    expect(commands.at(-1)).toBe('exec node scripts/pre-push.ts "$@"');
  });

  // Issue shyden-labs/shydesk#332, copying shyden-labs/repo-template#229 (Shyden 2026-11-29: "only 1 sessions should
  // have access to run these checks at a time ... we mustn't break or skip any checks"): on this Mac the checks wait in
  // the machine-wide queue first, unless the push already holds it; anywhere else the same checks run at once.
  // Issue shyden-labs/shydesk#364, copying shyden-labs/repo-template#236 (Shyden 2026-12-06): every branch takes main in
  // itself, by a merge, never a rebase, before the queue and before any check.
  it('first merges origin/main into a branch that lacks it and stops for the push again, then waits in the machine-wide queue when this Mac has one and the push does not already hold it, then runs the same checks', () => {
    const commands = withoutCommentLines(readFileSync('.githooks/pre-push', 'utf8'))
      .split('\n')
      .filter((line) => line.trim() !== '');
    expect(commands).toEqual([
      'set -euo pipefail',
      'git fetch --quiet origin main',
      'if ! git merge-base --is-ancestor origin/main HEAD; then',
      '  if ! git merge --no-edit origin/main; then',
      '    echo "pre-push: merging origin/main into this branch stopped (git names why above). Resolve it, commit, then push again; nothing was pushed and no check has run." >&2',
      '    exit 1',
      '  fi',
      '  echo "pre-push: merged origin/main into this branch as $(git rev-parse --short HEAD). Push again so every check runs on it; nothing was pushed." >&2',
      '  exit 1',
      'fi',
      'lock="$HOME/.claude/scripts/test-lock.zsh"',
      'if [ -z "${TEST_LOCK_HELD:-}" ] && [ -f "$lock" ]; then',
      '  exec zsh -f -c \'source "$1" heavy "pre-push ${PWD:t}" terminal || exit $?; shift; exec node scripts/pre-push.ts "$@"\' zsh "$lock" "$@"',
      'fi',
      'exec node scripts/pre-push.ts "$@"',
    ]);
  });

  // Every git hook ShyDesk has waits the same way (shyden-labs/shydesk#332): a new hook without the queue fails here.
  it('is the only git hook, so no hook runs its checks outside the queue', () => {
    expect(readdirSync('.githooks')).toEqual(['pre-push']);
  });

  it('is executable, so git runs it', () => {
    expect(statSync('.githooks/pre-push').mode & 0o111).toBe(0o111);
  });
});

describe('tsconfig.json', () => {
  it('checks every .ts and .js file under the strict settings, emitting nothing', () => {
    const { compilerOptions: o, include } = json('tsconfig.json') as { compilerOptions: Record<string, unknown>; include: string[] };
    expect({
      include,
      strict: o.strict,
      noUncheckedIndexedAccess: o.noUncheckedIndexedAccess,
      exactOptionalPropertyTypes: o.exactOptionalPropertyTypes,
      checkJs: o.checkJs,
      noEmit: o.noEmit,
      erasableSyntaxOnly: o.erasableSyntaxOnly,
      module: o.module,
    }).toEqual({
      include: ['**/*.ts', '**/*.js'],
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: true,
      checkJs: true,
      noEmit: true,
      erasableSyntaxOnly: true,
      module: 'nodenext',
    });
  });
});

describe('the format settings', () => {
  it('come from the shared package, with no settings file of their own (shyden-labs/shydesk#455)', () => {
    expect((json('package.json') as { prettier?: unknown }).prettier).toBe('@shyden-labs/eslint-config/prettier');
    expect(existsSync('.prettierrc.json')).toBe(false);
  });
});
