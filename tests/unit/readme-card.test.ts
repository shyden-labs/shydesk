import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The README's coding-progress card loads from its own address, never through the old one's 301
// (shyden-labs/shydesk#390; RFC 9110 section 15.4.2: references to a moved address are updated).
describe('README progress card', () => {
  it('loads the card from progress.shyden.co.uk directly, on line 3', () => {
    const lines = readFileSync('README.md', 'utf8').split('\n');
    expect(lines[2]).toBe("[![Shyden's coding progress](https://progress.shyden.co.uk/card.svg)](https://progress.shyden.co.uk)");
  });
});
