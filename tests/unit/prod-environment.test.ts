import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { desiredEnvironments } from '../../scripts/repo-setup.ts';

/**
 * The environment ShyDesk's live deploy runs in is one repo-setup.ts protects: Shyden as reviewer, release
 * tags `v*` alone and no admin bypass (shyden-labs/shydesk#404). Otherwise running repo-setup.ts would
 * protect one name while production deploys through another.
 */

const SHYDEN = 4242;
const PROD_DEPLOYS = ['.github/workflows/deploy-prod.yml'];

function environmentsOf(file: string): string[] {
  const workflow = parse(readFileSync(file, 'utf8')) as { jobs: Record<string, { environment?: string | { name: string } }> };
  return Object.values(workflow.jobs)
    .map((job) => (typeof job.environment === 'string' ? job.environment : job.environment?.name))
    .filter((name): name is string => name !== undefined);
}

describe('the live deploy environment', () => {
  for (const file of PROD_DEPLOYS) {
    it(`${file} deploys only through environments repo-setup.ts guards with a reviewer, a tag policy and no admin bypass`, () => {
      const names = environmentsOf(file);
      expect(names.length).toBeGreaterThan(0);
      const guarded = desiredEnvironments('web', SHYDEN);
      for (const name of names) {
        const environment = guarded.find((candidate) => candidate.name === name);
        expect(environment?.body.can_admins_bypass).toBe(false);
        expect(environment?.body.reviewers).toEqual([{ type: 'User', id: SHYDEN }]);
        expect(environment?.tagPolicies).toEqual(['v*']);
      }
    });
  }
});
