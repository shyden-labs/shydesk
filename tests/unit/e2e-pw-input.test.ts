import { describe, expect, it } from 'vitest';
import type { Page } from '@playwright/test';
import { keepFileChoosersIntercepted, pickFile } from '../e2e-pw/harness/input.ts';

// Issue shyden-labs/shydesk#327: Playwright turns a page's file-chooser interception on when the
// page gains its first 'filechooser' listener and off when it loses its last, without waiting for
// the browser. A pickFile that subscribed per pick switched it off after one pick and on again in
// the same moment as the next tap, so Firefox sometimes opened its real picker and no chooser came.
// The page now keeps one listener for its whole life, and pickFile refuses a page without it.

/** A page with just what pickFile touches: listeners, the chooser wait, and one locator chain. */
function fakePage() {
  const listeners = new Map<string, Array<() => void>>();
  const log: string[] = [];
  let chooserListenersAtTap = -1;
  const count = (event: string): number => listeners.get(event)?.length ?? 0;
  const locator = {
    or: () => locator,
    click: () => {
      chooserListenersAtTap = count('filechooser');
      log.push('tap');
      return Promise.resolve();
    },
  };
  const page = {
    on: (event: string, listener: () => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return page;
    },
    waitForEvent: (event: string) => {
      log.push(`wait:${event}`);
      return Promise.resolve({
        setFiles: (path: string) => {
          log.push(`files:${path.split('/').at(-1) ?? ''}`);
          return Promise.resolve();
        },
      });
    },
    getByLabel: () => locator,
    getByRole: () => locator,
  };
  return { page: page as unknown as Page, log, count, chooserListenersAtTap: () => chooserListenersAtTap };
}

describe('keepFileChoosersIntercepted', () => {
  it("gives the page one lasting 'filechooser' listener, so interception never switches off between picks", () => {
    const fake = fakePage();
    keepFileChoosersIntercepted(fake.page);
    expect(fake.count('filechooser')).toBe(1);
  });

  it('adds no second listener when called again for the same page', () => {
    const fake = fakePage();
    keepFileChoosersIntercepted(fake.page);
    keepFileChoosersIntercepted(fake.page);
    expect(fake.count('filechooser')).toBe(1);
  });
});

describe('pickFile', () => {
  it('refuses a page that does not keep file choosers intercepted, naming the fix, and never taps', async () => {
    const fake = fakePage();
    await expect(pickFile(fake.page, 'Harness file', 'photo.jpg')).rejects.toThrow(
      'pickFile needs a page that keeps file choosers intercepted: take `test` from tests/e2e-pw/harness/test.ts',
    );
    expect(fake.log).toEqual([]);
  });

  it('waits for the chooser, taps the input while interception is already on, and chooses the file whole', async () => {
    const fake = fakePage();
    keepFileChoosersIntercepted(fake.page);
    await pickFile(fake.page, 'Harness file', 'photo.jpg');
    expect(fake.log).toEqual(['wait:filechooser', 'tap', 'files:photo.jpg']);
    expect(fake.chooserListenersAtTap()).toBe(1);
  });

  it('leaves interception on after a pick, so the next pick never races it', async () => {
    const fake = fakePage();
    keepFileChoosersIntercepted(fake.page);
    await pickFile(fake.page, 'Harness file', 'photo.jpg');
    await pickFile(fake.page, 'Harness file', 'ok-10s.mp4');
    expect(fake.count('filechooser')).toBe(1);
    expect(fake.log).toEqual(['wait:filechooser', 'tap', 'files:photo.jpg', 'wait:filechooser', 'tap', 'files:ok-10s.mp4']);
  });
});
