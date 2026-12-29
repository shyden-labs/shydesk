import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** Every `min-height` a reserving CSS block sets for the contact view, in order: 320, 375 and 672 px and up. */
const minHeights = (css: string): number[] => [...css.matchAll(/min-height: (\d+)px;/g)].map(([, px]) => Number(px));

/** The contact row of docs/embedding.md's reserved-height table. */
const tableRow = (): number[] => {
  const cells = /^\| `contact` \|(.+)\|$/m.exec(read('docs/embedding.md'))?.[1];
  if (cells === undefined) throw new Error('docs/embedding.md has no contact row in its reserved-height table');
  return cells.split('|').map((cell) => Number(cell.trim()));
};

// The tallest contact form measured in each width band, plus one line (25 px, the tallest line measured, Thai) for a
// browser's font fallback wrapping one line more on some loads: Firefox vi at 320 px measured 977, WebKit th at
// 1280 px 882.95 (shyden-labs/shydesk#482).
const RESERVED = [983, 958, 883];

describe('the contact form reserved height', () => {
  it('is the tallest form measured plus one line, in the embedding guide table', () => {
    expect(tableRow()).toEqual(RESERVED);
  });

  it('is what the embedding guide CSS example reserves', () => {
    const example = /```css\n(shydesk-support\[view='contact'\][\s\S]*?)```/.exec(read('docs/embedding.md'));
    expect(minHeights(example?.[1] ?? '')).toEqual(RESERVED);
  });

  it('is what the light demo page reserves', () => {
    expect(minHeights(read('demo-host/public/index.html'))).toEqual(RESERVED);
  });

  it('is what the dark demo page reserves', () => {
    expect(minHeights(read('demo-host/public/dark/index.html'))).toEqual(RESERVED);
  });
});
