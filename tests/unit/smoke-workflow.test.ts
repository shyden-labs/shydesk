import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { parsePlan, type Plan } from '../../scripts/smoke.ts';
import { withoutPinnedShas, withoutYamlComments, withoutYamlQuotes, yamlBlock } from './source-text.ts';
import { jobsOf } from './workflow-honesty.ts';

/**
 * The after-deploy smoke's workflow (shyden-labs/repo-template#243; Shyden 2026-11-30: "the
 * smoke test happens after the deploy is completed to ensure that it is healthy"). Every deploy
 * calls .github/workflows/smoke.yml as its last job, so a failed smoke fails the deploy run;
 * deploy-dev.yml is the first. Read from comment-stripped, quote-free text, so a comment cannot
 * stand in for a line.
 */

const WORKFLOWS = '.github/workflows';
const read = (file: string) => withoutYamlQuotes(withoutYamlComments(withoutPinnedShas(readFileSync(`${WORKFLOWS}/${file}`, 'utf8'))));
const smokeJob = () => jobsOf(read('smoke.yml')).smoke ?? '';
/** A job's steps, each as its own text. */
const stepsOf = (job: string): string[] => job.split(/^(?= {6}- )/m).slice(1);
const steps = () => stepsOf(smokeJob());
const stepNamed = (name: string) => (steps().find((step) => step.includes(`name: ${name}\n`)) ?? '').trimEnd();

describe('smoke.yml', () => {
  // A called workflow reads a secret only when it declares it and its caller passes it; an undeclared one
  // arrives as an empty string with no error (shyden-labs/repo-template#252). Optional: the rehearsal has none.
  it('runs only when a deploy calls it, with the environment, the address it deployed, whether it rehearses, and the two pass secrets', () => {
    expect(yamlBlock(read('smoke.yml'), 'on')).toBe(
      [
        'on:',
        '  workflow_call:',
        '    inputs:',
        '      environment:',
        '        type: string',
        '        required: true',
        '      address:',
        '        type: string',
        '        default: ',
        '      rehearsal:',
        '        type: boolean',
        '        default: false',
        '    secrets:',
        '      DEV_PASS_CLIENT_ID:',
        '        required: false',
        '      DEV_PASS_CLIENT_SECRET:',
        '        required: false',
      ].join('\n'),
    );
  });

  it('has one job, smoke, in the environment it was given, with a time limit and no key that could pass a failure', () => {
    const job = smokeJob();
    expect(Object.keys(jobsOf(read('smoke.yml')))).toEqual(['smoke']);
    expect(
      job
        .split('\n')
        .filter((line) => /^ {4}\S/.test(line))
        .map((line) => line.trim()),
    ).toEqual(['permissions:', 'runs-on: ubuntu-26.04', 'timeout-minutes: 15', 'environment: ${{ inputs.environment }}', 'steps:']);
  });

  it('runs its steps in order: Node, the pass, the install, the browser, the rehearsal site, the checks', () => {
    expect(steps().map((step) => step.split('\n')[0]?.trim())).toEqual([
      '- uses: actions/checkout@<sha>',
      '- id: node',
      '- name: Download Node',
      '- uses: actions/setup-node@<sha>',
      '- name: Mint the DEV pass',
      '- name: Install',
      '- name: Install the browser',
      '- name: Serve the rehearsal site',
      '- name: Check the deployed environment is healthy',
    ]);
  });

  // The service token is long-lived and opens every product's DEV, so it is read only by the
  // pass step, which imports nothing installed, before any dependency is installed (the
  // shyden-labs/repo-template#193 rule). The checks hold only the 1-hour pass.
  it('gives the service token to the pass step alone, which runs before anything is installed', () => {
    const holding = steps().filter((step) => step.includes('secrets.'));
    expect(holding.map((step) => step.trimEnd())).toEqual([stepNamed('Mint the DEV pass')]);
    // The pass reaches the checks step alone, never the installs' environment.
    expect(
      steps()
        .filter((step) => step.includes('steps.pass.outputs'))
        .map((step) => step.trimEnd()),
    ).toEqual([stepNamed('Check the deployed environment is healthy')]);
    expect(stepNamed('Mint the DEV pass')).toBe(
      [
        '      - name: Mint the DEV pass',
        '        id: pass',
        '        timeout-minutes: 2',
        '        env:',
        '          SMOKE_ADDRESS: ${{ inputs.rehearsal && http://127.0.0.1:8080 || inputs.address }}',
        '          DEV_PASS_SIGNIN: ${{ vars.DEV_PASS_SIGNIN }}',
        '          DEV_PASS_CLIENT_ID: ${{ secrets.DEV_PASS_CLIENT_ID }}',
        '          DEV_PASS_CLIENT_SECRET: ${{ secrets.DEV_PASS_CLIENT_SECRET }}',
        '        run: node scripts/smoke-pass.ts',
      ].join('\n'),
    );
  });

  it('downloads Node, the packages and the browser fresh, each under its own time limit', () => {
    expect(steps().filter((step) => /\n {8}timeout-minutes: (5|10|12)\n/.test(step))).toHaveLength(5);
    expect(stepNamed('Install')).toBe(
      ['      - name: Install', '        timeout-minutes: 10', '        run: node scripts/npm-ci.ts'].join('\n'),
    );
    expect(stepNamed('Install the browser')).toBe(
      [
        '      - name: Install the browser',
        '        timeout-minutes: 12',
        '        env:',
        '          BROWSERS: chromium',
        '          INSTALL_FLAGS: --only-shell',
        '        run: bash scripts/install-browsers.sh',
      ].join('\n'),
    );
  });

  it('runs the checks against the address deployed, or the rehearsal site, holding the pass and no secret', () => {
    expect(stepNamed('Check the deployed environment is healthy')).toBe(
      [
        '      - name: Check the deployed environment is healthy',
        '        timeout-minutes: 5',
        '        env:',
        '          SMOKE_ADDRESS: ${{ inputs.rehearsal && http://127.0.0.1:8080 || inputs.address }}',
        '          SMOKE_CHECKS: ${{ inputs.rehearsal && tests/fixtures/smoke-site/smoke-checks.json || smoke-checks.json }}',
        '          DEV_PASS: ${{ steps.pass.outputs.pass }}',
        '        run: node scripts/smoke.ts',
      ].join('\n'),
    );
  });

  it('serves the rehearsal site on 127.0.0.1 only when rehearsing, failing by name if it does not come up', () => {
    const step = stepNamed('Serve the rehearsal site');
    expect(step.split('\n').slice(0, 3)).toEqual([
      '      - name: Serve the rehearsal site',
      '        if: ${{ inputs.rehearsal }}',
      '        run: |',
    ]);
    expect(step).toContain('python3 -m http.server 8080 --bind 127.0.0.1 --directory tests/fixtures/smoke-site');
    expect(step).toContain('::error title=Rehearsal site did not start::');
  });
});

