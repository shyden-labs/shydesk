import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments } from './source-text.ts';

/**
 * Which machine runs each desktop browser (shyden-labs/shydesk#188). On Linux, Playwright's WebKit
 * plays video through GStreamer, which now and then refuses a blob: video; real macOS Safari played
 * it 40 times of 40. Shyden ruled on 29 Nov 2026 that WebKit runs on macOS, with Apple's media player
 * as in Safari. Chromium, Chrome, Firefox and Edge stay on Linux. e2e-playwright, the check develop
 * requires, then reads both machines' files and fails unless all five ran the same tests and assertions
 * and both suites passed.
 */

const ci = withoutYamlComments(withoutPinnedShas(readFileSync('.github/workflows/ci.yml', 'utf8')));

/** A ci.yml job's own text, found by its id. */
function job(id: string): string {
  const jobs = (ci.split(/^jobs:\n/m)[1] ?? '').split(/^(?= {2}[\w-]+:\n)/m);
  return jobs.find((text) => text.startsWith(`  ${id}:\n`)) ?? '';
}

/** Every command a job runs, folded onto one line so a command wrapped over lines reads whole. */
function commands(id: string): string {
  return job(id)
    .split('\n')
    .filter((line) => /^ {8}run: | {10}\S/.test(line))
    .map((line) => line.trim().replace(/^run: (>-)?/, ''))
    .join(' ');
}

/**
 * Whether a job's named step installs exactly these browsers through scripts/install-browsers.sh, which tries a
 * failed download again (shyden-labs/shydesk#527).
 */
function throughScript(id: string, name: string, browsers: string): boolean {
  return new RegExp(
    String.raw`\n {6}- name: ${name}\n(?: {8}\S[^\n]*\n)*? {8}env:\n {10}BROWSERS: ${browsers}\n {8}run: bash scripts/install-browsers\.sh\n`,
  ).test(job(id));
}

/** The condition that runs a step after a red suite too, but only once the list step has made its folder. */
const ONCE_LISTED = "\n        if: ${{ always() && steps.list.outcome == 'success' }}\n";

describe('desktop browsers by machine', () => {
  it('Linux installs and runs chromium, chrome, firefox and msedge, and never webkit', () => {
    expect({
      runsOn: /^ {4}runs-on: ubuntu-26\.04$/m.test(job('e2e-linux')),
      installs: throughScript('e2e-linux', 'Install the Linux desktop browsers', 'chromium chrome firefox msedge'),
      runs: commands('e2e-linux').includes('npm run test:e2e:pw -- --project chromium --project chrome --project firefox --project msedge'),
      webkit: job('e2e-linux').includes('webkit'),
    }).toEqual({ runsOn: true, installs: true, runs: true, webkit: false });
  });

  it('macOS installs and runs webkit, and no other browser', () => {
    expect({
      runsOn: /^ {4}runs-on: macos-26-intel$/m.test(job('e2e-webkit-macos')),
      installs: throughScript('e2e-webkit-macos', 'Install WebKit', 'webkit'),
      runs: commands('e2e-webkit-macos').includes('npm run test:e2e:pw -- --project webkit'),
      others: /chromium|chrome|firefox|msedge/.test(job('e2e-webkit-macos')),
    }).toEqual({ runsOn: true, installs: true, runs: true, others: false });
  });

  it.each([
    ['e2e-linux', 'e2e-linux'],
    ['e2e-webkit-macos', 'e2e-webkit'],
  ])('%s keeps its list, report and assertions as %s, after a red suite too, once the list is written', (id, artifact) => {
    const upload =
      job(id)
        .split(/^(?= {6}- )/m)
        .find((step) => step.includes('actions/upload-artifact@<sha>')) ?? '';
    expect({
      listed: /\n {6}- name: List the tests [^\n]+\n {8}id: list\n/.test(job(id)),
      always: upload.includes(ONCE_LISTED),
      name: upload.includes(`\n          name: ${artifact}\n`),
      missing: upload.includes('\n          if-no-files-found: error\n'),
    }).toEqual({ listed: true, always: true, name: true, missing: true });
  });

  it('e2e-playwright waits for both machines and runs whatever they ended with', () => {
    expect({
      needs: /^ {4}needs: \[e2e-linux, e2e-webkit-macos\]$/m.test(job('e2e-playwright')),
      always: /^ {4}if: always\(\)$/m.test(job('e2e-playwright')),
    }).toEqual({ needs: true, always: true });
  });

  it('e2e-playwright checks all five browsers over both machines files', () => {
    expect(commands('e2e-playwright')).toContain(
      [
        'one-suite --group desktop=chromium,chrome,firefox,webkit,msedge',
        '--list e2e-linux/playwright-list.json --list e2e-webkit/playwright-list.json',
        '--report e2e-linux/playwright-report.json --report e2e-webkit/playwright-report.json',
        '--assertions e2e-linux/assertions.json --assertions e2e-webkit/assertions.json',
      ].join(' '),
    );
  });

  // A check is green only if it ran and passed (global rule 2026-10-18): the step that reads both machines'
  // results always runs and passes only on two successes, never by being skipped.
  // The local ShyDesk's own log says what it answered, so a red suite names its cause (shyden-labs/shydesk#473).
  it.each([
    ['e2e-linux', 'e2e-linux'],
    ['e2e-webkit-macos', 'e2e-webkit'],
  ])("%s keeps the local ShyDesk's log in %s, after a red suite too, once the list is written", (id, artifact) => {
    const keep =
      job(id)
        .split(/^(?= {6}- )/m)
        .find((step) => step.startsWith('      - name: Keep the report and assertions beside the list\n')) ?? '';
    expect({
      always: keep.includes(ONCE_LISTED),
      log: keep.includes(`.e2e-runs/shydesk.log "$RUNNER_TEMP/${artifact}/"`),
    }).toEqual({ always: true, log: true });
  });

  it('e2e-playwright fails when either machine did not pass, in a step that always runs', () => {
    expect(job('e2e-playwright')).toContain(
      [
        "      - name: Both machines' suites passed",
        '        env:',
        '          LINUX: ${{ needs.e2e-linux.result }}',
        '          WEBKIT: ${{ needs.e2e-webkit-macos.result }}',
        '        run: |',
        '          echo "e2e-linux ended $LINUX; e2e-webkit-macos ended $WEBKIT"',
        '          test "$LINUX" = success && test "$WEBKIT" = success',
      ].join('\n'),
    );
    expect(job('e2e-playwright')).not.toContain('if: needs.');
  });
});
