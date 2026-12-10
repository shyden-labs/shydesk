import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutYamlComments, withoutYamlQuotes, yamlBlock as topLevel } from './source-text.ts';

/**
 * Production is deployed only by hand from a release version tag, or as a
 * rollback to an earlier one, never by a merge to `main` (Shyden 2026-12-08,
 * shyden-labs/shydesk#375), and only through the `production` environment, whose
 * required reviewer is ShydenMcM (shyden-labs/shydesk#14 AC3).
 * Read from comment-stripped, quote-free text and compared exactly, so a widened
 * trigger or a second environment fails as surely as a missing one.
 */

const WORKFLOW = '.github/workflows/deploy-prod.yml';
const workflow = () => withoutYamlQuotes(withoutYamlComments(readFileSync(WORKFLOW, 'utf8')));
const jobs = () => topLevel(workflow(), 'jobs').split('\n');

describe('deploy-prod', () => {
  it('starts only by hand: no push, no pull request, no workflow_run, no schedule', () => {
    expect(topLevel(workflow(), 'on')).toBe(['on:', '  workflow_dispatch:'].join('\n'));
  });

  it('refuses, by name, any ref but a vX.Y.Z version tag before anything else runs', () => {
    const lines = jobs();
    const firstStep = lines.findIndex((line) => /^ {6}- /.test(line));
    const guard = lines
      .slice(
        firstStep,
        lines.findIndex((line, i) => i > firstStep && /^ {6}- /.test(line)),
      )
      .join('\n');
    expect(guard).toContain('[[ $GITHUB_REF =~ ^refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+$ ]]');
    expect(guard).toContain('::error title=Not a version tag::');
    expect(guard).toContain('exit 1');
  });

  it('refuses, by name, a tag whose commit is not on main, before installing anything', () => {
    const text = workflow();
    const check = text.indexOf('git merge-base --is-ancestor $GITHUB_SHA origin/main');
    expect(check).toBeGreaterThan(-1);
    expect(text).toContain('git fetch --no-tags origin main');
    expect(text).toContain('::error title=Tag not on main::');
    expect(check).toBeLessThan(text.indexOf('node scripts/npm-ci.ts'));
  });

  it('deploys exactly the tag it was started from: the checkout names no other ref', () => {
    expect(workflow()).not.toMatch(/^\s+ref:/m);
  });

  it('never cancels a running production deploy', () => {
    expect(topLevel(workflow(), 'concurrency')).toBe(['concurrency:', '  group: deploy-prod', '  cancel-in-progress: false'].join('\n'));
  });

  it('asks for a read-only token', () => {
    expect(topLevel(workflow(), 'permissions')).toBe(['permissions:', '  contents: read'].join('\n'));
  });

  it('has one job, deploy-prod, never skipped: a wrong ref fails the run rather than passing it by', () => {
    expect(jobs().filter((line) => /^ {2}\S/.test(line))).toEqual(['  deploy-prod:']);
    expect(jobs().filter((line) => /^ {4}if:/.test(line))).toEqual([]);
    expect(workflow()).not.toContain('refs/heads/main');
  });

  it('deploys from the production environment and no other', () => {
    expect(jobs().filter((line) => /^ {4}environment:/.test(line))).toEqual(['    environment: production']);
  });

  it('migrates and deploys the live Worker, never the dev one, refusing a missing secret', () => {
    const text = workflow();
    // `--env=""` names the top-level (live) Worker, so wrangler does not warn that no environment was chosen.
    // (The text is read with quotes removed, so `--env=""` reads as `--env=`.)
    expect(text).toContain('./node_modules/.bin/wrangler d1 migrations apply shydesk --remote --env=\n');
    expect(text).toMatch(/^ *\.\/node_modules\/\.bin\/wrangler deploy --env=$/m);
    expect(text).not.toMatch(/--env\s+dev/);
    expect(text).not.toContain('--dry-run');
    expect(text).toContain('::error title=No $name in the production environment::');
  });
});
