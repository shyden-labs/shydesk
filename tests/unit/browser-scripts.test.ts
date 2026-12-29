import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import config from '../../playwright.config.ts';
import { withoutYamlComments } from './source-text.ts';
import { jobsOf } from './workflow-honesty.ts';

/**
 * The browser suite's two commands (shyden-labs/shydesk#424). repo-template's `browsers` check runs one
 * npm script on one machine, so each machine has its own: Chromium, Chrome, Firefox and Edge on Linux, and
 * WebKit on macOS, where video plays through Apple's media player as in Safari (shyden-labs/shydesk#188).
 */

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

/** The browsers a script hands to the runner, none when it is not that runner. */
const browsersOf = (script: string): string[] => /^bash scripts\/browsers\.sh ([\w ]+)$/.exec(scripts[script] ?? '')?.[1]?.split(' ') ?? [];

describe("the browser check's commands", () => {
  it('test:browsers runs the four Linux browsers', () => {
    expect(browsersOf('test:browsers')).toEqual(['chromium', 'chrome', 'firefox', 'msedge']);
  });

  it('test:browsers:webkit runs WebKit alone', () => {
    expect(browsersOf('test:browsers:webkit')).toEqual(['webkit']);
  });

  it('between them they run every browser the suite has, each once', () => {
    const ran = [...browsersOf('test:browsers'), ...browsersOf('test:browsers:webkit')];
    expect(ran.toSorted()).toEqual(
      desktopProjects()
        .map((project) => project.name)
        .toSorted(),
    );
  });

  it("a failed test's pictures and traces go where the check keeps them", () => {
    expect(config.outputDir).toBe('test-results');
  });

  // The local ShyDesk's own log says what it answered, so a red suite names its cause (shyden-labs/shydesk#473).
  // The check keeps test-results/ when a run fails, so the script copies the log there on every exit.
  it("the local ShyDesk's log goes where the check keeps it, after a red suite too", () => {
    const script = readFileSync('scripts/browsers.sh', 'utf8');
    const trap = /^trap '([^']+)' EXIT$/m.exec(script);
    expect({
      trapBeforeRun: trap !== null && script.indexOf(trap[0]) < script.indexOf('./node_modules/.bin/playwright test'),
      copiesLog: /\bcp\b.*\.e2e-runs\/shydesk\.log test-results\//.test(trap?.[1] ?? ''),
    }).toEqual({ trapBeforeRun: true, copiesLog: true });
  });
});

describe("every pull request's browser checks", () => {
  const jobs = jobsOf(withoutYamlComments(readFileSync('.github/workflows/pull-request.yml', 'utf8')));
  const BROWSERS_CHECK = /^ {4}uses: shyden-labs\/repo-template\/\.github\/workflows\/browsers\.yml@[0-9a-f]{40}$/m;

  it("the Linux browsers run through the template's browsers check, on its own runner and script", () => {
    expect({ calls: BROWSERS_CHECK.test(jobs.browsers ?? ''), inputs: /^ {4}with:/m.test(jobs.browsers ?? '') }).toEqual({
      calls: true,
      inputs: false,
    });
  });

  // An Intel Mac: GitHub's Arm ones now and then fail to decode a video, so it went up unshrunk (shyden-labs/shydesk#420).
  it('WebKit runs through the same check on an Intel Mac', () => {
    const webkit = jobs.webkit ?? '';
    expect({
      calls: BROWSERS_CHECK.test(webkit),
      runner: /^ {6}runner: macos-26-intel$/m.test(webkit),
      script: /^ {6}script: test:browsers:webkit$/m.test(webkit),
    }).toEqual({ calls: true, runner: true, script: true });
  });

  it.each(['browsers', 'webkit'])('%s runs on every pull request and can only read the code', (id) => {
    const job = jobs[id] ?? 'no such job\n    if:';
    expect({ conditional: /^ {4}(if|needs):/m.test(job), permissions: /^ {4}permissions:\n((?: {6}.+\n)+)/m.exec(job)?.[1] }).toEqual({
      conditional: false,
      permissions: '      contents: read\n',
    });
  });
});

describe("the browser suite's own time limit", () => {
  it('stops the run after 15 minutes, inside browsers.yml step limit, so its reports are kept (shyden-labs/repo-template#500)', () => {
    expect(config.globalTimeout).toBe(15 * 60 * 1000);
  });
});
