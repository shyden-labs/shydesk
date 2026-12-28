import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** Live's public address: shyden.co.uk's forwarder in front of live ShyDesk (Shyden, 2026-11-23; shyden-labs/shydesk#273). */
const LIVE = 'https://support.shyden.co.uk';

// shyden-labs/shydesk#273 AC4: what products read names the live address on a domain Shyden Labs owns.
describe('the live address in the docs', () => {
  it('is the API spec’s live server', () => {
    expect(read('openapi/shydesk.v1.yaml')).toContain(`servers:\n  - url: ${LIVE}\n    description: Live\n`);
  });

  it('is where the embedding guide loads the piece from, and the guide names no other live host', () => {
    const guide = read('docs/embedding.md');
    expect(guide).toContain(`<script src="${LIVE}/embed.js" defer></script>`);
    expect(guide).not.toContain('shydesk.dpdns.org');
  });
});
