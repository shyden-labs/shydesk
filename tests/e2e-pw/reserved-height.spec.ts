/**
 * On a host page reserving the height docs/embedding.md gives, the support piece keeps one height from first
 * paint until its form is ready, so nothing below it moves (shyden-labs/shydesk#465 AC3; web.dev, "Optimize
 * Cumulative Layout Shift": reserve space for embeds, https://web.dev/articles/optimize-cls). Each test holds the
 * piece's script, then its first request, so the page is measured before the piece runs and while it loads.
 * One test per language the piece speaks, with the widths and both page themes inside it.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './harness/test.ts';
import { SEEDED_TICKET_TOKEN, measuredAppealToken } from '../e2e/harness/local-shydesk.ts';

/** The narrowest phone width, a common phone width, then a desktop width. */
const WIDTHS = [320, 375, 1280] as const;

/**
 * Each view's host page, with the request whose answer turns its loading line into the form. The appeal form opens
 * on `browser`'s own seeded ban, which appeal.spec.ts never sends, so its form stays unsent. `check` marks the views
 * that draw Cloudflare's Turnstile check: its script draws the widget after the form is ready, so the ready height is
 * read once it is drawn, the height a visitor ends with (shyden-labs/shydesk#482).
 */
const views = (browser: string) =>
  [
    { name: 'contact, light page', path: '/contact.html?product=demo', route: 'config', check: true },
    { name: 'contact, dark page', path: '/dark.html?product=demo', route: 'config', check: true },
    { name: 'ticket', path: `/support/ticket?seeded#t=${SEEDED_TICKET_TOKEN}`, route: 'ticket', check: false },
    { name: 'appeal', path: `/support/appeal?measured#appeal=${measuredAppealToken(browser)}`, route: 'appeals', check: false },
  ] as const;

/** The piece's height in CSS pixels, as the page lays it out. */
async function pieceHeight(page: Page): Promise<number> {
  const box = await page.locator('shydesk-support').boundingBox();
  if (box === null) throw new Error('the support piece is not laid out');
  return box.height;
}

/** The height of the Turnstile check's holder, which the piece keeps in its light DOM and shows through a slot: 0 until Turnstile draws its widget in it. */
async function checkHeight(page: Page): Promise<number> {
  const box = await page.locator('shydesk-support > [slot="turnstile"]').boundingBox();
  return box?.height ?? 0;
}

/**
 * The piece's width, the page's client width and window width, then every laid-out element in the piece's ready form,
 * as `tag.class height 'text'`, then the Turnstile check's holder, which lives in the light DOM, so a run whose form is
 * taller than reserved names the element that grew and the width it was laid out at (shyden-labs/shydesk#482).
 */
async function readyLayout(page: Page): Promise<string> {
  return await page.locator('shydesk-support').evaluate((piece) => {
    const root = piece.shadowRoot;
    if (root === null) return 'no shadow root';
    const widths = `piece width ${String(piece.getBoundingClientRect().width)}, page client width ${String(document.documentElement.clientWidth)}, window inner width ${String(window.innerWidth)}`;
    return `${widths}; ${[...root.querySelectorAll('*')]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .map((element) => {
        const height = element.getBoundingClientRect().height;
        const name = `${element.tagName.toLowerCase()}${element.className === '' ? '' : `.${element.className}`}`;
        const own = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent?.trim() ?? '');
        return `${name} ${String(height)} '${own.join(' ').slice(0, 40)}'`;
      })
      .join('; ')}; turnstile holder ${String(piece.querySelector('[slot="turnstile"]')?.getBoundingClientRect().height ?? 'missing')}`;
  });
}

/** A request held until `release` is called. */
function holder(): { held: Promise<void>; release: () => void } {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}

/**
 * Opens `path` in a fresh page at `test`'s viewport and gives the piece's height before its script runs, while it
 * loads, and once its form is ready. The page is closed when measured, so its routes go with it: `unrouteAll` raced
 * Firefox's request interception (shyden-labs/shydesk#478).
 */
async function heightsToReady(
  test: Page,
  path: string,
  route: string,
  check: boolean,
): Promise<{ firstPaint: number; loading: number; ready: number; layout: string }> {
  const page = await test.context().newPage();
  try {
    const size = test.viewportSize();
    if (size === null) throw new Error('the test page has no viewport size');
    await page.setViewportSize(size);
    return await measureToReady(page, path, route, check);
  } finally {
    await page.close();
  }
}

async function measureToReady(
  page: Page,
  path: string,
  route: string,
  check: boolean,
): Promise<{ firstPaint: number; loading: number; ready: number; layout: string }> {
  const script = holder();
  const answer = holder();
  await page.route('**/embed.js', async (request) => {
    await script.held;
    await request.continue();
  });
  await page.route(`**/support-api/${route}?*`, async (request) => {
    await answer.held;
    await request.continue();
  });
  await page.goto(path, { waitUntil: 'commit' });
  await expect(page.locator('shydesk-support')).toBeAttached();
  const firstPaint = await pieceHeight(page);
  script.release();
  const piece = page.locator('shydesk-support');
  await expect(piece).toHaveAttribute('data-state', 'loading');
  const loading = await pieceHeight(page);
  answer.release();
  await expect(piece).toHaveAttribute('data-state', 'ready');
  if (check) await expect.poll(() => checkHeight(page), 'Turnstile draws its check').toBeGreaterThan(0);
  const ready = await pieceHeight(page);
  return { firstPaint, loading, ready, layout: await readyLayout(page) };
}

for (const language of ['en', 'id', 'th', 'vi', 'zh'] as const) {
  test(`the support piece keeps the reserved height from first paint to its ready form in ${language}`, async ({ page }, testInfo) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      for (const view of views(testInfo.project.name)) {
        const at = view.path.includes('#') ? view.path.replace('#', `&lang=${language}#`) : `${view.path}&lang=${language}`;
        const heights = await heightsToReady(page, at, view.route, view.check);
        const where = `${view.name} at ${String(width)} px`;
        expect.soft(heights.loading, `${where}: first paint, then loading`).toBe(heights.firstPaint);
        testInfo.annotations.push({ type: `layout ${where}`, description: heights.layout });
        expect.soft(heights.ready, `${where}: first paint, then the ready form; ready layout: ${heights.layout}`).toBe(heights.firstPaint);
      }
    }
  });
}
