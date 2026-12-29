/**
 * The support piece keeps one height while it loads and once it says it cannot load or that a link is no
 * longer valid, so nothing below it moves under a visitor's tap (shyden-labs/shydesk#463 AC2). Each test holds
 * the piece's real request to the local ShyDesk until its loading line has been measured, then lets it go on.
 * Once the form is drawn, only the status line holds the loading space: the attachments list keeps its size when
 * Cloudflare's Turnstile script then fails to load (shyden-labs/shydesk#485).
 * One test per language the piece speaks, with the widths and both page themes inside it.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './harness/test.ts';

/** The narrowest phone width the piece is read at, then a common phone width. */
const WIDTHS = [320, 375] as const;

/** The light demo page and the dark one, each showing the contact form. */
const PAGES = { light: '/contact.html', dark: '/dark.html' } as const;

/** The piece's height in CSS pixels, as the page lays it out. */
async function pieceHeight(page: Page): Promise<number> {
  const box = await page.locator('shydesk-support').boundingBox();
  if (box === null) throw new Error('the support piece is not laid out');
  return box.height;
}

/**
 * Opens `path` in a fresh page at `test`'s viewport, holding the piece's first request whose path ends in `route`
 * until its loading line is shown; then lets the request go on and waits for `settled`. Gives the heights in each
 * state. The page is closed when measured, so its routes go with it: `unrouteAll` raced Firefox's request
 * interception (shyden-labs/shydesk#478).
 */
async function heightsAround(test: Page, path: string, route: string, settled: string): Promise<{ loading: number; settled: number }> {
  const page = await test.context().newPage();
  try {
    const size = test.viewportSize();
    if (size === null) throw new Error('the test page has no viewport size');
    await page.setViewportSize(size);
    return await measureAround(page, path, route, settled);
  } finally {
    await page.close();
  }
}

async function measureAround(page: Page, path: string, route: string, settled: string): Promise<{ loading: number; settled: number }> {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/support-api/${route}?*`, async (request) => {
    await held;
    await request.continue();
  });
  await page.goto(path);
  const piece = page.locator('shydesk-support');
  await expect(piece).toHaveAttribute('data-state', 'loading');
  const loading = await pieceHeight(page);
  release();
  await expect(piece).toHaveAttribute('data-state', settled);
  const after = await pieceHeight(page);
  return { loading, settled: after };
}

/** The height in CSS pixels of the form's attachments list, which holds no file yet. */
async function attachmentsHeight(page: Page): Promise<number> {
  const box = await page.locator('shydesk-support .attachments').boundingBox();
  if (box === null) throw new Error("the form's attachments list is not laid out");
  return box.height;
}

/**
 * Opens `path` in a fresh page at `test`'s viewport, holding Cloudflare's Turnstile script until the form is drawn
 * and ready; then fails that request, as a blocked or broken network would, and waits for the piece to say it
 * cannot load. Gives the attachments list's height in each state.
 */
async function attachmentsAroundTurnstileFailure(test: Page, path: string): Promise<{ ready: number; failed: number }> {
  const page = await test.context().newPage();
  try {
    const size = test.viewportSize();
    if (size === null) throw new Error('the test page has no viewport size');
    await page.setViewportSize(size);
    let fail: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      fail = resolve;
    });
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', async (request) => {
      await held;
      await request.abort('failed');
    });
    await page.goto(path);
    const piece = page.locator('shydesk-support');
    await expect(piece).toHaveAttribute('data-state', 'ready');
    const ready = await attachmentsHeight(page);
    fail();
    await expect(piece).toHaveAttribute('data-state', 'failed');
    return { ready, failed: await attachmentsHeight(page) };
  } finally {
    await page.close();
  }
}

for (const language of ['en', 'id', 'th', 'vi', 'zh'] as const) {
  test(`the support piece keeps its height from loading to a failed or invalid link in ${language}`, async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      for (const [theme, path] of Object.entries(PAGES)) {
        // A product ShyDesk does not know: its form cannot load here.
        const failed = await heightsAround(page, `${path}?product=nobody-has-this&lang=${language}`, 'config', 'failed');
        expect.soft(failed.settled, `${theme} page at ${String(width)} px: loading, then failed`).toBe(failed.loading);
        // The form is drawn, then Turnstile's script fails: only the status line may hold loading space.
        const attachments = await attachmentsAroundTurnstileFailure(page, `${path}?product=demo&lang=${language}`);
        expect
          .soft(attachments.failed, `${theme} page at ${String(width)} px: attachments list, ready then Turnstile failed`)
          .toBe(attachments.ready);
      }
      // A ticket link nobody holds: the link is no longer valid.
      const invalid = await heightsAround(page, `/support/ticket?unknown&lang=${language}#t=nobody-holds-this`, 'ticket', 'link-invalid');
      expect.soft(invalid.settled, `ticket page at ${String(width)} px: loading, then link-invalid`).toBe(invalid.loading);
    }
  });
}