describe('the rehearsal site', () => {
  const plan = parsePlan(readFileSync('tests/fixtures/smoke-site/smoke-checks.json', 'utf8'), 'smoke-checks.json') as Plan;

  it('declares a check of every kind', () => {
    expect(plan.checks.map((check) => check.kind)).toEqual(['page', 'signin', 'ready']);
  });

  it('holds each page its checks name', () => {
    const files = readdirSync('tests/fixtures/smoke-site', { recursive: true }).map(String).sort();
    expect(files).toEqual(['index.html', 'sign-in', 'sign-in/index.html', 'smoke-checks.json']);
  });

  it('reaches its ready text only after the page has loaded, so the check proves it waits', () => {
    const page = readFileSync('tests/fixtures/smoke-site/index.html', 'utf8');
    expect(page).toContain('<p role="status" aria-label="Support status">Starting</p>');
    expect(page).toMatch(/setTimeout\(\(\) => \{\s*document\.querySelector\('\[role=status\]'\)\.textContent = 'Ready';\s*\}, 1000\);/);
  });
});

describe('deploy-dev.yml', () => {
  const jobs = () => jobsOf(read('deploy-dev.yml'));

  it('runs the smoke as its last job, after the deploy, against the address the deploy wrote, passing the two pass secrets by name, never inherit', () => {
    expect(Object.keys(jobs())).toEqual(['deploy-dev', 'smoke-dev']);
    expect(jobs()['smoke-dev']?.trimEnd()).toBe(
      [
        '  smoke-dev:',
        '    needs: deploy-dev',
        '    permissions:',
        '      contents: read',
        '    uses: ./.github/workflows/smoke.yml',
        '    with:',
        '      environment: ${{ github.event_name == pull_request && dev-rehearsal || dev }}',
        '      address: ${{ needs.deploy-dev.outputs.address }}',
        '      rehearsal: ${{ github.event_name == pull_request }}',
        '    secrets:',
        '      DEV_PASS_CLIENT_ID: ${{ secrets.DEV_PASS_CLIENT_ID }}',
        '      DEV_PASS_CLIENT_SECRET: ${{ secrets.DEV_PASS_CLIENT_SECRET }}',
      ].join('\n'),
    );
  });

  // ShyDesk (shyden-labs/shydesk#340): the dev Worker stays up between deploys, so its address is
  // written on every run, after the Worker's deploy step, and the smoke checks it whether or not
  // this run changed the Worker.
  it('hands the smoke the dev Worker address its address step wrote, after the Worker deploy', () => {
    expect(yamlBlock(jobs()['deploy-dev'] ?? '', 'outputs', '    ')).toBe(
      ['    outputs:', '      address: ${{ steps.address.outputs.address }}'].join('\n'),
    );
    const job = jobs()['deploy-dev'] ?? '';
    const address = job.indexOf('      - name: Name the dev Worker address for the after-deploy check\n        id: address\n');
    expect(address).toBeGreaterThan(job.indexOf('      - name: Deploy the Worker to dev\n'));
    // Read quote-free, as every line here is.
    expect(job.slice(address)).toContain('echo address=https://shydesk.shydesk-non-prod.workers.dev >> $GITHUB_OUTPUT');
  });
});

