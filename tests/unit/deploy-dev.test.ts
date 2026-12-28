import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutYamlComments, withoutYamlQuotes, yamlBlock as topLevel, withoutActionVersions } from './source-text.ts';

/**
 * A merge into `develop` deploys to dev by a workflow trigger (shyden-labs/repo-template#12; operator
 * 2026-10-14). Read from comment-stripped, quote-free text, so a comment
 * describing the trigger cannot stand in for it, and compared exactly, so a
 * widened trigger fails as surely as a missing one.
 */

/** Non-Prod's database, as cloudflare.config.ts gives it for `dev`: cf takes a database by its id alone. */
const DEV_DATABASE = '482eef16-a848-488a-a1fa-e859031aabd1';
const WORKFLOW = '.github/workflows/deploy-dev.yml';
const workflow = () => withoutYamlQuotes(withoutYamlComments(readFileSync(WORKFLOW, 'utf8')));

describe('deploy-dev', () => {
  it('runs on every push to develop or main, on every pull request as a rehearsal, and otherwise only by hand', () => {
    expect(topLevel(workflow(), 'on')).toBe(
      ['on:', '  push:', '    branches: [develop, main]', '  pull_request:', '  workflow_dispatch:'].join('\n'),
    );
  });

  // A newer pending run in a group cancels the older pending one, and a
  // cancelled step reads as unrun (shyden-labs/repo-template#35), so a rehearsal never shares develop's group.
  it('queues a deploy behind the running one, and rehearses each pull request in its own group', () => {
    expect(topLevel(workflow(), 'concurrency')).toBe(
      [
        'concurrency:',
        '  group: ${{ github.event_name == pull_request && format(deploy-dev-rehearsal-{0}, github.event.pull_request.number) || deploy-dev }}',
        '  cancel-in-progress: false',
      ].join('\n'),
    );
  });

  // A pull request's automatic run rehearses with no credential; every branch may still deploy dev by a
  // hand-started run (shyden-labs/shydesk#136). Forks get no secrets on pull_request.
  it('deploys from the dev environment, and rehearses in dev-rehearsal, which holds no credential', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    expect(jobs).toContain('    environment: ${{ github.event_name == pull_request && dev-rehearsal || dev }}');
    expect(jobs.filter((line) => /^ {4}environment:/.test(line))).toHaveLength(1);
  });

  // A later push to a pull request has a `before` (its previous push), so the base is chosen
  // by event, never by `before` alone: the rehearsal judges every file the pull request changes
  // (shyden-labs/shydesk#210).
  it('lists what a pull request changes against its base, on every push to it', () => {
    expect(topLevel(workflow(), 'jobs').split('\n')).toContain(
      '          BEFORE: ${{ github.event_name == pull_request && github.event.pull_request.base.sha || github.event.before }}',
    );
  });

  // The template hosts nothing, so its own develop skips the deploy (shyden-labs/repo-template#43,
  // Shyden 2026-10-27), and a repository made from it, under any other name,
  // runs it. The template's pull requests still rehearse (shyden-labs/repo-template#121, Shyden
  // 2026-10-28), so the rehearsal is proved before a project copies it. One
  // job only: the pull request rehearsal is this same job (shyden-labs/repo-template#35 AC3), so the
  // condition covers it and its steps cannot drift from the deploy.
  // Then the after-deploy smoke, pinned in tests/unit/smoke-workflow.test.ts (shyden-labs/shydesk#340).
  it('has the deploy-dev job, skipped in the template itself except to rehearse a pull request, then smoke-dev', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    expect(jobs.filter((line) => /^ {2}\S/.test(line))).toEqual(['  deploy-dev:', '  smoke-dev:']);
    expect(jobs.filter((line) => /^ {4}if:/.test(line))).toEqual([
      '    if: ${{ github.repository != shyden-labs/repo-template || github.event_name == pull_request }}',
    ]);
  });

  // No other job key may skip it or pass it on failure (`continue-on-error`).
  // outputs hands the smoke the dev Worker's address (shyden-labs/shydesk#340).
  it('gives the deploy job no key but its condition, runner, environment, outputs and steps', () => {
    const keys = (topLevel(workflow(), 'jobs').split(/^ {2}smoke-dev:$/m)[0] ?? '')
      .split('\n')
      .filter((line) => /^ {4}\S/.test(line))
      .map((line) => line.trim().split(':')[0]);
    expect(keys).toEqual(['if', 'runs-on', 'environment', 'outputs', 'steps']);
  });

  // The verdict step fails naming any path no deploy area covers, and
  // pipefail keeps tee from hiding that failure (shyden-labs/shydesk#14).
  it('runs the deploy verdict script on the changed files, failing when it fails', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    const step = jobs.indexOf('      - name: Decide which areas deploy');
    const next = jobs.indexOf('      - name: Deploy the Worker to dev');
    expect(jobs.slice(step, next).filter((line) => line.trim() !== '')).toEqual([
      '      - name: Decide which areas deploy',
      '        id: areas',
      '        run: |',
      '          set -o pipefail',
      '          node scripts/deploy-dev.ts changed-files.txt $GITHUB_OUTPUT | tee -a $GITHUB_STEP_SUMMARY',
    ]);
  });

  // A pull request builds the Worker with no credential; develop deploys with
  // the dev environment's token and fails, naming it, when a secret is missing.
  // The schema goes first, so the new Worker never reads a table not there yet (shyden-labs/shydesk#15).
  // FIRST_ADMIN_EMAIL is a person's email in a public repo, so it lives as a dev environment secret and is put on
  // the Worker as a Worker secret on each deploy (shyden-labs/shydesk#81).
  // TURNSTILE_SECRET is Cloudflare's public always-pass test secret on dev (shyden-labs/shydesk#251).
  // The three go up as one patch, which leaves every secret it does not name (SMTP_LOGINS) as it was (shyden-labs/shydesk#386).
  it('builds the Worker on a pull request and migrates and deploys it from develop, refusing a missing secret', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    const step = jobs.indexOf('      - name: Deploy the Worker to dev');
    const address = jobs.indexOf('      - name: Name the dev Worker address for the after-deploy check');
    expect(address).toBeGreaterThan(step);
    expect(jobs.slice(step, address).filter((line) => line.trim() !== '')).toEqual([
      '      - name: Deploy the Worker to dev',
      '        if: ${{ steps.areas.outputs.worker == true }}',
      '        env:',
      '          DEPLOY_REHEARSAL: ${{ github.event_name == pull_request }}',
      '          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}',
      '          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
      '          FIRST_ADMIN_EMAIL: ${{ secrets.FIRST_ADMIN_EMAIL }}',
      '          TICKET_TOKEN_KEY: ${{ secrets.TICKET_TOKEN_KEY }}',
      '          TURNSTILE_SECRET: 1x0000000000000000000000000000000AA',
      '          CF_SEND_TELEMETRY: false',
      '        run: |',
      '          node scripts/npm-ci.ts',
      '          node scripts/build-api-docs.ts',
      '          if [ $DEPLOY_REHEARSAL = true ]; then',
      '            ./node_modules/.bin/cf deploy --mode dev --dry-run',
      '            (cd demo-host && ../node_modules/.bin/cf deploy public --dry-run)',
      '            exit 0',
      '          fi',
      '          for name in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID FIRST_ADMIN_EMAIL TICKET_TOKEN_KEY; do',
      '            if [ -z ${!name} ]; then',
      '              echo ::error title=No $name in the dev environment::Add it to the dev environment before the Worker can deploy.',
      '              exit 1',
      '            fi',
      '          done',
      `          ./node_modules/.bin/cf d1 migrations apply ${DEV_DATABASE} --mode dev`,
      '          ./node_modules/.bin/cf deploy --mode dev',
      '          secrets=$(jq -n {secrets: ($ENV | {FIRST_ADMIN_EMAIL, TICKET_TOKEN_KEY, TURNSTILE_SECRET} | with_entries(.value = {name: .key, type: secret_text, text: .value}))})',
      '          ./node_modules/.bin/cf workers secrets bulk-edit --mode dev --worker shydesk --body $secrets',
      `          ./node_modules/.bin/cf d1 raw ${DEV_DATABASE} --mode dev --sql=$(cat demo-host/seed.sql)`,
      '          (cd demo-host && ../node_modules/.bin/cf deploy public)',
    ]);
  });

  it('sets up the exact Node before running the script', () => {
    const jobs = topLevel(workflow(), 'jobs');
    expect(withoutActionVersions(jobs)).toContain('      - uses: actions/setup-node@<version>');
    expect(jobs.indexOf('actions/setup-node')).toBeLessThan(jobs.indexOf('node scripts/deploy-dev.ts'));
  });
});
