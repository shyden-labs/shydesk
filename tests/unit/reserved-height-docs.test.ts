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

// The tallest contact form measured in each width band once Turnstile has drawn its check, which the piece holds at
// 65 px (Cloudflare's normal widget): Firefox th at 320, 375 and 1280 px (PR shyden-labs/shydesk#489's run 52483541790).
// No extra line: the form that measured one line taller on some loads was the check drawn before the height was read
// (shyden-labs/shydesk#482).
const RESERVED = [1022, 997, 922];

describe('the contact form reserved height', () => {
  it('is the tallest form measured with its check drawn, in the embedding guide table', () => {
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