describe("ShyDesk's checks", () => {
  const plan = () => parsePlan(readFileSync('smoke-checks.json', 'utf8'), 'smoke-checks.json') as Plan;

  it('checks the dev Worker answers /health with ok, and serves the support piece at /embed.js', () => {
    expect(plan().checks).toEqual([
      { name: 'health', kind: 'page', path: '/health', marker: '{"ok":true}' },
      { name: 'support piece', kind: 'page', path: '/embed.js', marker: "customElements.define('shydesk-support'" },
    ]);
  });

  it('keeps the whole smoke under a minute', () => {
    expect(plan().ceilingSeconds).toBeLessThanOrEqual(60);
  });
});

// Shyden 2026-11-30: a smoke runs after a deploy, never before a merge, so nothing pre-merge
// carries the name (shyden-labs/repo-template#243 AC4).
describe('nothing before a merge is named smoke', () => {
  const workflows = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f) && f !== 'smoke.yml');

  // The after-deploy jobs: deploy-dev's calls smoke.yml; deploy-prod's runs the same checks as
  // its last steps, after the deploy (shyden-labs/shydesk#460).
  const afterDeploy = new Set(['deploy-dev.yml smoke-dev', 'deploy-prod.yml deploy-prod']);

  it.each(workflows)('%s uses the word only in a job that smokes after its deploy', (file) => {
    const jobs = jobsOf(read(file));
    const named = Object.entries(jobs)
      .filter(([id, job]) => !afterDeploy.has(`${file} ${id}`) && /smoke/i.test(job))
      .map(([id]) => id);
    const outside = read(file).split(/^jobs:$/m)[0] ?? '';
    expect({ jobs: named, outside: /smoke/i.test(outside) }).toEqual({ jobs: [], outside: false });
  });

  it('names no package script smoke', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(Object.entries(scripts).filter((entry) => /smoke/i.test(entry.join(' ')))).toEqual([]);
  });

  it('names no script smoke but the after-deploy step and its parts', () => {
    expect(readdirSync('scripts').filter((f) => /smoke/i.test(f))).toEqual(['smoke-browser.ts', 'smoke-pass.ts', 'smoke.ts']);
  });

  it('runs no smoke in a git hook', () => {
    expect(readdirSync('.githooks').filter((f) => /smoke/i.test(readFileSync(`.githooks/${f}`, 'utf8')))).toEqual([]);
  });
});

// shyden-labs/repo-template#243 AC5: what the smoke is, when it runs, how a project declares its checks.
describe('the docs', () => {
  const readme = readFileSync('README.md', 'utf8').replaceAll(/\s+/g, ' ');
  // ShyDesk keeps its release process in the README (no docs/release-process.md).
  const page = readme;

  it('README has an "After each deploy" section naming the checks file, each kind and the ceiling', () => {
    const section = readme.split('## After each deploy ')[1]?.split(' ## ')[0] ?? '';
    expect(
      ['smoke-checks.json', '`page`', '`signin`', '`ready`', 'ceilingSeconds', 'no retry', 'DEV_PASS_CLIENT_ID'].filter(
        (term) => !section.includes(term),
      ),
    ).toEqual([]);
  });

  it('the release process says the smoke runs after the DEV and production deploys and fails them', () => {
    expect(page).toContain(
      'When a deploy finishes, the smoke checks the environment it deployed (DEV or production) is healthy, and a failed smoke fails the deploy run.',
    );
    expect(page).toContain(
      '`deploy-prod.yml` runs the same checks (`scripts/smoke.ts`, `smoke-checks.json`) as its last steps, after the deploy',
    );
  });
});
