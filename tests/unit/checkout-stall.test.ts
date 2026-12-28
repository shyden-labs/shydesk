import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { withoutYamlComments, yamlBlock } from './source-text.ts';

/**
 * A stalled `git fetch` gives up after 30 s, so actions/checkout tries it again (shyden-labs/shydesk#411,
 * the pattern of shyden-labs/repo-template#422). checkout retries a failed fetch, but git by itself
 * never fails a stalled one, which then ran out the job's time. A called workflow gets none of its
 * caller's `env`, so every workflow that checks out sets it.
 */

const WORKFLOWS = '.github/workflows';
const checkingOut = readdirSync(WORKFLOWS)
  .filter((file) => file.endsWith('.yml'))
  .map((file) => ({ file, text: withoutYamlComments(readFileSync(`${WORKFLOWS}/${file}`, 'utf8')) }))
  .filter(({ text }) => text.includes('uses: actions/checkout@'));

describe('a checkout whose fetch stalls', () => {
  it('finds the workflows that check out', () => {
    expect(checkingOut.map(({ file }) => file)).toEqual(expect.arrayContaining(['deploy-dev.yml', 'deploy-prod.yml', 'smoke.yml']));
  });

  it.each(checkingOut)('$file has git give up below 1000 bytes a second for 30 s', ({ text }) => {
    const env = yamlBlock(text, 'env').split('\n');
    expect(env).toEqual(expect.arrayContaining(["  GIT_HTTP_LOW_SPEED_LIMIT: '1000'", "  GIT_HTTP_LOW_SPEED_TIME: '30'"]));
  });
});
