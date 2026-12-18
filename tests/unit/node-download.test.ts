import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments } from './source-text.ts';

/**
 * Node's own download is tried again within its step (shyden-labs/shydesk#408; Shyden, 2026-12-13:
 * only a failed download is ever tried again). setup-node bounds no download, so one stall ate its
 * whole step. `scripts/node-download.sh` puts Node in the runner's tool cache first, where
 * setup-node finds it. Its tries are proved in `tests/integration/node-download.test.ts`.
 */

const DOWNLOAD = [
  '      - name: Download Node',
  '        timeout-minutes: 5',
  '        env:',
  '          NODE_VERSION: ${{ steps.node.outputs.version }}',
  '        run: scripts/node-download.sh "$NODE_VERSION"',
  '      - uses: actions/setup-node@<sha>',
].join('\n');

const CACHE = [
  '      - uses: actions/cache@<sha>',
  '        timeout-minutes: 5',
  '        with:',
  '          path: ${{ runner.tool_cache }}/node/${{ steps.node.outputs.version }}',
  '          key: node-${{ steps.node.outputs.version }}-${{ runner.os }}-${{ runner.arch }}',
].join('\n');

/** The workflow without its comments and blank lines. */
const read = (file: string) =>
  withoutPinnedShas(withoutYamlComments(readFileSync(`.github/workflows/${file}`, 'utf8')))
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');

describe('Node is downloaded by the step that tries again', () => {
  it.each([['deploy-dev.yml'], ['deploy-prod.yml'], ['smoke.yml']])('%s downloads Node right before setup-node', (file) => {
    expect(read(file)).toContain(DOWNLOAD);
  });

  it('smoke.yml restores Node from the cache before it downloads', () => {
    expect(read('smoke.yml')).toContain(`${CACHE}\n${DOWNLOAD}`);
  });

  // A job that publishes a deploy restores nothing (zizmor's cache-poisoning audit; Shyden, 2026-12-13).
  it.each([['deploy-dev.yml'], ['deploy-prod.yml']])('%s deploys, so it restores no cache', (file) => {
    expect(read(file)).not.toContain('actions/cache');
  });
});
