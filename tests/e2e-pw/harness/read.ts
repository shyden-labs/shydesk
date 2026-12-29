/**
 * Reading the page for the Playwright suite (shyden-labs/shydesk#176): text found by the
 * accessible name a person would read, and the touch size of controls.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { named as anyNamed } from './input.ts';

/** How long a journey waits for a page to show what it should, as the WebdriverIO suite does. */
export const JOURNEY_WAIT = 20_000;

/** The one element named `label`, by its label or aria-label; strict mode fails on more than one. */
function named(page: Page, label: string): Locator {
  return page.getByLabel(label, { exact: true });
}

/**
 * The text of the element named `label` once it holds `expected`, or a failure naming the
 * text it last held (keeps shyden-labs/shydesk#294's behaviour).
 */
export async function textHolding(page: Page, label: string, expected: string, timeout = JOURNEY_WAIT): Promise<string> {
  const element = named(page, label);
  let text = '';
  await expect
    .poll(
      async () => {
        text = (await element.innerText()).trim();
        return text.includes(expected);
      },
      { timeout, message: `"${label}" never held "${expected}"` },
    )
    .toBe(true)
    .catch((error: unknown) => {
      throw new Error(`"${label}" never held "${expected}"; it held "${text}"`, { cause: error });
    });
  return text;
}

/**
 * A side as the browser laid it out: Firefox lays out in steps of 1/60 px and reads back a 44 px control as
 * 43.99994 when the piece sits at a fractional position (shyden-labs/shydesk#475), so each side is rounded to
 * that step before it is compared. A control truly under 44 px, by 1/60 px or more, still fails.
 */
export const layoutPx = (side: number): number => Math.round(side * 60) / 60;

/**
 * Fails unless each control named in `labels` is drawn at least 44 × 44 px, the touch size
 * (shyden-labs/shydesk#256), naming every one that is not with the size it has on this browser.
 */
export async function touchSized(page: Page, labels: readonly string[]): Promise<void> {
  const small: string[] = [];
  for (const label of labels) {
    const box = await anyNamed(page, label)
      .boundingBox({ timeout: JOURNEY_WAIT })
      .catch((error: unknown) => {
        throw new Error(`"${label}" never appeared`, { cause: error });
      });
    if (box === null) small.push(`"${label}" not drawn`);
    else if (layoutPx(box.width) < 44 || layoutPx(box.height) < 44) small.push(`"${label}" ${String(box.width)}×${String(box.height)}`);
  }
  expect(small, `under the 44 × 44 px touch size: ${small.join(', ')}`).toEqual([]);
}

/**
 * Fails unless the file input named `label` is a button in the page's words (shyden-labs/shydesk#417):
 * those words show, and the input lies unseen over the whole button, so the browser's own
 * "Choose Files", in the browser's language, shows nowhere and a press anywhere on it opens the picker.
 */
export async function fileButton(page: Page, label: string): Promise<void> {
  const words = page.getByText(label, { exact: true });
  await expect(words).toBeVisible();
  const input = named(page, label);
  await expect(input).toHaveCSS('opacity', '0');
  const [inner, outer] = [await words.boundingBox(), await input.boundingBox()];
  if (inner === null || outer === null) throw new Error(`the "${label}" button or its input has no box`);
  expect(outer.x, 'the input starts at or before the words').toBeLessThanOrEqual(inner.x);
  expect(outer.y, 'the input starts at or above the words').toBeLessThanOrEqual(inner.y);
  expect(outer.x + outer.width, 'the input reaches the end of the words').toBeGreaterThanOrEqual(inner.x + inner.width);
  expect(outer.y + outer.height, 'the input reaches the bottom of the words').toBeGreaterThanOrEqual(inner.y + inner.height);
}
