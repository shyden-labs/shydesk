import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments } from './source-text.ts';
import { scanWithoutVerdict, swallowed, tokenGated } from './workflow-honesty.ts';

/**
 * A check is green only if it ran and passed (Shyden 2026-10-18: "don't pass
 * if it doesn't run"; issue shyden-labs/repo-template#27). No workflow swallows a failure, no step runs
 * only when the SonarCloud token is missing, and a scan is always followed by
 * the step that reads its verdict. Each form is planted below and watched red.
 */

const WORKFLOWS = '.github/workflows';
const files = readdirSync(WORKFLOWS)
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();
const read = (f: string) => readFileSync(`${WORKFLOWS}/${f}`, 'utf8');

describe('every workflow', () => {
  it('is judged', () => {
    expect(files).toEqual(['check-release-cut.yml', 'ci.yml', 'deploy-dev.yml', 'deploy-prod.yml', 'smoke.yml', 'sonarcloud.yml']);
  });

  // npx fetches the newest release when a package is not installed, so a typo or a lockfile change
  // could deploy an unreviewed version (SonarCloud githubactions:S8543; shyden-labs/shydesk#180).
  it.each(files)('%s runs installed tools from the lockfile, never through npx', (file) => {
    expect(withoutYamlComments(read(file)).match(/^.*\bnpx\s.*$/gm) ?? []).toEqual([]);
  });

  it.each(files)('%s swallows no failure and gates no step on the token', (file) => {
    expect([...swallowed(file, read(file)), ...tokenGated(file, read(file))]).toEqual([]);
  });
});

describe('sonarcloud.yml', () => {
  it('fails first when the token is missing, naming the key and where it is set', () => {
    expect(withoutPinnedShas(withoutYamlComments(read('sonarcloud.yml')))).toContain(
      [
        '      - name: The SonarCloud token is set',
        '        env:',
        '          SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}',
        '        run: |',
        '          if [ -z "$SONAR_TOKEN" ]; then',
        '            echo "::error title=SONAR_TOKEN is missing::Set SONAR_TOKEN as an Actions secret, and as a Dependabot secret for Dependabot pull requests (docs/sonarcloud.md)."',
        '            exit 1',
        '          fi',
        '      - uses: actions/checkout@<sha>',
      ].join('\n'),
    );
  });

  it('scans, then reads the verdict of that scan', () => {
    const text = read('sonarcloud.yml');
    expect({ scans: text.includes('SonarSource/sonarqube-scan-action@'), problems: scanWithoutVerdict('sonarcloud.yml', text) }).toEqual({
      scans: true,
      problems: [],
    });
  });

  // Issue shyden-labs/repo-template#164: without these, the scanner judged tests/ and the config files as
  // uncovered source, failing the coverage gate of a fully covered pull request.
  // With sonar.tests and no sonar.sources the scanner indexes the tests only and the gate reads no
  // product code (measured 2026-11-17: 0 source files, 132 test files on develop; shyden-labs/shydesk#178).
  it('scans the product code as sources and tests as tests, and judges coverage only on what the unit suite measures', () => {
    expect(read('sonarcloud.yml')).toContain(
      [
        '            -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info',
        '            -Dsonar.sources=.',
        '            -Dsonar.tests=tests',
        '            -Dsonar.exclusions=tests/**,coverage/**,node_modules/**',
        '            -Dsonar.coverage.exclusions=eslint.config.js,vitest.unit.config.ts,vitest.integration.config.ts,wdio.conf.ts',
      ].join('\n'),
    );
  });
});

describe('the checks', () => {
  it.each([
    ['|| true on a test command', '      - run: npm run test:coverage || true'],
    ['|| exit 0 on a scan', '        run: sonar-scanner || exit 0'],
    ['|| : on a step', '        run: npm test || :'],
    ['continue-on-error', '        continue-on-error: true'],
  ])('names %s', (_kind, line) => {
    expect(swallowed('w.yml', `steps:\n${line}\n`)).toEqual([`w.yml:2 swallows a failure: ${line.trim()}`]);
  });

  it('reads a comment naming || true as nothing', () => {
    expect(swallowed('w.yml', 'steps:\n  # never write || true here\n')).toEqual([]);
  });

  it('names a step that runs only on an empty token', () => {
    expect(tokenGated('w.yml', "steps:\n      - if: env.SONAR_TOKEN == ''\n        run: echo skipped\n")).toEqual([
      "w.yml:2 gates a step on the token: - if: env.SONAR_TOKEN == ''",
    ]);
  });

  it('names a scan with no verdict step after it', () => {
    expect(scanWithoutVerdict('w.yml', 'steps:\n      - uses: SonarSource/sonarqube-scan-action@abc\n')).toEqual([
      'w.yml scans, but no step after it runs scripts/sonar-verdict.ts',
    ]);
  });

  it('names a verdict step that comes before the scan', () => {
    expect(
      scanWithoutVerdict(
        'w.yml',
        'steps:\n      - run: node scripts/sonar-verdict.ts x\n      - uses: SonarSource/sonarqube-scan-action@abc\n',
      ),
    ).toEqual(['w.yml scans, but no step after it runs scripts/sonar-verdict.ts']);
  });

  it('passes a workflow that does not scan', () => {
    expect(scanWithoutVerdict('w.yml', 'steps:\n      - run: npm ci\n')).toEqual([]);
  });
});
