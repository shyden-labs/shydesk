import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import config from '../../cloudflare.config.ts';

// docs/pse-registration.md is pasted into each product's PSE registration and privacy page, so it must agree with
// the deployed configuration it describes (shyden-labs/shydesk#258).
const doc = readFileSync(new URL('../../docs/pse-registration.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const live = config({ mode: 'prod' } as Parameters<typeof config>[0]).worker;

describe('docs/pse-registration.md', () => {
  it('names Workers Logs and their retention while cloudflare.config.ts keeps them on', () => {
    expect(live.observability.enabled).toBe(true);
    expect(doc).not.toMatch(/Workers Logs are off/i);
    expect(doc).not.toMatch(/No request logs are kept/i);
    expect(doc).toContain('Workers Logs');
    expect(doc).toContain('3 days on Workers Free');
  });

  it('gives the live address as served, not planned', () => {
    expect(live).toMatchObject({ domains: ['shydesk.dpdns.org'] });
    expect(doc).toContain('https://shydesk.dpdns.org');
    expect(doc).not.toMatch(/\(planned\)/);
    expect(doc).not.toMatch(/none served yet/);
  });
});
