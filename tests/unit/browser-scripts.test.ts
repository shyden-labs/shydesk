import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { desktopProjects } from '@shyden-labs/playwright-devices/desktop';
import config from '../../playwright.config.ts';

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
});
