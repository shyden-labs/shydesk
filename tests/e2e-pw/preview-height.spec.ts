/**
 * The ticket view says ready only at its finished height: each attachment preview reserves its box, and ready waits
 * for every preview, so a partner page reading the height at ready reserves the right space (shyden-labs/shydesk#471,
 * measured by shyden.co.uk on shyden-labs/shyden.co.uk#1511; web.dev, "Optimize Cumulative Layout Shift": reserve
 * space for images, https://web.dev/articles/optimize-cls). The seeded ticket holds one stored photo; its preview's
 * real answer from the local ShyDesk is held HELD_MS, so a ready said before the preview lands is seen.
 * Each frame before ready is sampled too: none may be taller than ready (shyden-labs/shydesk#474).
 * One test, with the widths and both colour schemes inside it.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './harness/test.ts';
import { SEEDED_PHOTO_TICKET_TOKEN } from '../e2e/harness/local-shydesk.ts';
import { layoutPx } from './harness/read.ts';

/** The narrowest phone width, a common phone width, a tablet width, then a desktop width. */
const WIDTHS = [320, 375, 768, 1280] as const;

/** How long each preview's answer is held before it goes on. */
const HELD_MS = 500;

/** How long after ready the height is read again: nothing may grow by then. */
const SETTLED_MS = 2000;

/** The piece's height in CSS pixels, as the page lays it out. */
async function pieceHeight(page: Page): Promise<number> {
  const box = await page.locator('shydesk-support').boundingBox();
  if (box === null) throw new Error('the support piece is not laid out');
  return box.height;
}

test('the ticket view says ready only at its finished height, never taller before it, its photo preview drawn and 2 s later', async ({
  page,
}) => {
  // Every frame until ready, the piece's height as laid out: a frame taller than ready moves the page below it down
  // and back up, whatever the host reserves (shyden-labs/shydesk#474, measured on dev with this one-photo ticket).
  await page.addInitScript(() => {
    const frames = window as unknown as { tallest: number; tallestLayout: string; readyLayout: string };
    frames.tallest = 0;
    frames.tallestLayout = '';
    frames.readyLayout = '';
    // What a frame holds, so a failure names the part that is taller (shyden-labs/shydesk#474 AC1).
    const layout = (piece: Element): string =>
      [...(piece.shadowRoot?.children ?? [])]
        .filter((part) => part.tagName !== 'STYLE')
        .map((part) => {
          const role = part.getAttribute('role') ?? part.className;
          return `${part.tagName.toLowerCase()}.${role} ${String(part.getBoundingClientRect().height)} '${part.textContent.slice(0, 40)}'`;
        })
        .join('; ');
    const sample = (): void => {
      const piece = document.querySelector('shydesk-support');
      const height = piece?.getBoundingClientRect().height ?? 0;
      if (piece !== null && height > frames.tallest) {
        frames.tallest = height;
        frames.tallestLayout = layout(piece);
      }
      if (piece?.getAttribute('data-state') === 'ready') frames.readyLayout = layout(piece);
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.route('**/support-api/files/*/thumb?*', async (request) => {
    await new Promise((resolve) => setTimeout(resolve, HELD_MS));
    await request.continue();
  });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of WIDTHS) {
      const where = `${colorScheme} mode at ${String(width)} px`;
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/support/ticket#t=${SEEDED_PHOTO_TICKET_TOKEN}`);
      const piece = page.locator('shydesk-support');
      await expect(piece, where).toHaveAttribute('data-state', 'ready');
      const ready = await pieceHeight(page);
      const readyAt = Date.now();
      const frames = await page.evaluate(() => {
        const { tallest, tallestLayout, readyLayout } = window as unknown as {
          tallest: number;
          tallestLayout: string;
          readyLayout: string;
        };
        return { tallest, tallestLayout, readyLayout };
      });
      expect
        .soft(
          // Gecko lays out in 1/60 px, so the same layout can read back a float apart: compare at that step.
          layoutPx(frames.tallest),
          `${where}: no frame before ready taller than ready (tallest frame: ${frames.tallestLayout}; ready frame: ${frames.readyLayout})`,
        )
        .toBeLessThanOrEqual(layoutPx(ready));
      const preview = piece.locator('img[alt="Attachment preview 1"]');
      await expect
        .poll(() => preview.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), {
          message: `${where}: the preview drawn`,
        })
        .toBe(true);
      expect.soft(await pieceHeight(page), `${where}: ready, then the preview drawn`).toBe(ready);
      // A fixed wait is the measurement here: the height 2 s after ready must still be the height at ready.
      await page.waitForTimeout(Math.max(0, SETTLED_MS - (Date.now() - readyAt)));
      expect.soft(await pieceHeight(page), `${where}: ready, then 2 s later`).toBe(ready);
    }
  }
});
