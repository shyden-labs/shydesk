import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Dependabot puts a Conventional Commits prefix on its pull request titles only when it can guess one from the
 * repository's recent commits; ShyDesk's came out bare ("Bump hono from ..."), which a title check refuses and which
 * then never auto-merge. Each entry names its prefix itself (shyden-labs/shydesk#501, as shyden-labs/repo-template#531).
 */
interface DependabotEntry {
  'package-ecosystem': string;
  'commit-message'?: Record<string, string>;
}

const entries = (parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: DependabotEntry[] }).updates;

describe('each Dependabot entry', () => {
  it.each(entries.map((entry) => [entry['package-ecosystem'], entry] as const))(
    'the %s entry titles its pull requests chore(<scope>): ...',
    (_ecosystem, entry) => {
      expect(entry['commit-message']).toEqual({ prefix: 'chore', include: 'scope' });
    },
  );
});
