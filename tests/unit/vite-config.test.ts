import { describe, expect, it } from 'vitest';
import config from '../../vite.config.ts';

describe('vite.config.ts', () => {
  // scripts/build-api-docs.ts builds that folder before every cf build (shyden-labs/shydesk#386).
  it('serves the built static files, never the raw public folder, through the Cloudflare plugin', () => {
    expect(config.publicDir).toBe('.assets');
    expect(config.plugins).toEqual([expect.arrayContaining([expect.objectContaining({ name: 'vite-plugin-cloudflare' })])]);
  });
});
