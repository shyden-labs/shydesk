import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  auditRulesets,
  desiredEnvironments,
  desiredRulesets,
  desiredSecurity,
  desiredSettings,
  main,
  type RequiredCheck,
  type RulesetBody,
} from '../../scripts/repo-setup.ts';

// `gh` is stood in: a unit test starts no process. Each test queues gh's replies in call order.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

/** The design's rulesets (docs/superpowers/specs/2026-12-07-ci-and-environments-design.md, "main ruleset"). */
const CHECKS: RequiredCheck[] = [
  { context: 'build', integrationId: 15368 },
  { context: 'codecov/patch', integrationId: 254 },
];
/** The project's App, the one actor that may create, move or delete a release tag. */
const RELEASE_APP_ID = 2421932;
const INPUT = { checks: CHECKS, releaseAppId: RELEASE_APP_ID };
const USAGE = 'usage: node scripts/repo-setup.ts <owner/repo> --kind starter|web --release-app <app id> --check <context>=<app id>...';

const byName = (name: string): RulesetBody => {
  const found = desiredRulesets(INPUT).find((r) => r.name === name);
  if (found === undefined) throw new Error(`no ruleset ${name}`);
  return found;
};
const ruleTypes = (body: RulesetBody): string[] => body.rules.map((r) => r.type).sort((a, b) => a.localeCompare(b));
const ruleOf = (body: RulesetBody, type: string) => body.rules.find((r) => r.type === type);

/** A ruleset as GitHub answers it: extra fields, rules and checks in another order. */
function asGitHubAnswers(body: RulesetBody, id: number): RulesetBody {
  const rules = [...body.rules].reverse().map((rule) =>
    rule.type === 'required_status_checks'
      ? {
          ...rule,
          parameters: {
            ...(rule.parameters as Record<string, unknown>),
            required_status_checks: [...(rule.parameters as { required_status_checks: unknown[] }).required_status_checks].reverse(),
            do_not_enforce_on_create: false,
          },
        }
      : rule,
  );
  return { ...body, rules, id, source: 'shyden-labs/repo-template', current_user_can_bypass: 'never' } as RulesetBody;
}

describe('desiredRulesets', () => {
  it('gives two active branch rulesets and one tag ruleset on refs/tags/v*', () => {
    const rulesets = desiredRulesets(INPUT);
    expect(rulesets.map((r) => [r.name, r.target, r.enforcement, r.conditions])).toEqual([
      ['main', 'branch', 'active', { ref_name: { include: ['refs/heads/main'], exclude: [] } }],
      ['hotfix', 'branch', 'active', { ref_name: { include: ['refs/heads/hotfix/*'], exclude: [] } }],
      ['release-tags', 'tag', 'active', { ref_name: { include: ['refs/tags/v*'], exclude: [] } }],
    ]);
  });

  it('lets no one create, move or delete a release tag', () => {
    expect(ruleTypes(byName('release-tags'))).toEqual(['creation', 'deletion', 'update']);
  });

  it("lets only the project's App past the tag ruleset, always", () => {
    expect(byName('release-tags').bypass_actors).toEqual([{ actor_id: RELEASE_APP_ID, actor_type: 'Integration', bypass_mode: 'always' }]);
  });

  it('gives main every rule of the design', () => {
    expect(ruleTypes(byName('main'))).toEqual([
      'code_scanning',
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_signatures',
      'required_status_checks',
    ]);
  });

  it('gives hotfix every rule except deletion, since a hotfix branch is deleted once merged', () => {
    expect(ruleTypes(byName('hotfix'))).toEqual([
      'code_scanning',
      'non_fast_forward',
      'pull_request',
      'required_signatures',
      'required_status_checks',
    ]);
  });

  it('requires a pull request merged by squash alone', () => {
    expect(ruleOf(byName('main'), 'pull_request')?.parameters).toMatchObject({ allowed_merge_methods: ['squash'] });
  });

  it('requires strict checks, each pinned to the app that posts it', () => {
    expect(ruleOf(byName('main'), 'required_status_checks')?.parameters).toEqual({
      strict_required_status_checks_policy: true,
      do_not_enforce_on_create: false,
      required_status_checks: [
        { context: 'build', integration_id: 15368 },
        { context: 'codecov/patch', integration_id: 254 },
      ],
    });
  });

  it('requires CodeQL through the code-scanning rule', () => {
    expect(ruleOf(byName('main'), 'code_scanning')?.parameters).toEqual({
      code_scanning_tools: [{ tool: 'CodeQL', alerts_threshold: 'errors', security_alerts_threshold: 'high_or_higher' }],
    });
  });

  it('lets no one past either branch ruleset', () => {
    expect([byName('main').bypass_actors, byName('hotfix').bypass_actors]).toEqual([[], []]);
  });
});

describe('auditRulesets', () => {
  it('finds nothing wrong in the design as GitHub answers it, in its own order and with its extra fields', () => {
    const saved = desiredRulesets(INPUT).map((r, i) => asGitHubAnswers(r, i + 1));
    expect(auditRulesets(saved, INPUT)).toEqual([]);
  });

  it('names a missing ruleset', () => {
    expect(auditRulesets([byName('main'), byName('release-tags')], INPUT)).toEqual(['hotfix: missing']);
  });

  it('names a ruleset whose bypass list GitHub hides from a non-admin', () => {
    const hidden = { ...byName('main'), bypass_actors: null };
    expect(auditRulesets([hidden, byName('hotfix'), byName('release-tags')], INPUT)).toEqual([
      'main: hides its bypass list; run this with admin rights',
    ]);
  });

  it('names a required check that counts from any app', () => {
    const main = byName('main');
    const loose = {
      ...main,
      rules: main.rules.map((r) =>
        r.type === 'required_status_checks'
          ? { ...r, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'build' }] } }
          : r,
      ),
    };
    expect(auditRulesets([loose, byName('hotfix'), byName('release-tags')], INPUT)).toContain(
      'a required check counts from any app: build',
    );
  });

  it('names a ruleset that takes another merge method', () => {
    const main = byName('main');
    const merges = {
      ...main,
      rules: main.rules.map((r) =>
        r.type === 'pull_request' ? { ...r, parameters: { ...r.parameters, allowed_merge_methods: ['merge'] } } : r,
      ),
    };
    expect(auditRulesets([merges, byName('hotfix'), byName('release-tags')], INPUT)).toEqual(['main: differs from the design']);
  });

  it('names a ruleset with a rule the design lacks', () => {
    const hotfix = byName('hotfix');
    const extra = { ...hotfix, rules: [...hotfix.rules, { type: 'deletion' }] };
    expect(auditRulesets([byName('main'), extra, byName('release-tags')], INPUT)).toEqual(['hotfix: differs from the design']);
  });

  it('names a ruleset whose required checks are not enforced on a branch being created', () => {
    const main = byName('main');
    const skipped = {
      ...main,
      rules: main.rules.map((r) =>
        r.type === 'required_status_checks' ? { ...r, parameters: { ...r.parameters, do_not_enforce_on_create: true } } : r,
      ),
    };
    expect(auditRulesets([skipped, byName('hotfix'), byName('release-tags')], INPUT)).toEqual(['main: differs from the design']);
  });

  it('names a ruleset that lets someone past', () => {
    const bypassed = { ...byName('main'), bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }] };
    expect(auditRulesets([bypassed, byName('hotfix'), byName('release-tags')], INPUT)).toEqual(['main: differs from the design']);
  });

  it('names a missing tag ruleset', () => {
    expect(auditRulesets([byName('main'), byName('hotfix')], INPUT)).toEqual(['release-tags: missing']);
  });

  it('names a tag ruleset that lets another actor past', () => {
    const tags = byName('release-tags');
    const wider = {
      ...tags,
      bypass_actors: [...(tags.bypass_actors ?? []), { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
    };
    expect(auditRulesets([byName('main'), byName('hotfix'), wider], INPUT)).toEqual(['release-tags: differs from the design']);
  });

  it('names a ruleset in evaluate mode, which enforces nothing', () => {
    const evaluating = { ...byName('main'), enforcement: 'evaluate' };
    expect(auditRulesets([evaluating, byName('hotfix'), byName('release-tags')], INPUT)).toEqual(['main: differs from the design']);
  });
});

describe('desiredSettings', () => {
  it('squash merges titled by the pull request, auto-merge, merged branches deleted, immutable releases on', () => {
    expect(desiredSettings()).toEqual({
      repository: {
        allow_squash_merge: true,
        allow_merge_commit: false,
        allow_rebase_merge: false,
        squash_merge_commit_title: 'PR_TITLE',
        allow_auto_merge: true,
        delete_branch_on_merge: true,
      },
      immutableReleases: true,
    });
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    gh.mockReset();
    out = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out.push(String(text));
      return true;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const ARGS = [
    'shyden-labs/demo',
    '--kind',
    'starter',
    '--release-app',
    '2421932',
    '--check',
    'build=15368',
    '--check',
    'codecov/patch=254',
  ];
  const WEB_ARGS = [
    'shyden-labs/demo',
    '--kind',
    'web',
    '--release-app',
    '2421932',
    '--check',
    'build=15368',
    '--check',
    'codecov/patch=254',
  ];
  const SHYDEN_ID = 4242;
  const SECURE = desiredSecurity().repository.security_and_analysis;
  const TAGS_ONLY = { protected_branches: false, custom_branch_policies: true };
  /** The web environments as GitHub's list answers them, before their tag policies are read. */
  const WEB_FOUND = [
    { name: 'dev', deployment_branch_policy: null, can_admins_bypass: false, protection_rules: [] },
    { name: 'test', deployment_branch_policy: TAGS_ONLY, can_admins_bypass: false, protection_rules: [] },
    {
      name: 'prod',
      deployment_branch_policy: TAGS_ONLY,
      can_admins_bypass: false,
      protection_rules: [
        { id: 1, type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: SHYDEN_ID, login: 'ShydenMcM' } }] },
      ],
    },
  ];
  const json = (value: unknown) => JSON.stringify(value);
  const SETTINGS = desiredSettings().repository;

  /**
   * Queues gh's replies for one full run: `existing` is the ruleset list before any write, and each of its
   * rulesets not named main or hotfix is deleted; `after` is the list read back once the old ones are gone.
   */
  function queue(
    existing: { id: number; name: string }[],
    overrides: {
      readBack?: RulesetBody[];
      after?: { id: number; name: string }[];
      repository?: Record<string, unknown>;
      immutable?: unknown;
      kind?: 'starter' | 'web';
      security?: Record<string, unknown> | null;
      alertsOff?: boolean;
      fixes?: unknown;
      codeql?: unknown;
      existingPolicies?: { name: string; type: string }[];
      environments?: unknown[];
      policies?: { name: string; type: string }[];
      environmentCount?: number;
    } = {},
  ): void {
    const [main, hotfix, tags] = desiredRulesets(INPUT) as [RulesetBody, RulesetBody, RulesetBody];
    const readBack = overrides.readBack ?? [asGitHubAnswers(main, 11), asGitHubAnswers(hotfix, 12), asGitHubAnswers(tags, 13)];
    gh.mockReturnValueOnce(json(existing));
    gh.mockReturnValueOnce(json({ ...main, id: 11 }));
    gh.mockReturnValueOnce(json({ ...hotfix, id: 12 }));
    gh.mockReturnValueOnce(json({ ...tags, id: 13 }));
    existing.filter((r) => !['main', 'hotfix', 'release-tags'].includes(r.name)).forEach(() => gh.mockReturnValueOnce(''));
    gh.mockReturnValueOnce(
      json(
        overrides.after ?? [
          { id: 11, name: 'main' },
          { id: 12, name: 'hotfix' },
          { id: 13, name: 'release-tags' },
        ],
      ),
    );
    gh.mockReturnValueOnce(json(readBack[0]));
    gh.mockReturnValueOnce(json(readBack[1]));
    gh.mockReturnValueOnce(json(readBack[2]));
    gh.mockReturnValueOnce(json({}));
    gh.mockReturnValueOnce(json({ ...SETTINGS, ...overrides.repository, name: 'demo' }));
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(json(overrides.immutable ?? { enabled: true, enforced_by_owner: false }));
    // Security: four writes, then four reads.
    gh.mockReturnValueOnce(json({}));
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(json({ run_id: 1, run_url: 'x' }));
    gh.mockReturnValueOnce(
      json(
        overrides.security === null
          ? { ...SETTINGS, name: 'demo' }
          : { ...SETTINGS, name: 'demo', security_and_analysis: overrides.security ?? SECURE },
      ),
    );
    if (overrides.alertsOff === true) {
      gh.mockImplementationOnce(() => {
        throw new Error('gh: Not Found (HTTP 404)');
      });
    } else gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(json(overrides.fixes ?? { enabled: true, paused: false }));
    gh.mockReturnValueOnce(json(overrides.codeql ?? { state: 'configured', languages: ['javascript-typescript'] }));
    // Environments: a web app's are written (each tag policy only when missing), then all are read back.
    const kind = overrides.kind ?? 'starter';
    if (kind === 'web') {
      gh.mockReturnValueOnce(json({ id: SHYDEN_ID, login: 'ShydenMcM' }));
      for (const env of desiredEnvironments('web', SHYDEN_ID)) {
        gh.mockReturnValueOnce(json({ name: env.name }));
        if (env.tagPolicies.length > 0) {
          const existing = overrides.existingPolicies ?? [];
          gh.mockReturnValueOnce(json({ total_count: existing.length, branch_policies: existing }));
          if (!existing.some((p) => p.name === 'v*' && p.type === 'tag')) gh.mockReturnValueOnce(json({ id: 9, name: 'v*', type: 'tag' }));
        }
      }
    }
    const listed = (overrides.environments ?? (kind === 'web' ? WEB_FOUND : [])) as { deployment_branch_policy: unknown }[];
    gh.mockReturnValueOnce(json({ total_count: overrides.environmentCount ?? listed.length, environments: listed }));
    for (const env of listed) {
      if (env.deployment_branch_policy !== null) {
        const policies = overrides.policies ?? [{ name: 'v*', type: 'tag' }];
        gh.mockReturnValueOnce(json({ total_count: policies.length, branch_policies: policies.map((p, i) => ({ id: i + 1, ...p })) }));
      }
    }
  }
  const calls = () => gh.mock.calls.map(([, args, options]) => [args, (options as { input?: string }).input]);

  it.each([
    ['no arguments', []],
    ['no check', ['shyden-labs/demo', '--kind', 'starter']],
    ['no kind', ['shyden-labs/demo', '--check', 'build=15368']],
    ['an unknown kind', ['shyden-labs/demo', '--kind', 'library', '--check', 'build=15368']],
    ['two kinds', ['shyden-labs/demo', '--kind', 'web', '--kind', 'starter', '--check', 'build=15368']],
    ['a repository without its owner', ['demo', '--check', 'build=15368']],
    ['another flag', ['shyden-labs/demo', '--app-id', 'build=15368']],
    ['no release app', ['shyden-labs/demo', '--kind', 'starter', '--check', 'build=15368']],
    ['a release app that is not a number', ['shyden-labs/demo', '--kind', 'starter', '--release-app', 'agent', '--check', 'build=15368']],
    ['two release apps', ['shyden-labs/demo', '--kind', 'starter', '--release-app', '1', '--release-app', '2', '--check', 'build=15368']],
    ['a check with no value after it', ['shyden-labs/demo', '--check']],
    ['a check with no app id', ['shyden-labs/demo', '--check', 'build']],
    ['a check whose app id is not a number', ['shyden-labs/demo', '--check', 'build=actions']],
  ])('refuses %s, naming the usage', (_case, args) => {
    expect(() => main(args)).toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });

  it('creates every ruleset, sets the repository, reads everything back and names the step no API sets', () => {
    queue([]);
    expect(main(ARGS)).toBe(0);
    const [main_, hotfix, tags] = desiredRulesets(INPUT);
    expect(calls()).toEqual([
      [['api', 'repos/shyden-labs/demo/rulesets?includes_parents=false'], undefined],
      [['api', '-X', 'POST', 'repos/shyden-labs/demo/rulesets', '--input', '-'], json(main_)],
      [['api', '-X', 'POST', 'repos/shyden-labs/demo/rulesets', '--input', '-'], json(hotfix)],
      [['api', '-X', 'POST', 'repos/shyden-labs/demo/rulesets', '--input', '-'], json(tags)],
      [['api', 'repos/shyden-labs/demo/rulesets?includes_parents=false'], undefined],
      [['api', 'repos/shyden-labs/demo/rulesets/11'], undefined],
      [['api', 'repos/shyden-labs/demo/rulesets/12'], undefined],
      [['api', 'repos/shyden-labs/demo/rulesets/13'], undefined],
      [['api', '-X', 'PATCH', 'repos/shyden-labs/demo', '--input', '-'], json(SETTINGS)],
      [['api', 'repos/shyden-labs/demo'], undefined],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/immutable-releases'], undefined],
      [['api', 'repos/shyden-labs/demo/immutable-releases'], undefined],
      [['api', '-X', 'PATCH', 'repos/shyden-labs/demo', '--input', '-'], json(desiredSecurity().repository)],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/vulnerability-alerts'], undefined],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/automated-security-fixes'], undefined],
      [['api', '-X', 'PATCH', 'repos/shyden-labs/demo/code-scanning/default-setup', '--input', '-'], json({ state: 'configured' })],
      [['api', 'repos/shyden-labs/demo'], undefined],
      [['api', 'repos/shyden-labs/demo/vulnerability-alerts'], undefined],
      [['api', 'repos/shyden-labs/demo/automated-security-fixes'], undefined],
      [['api', 'repos/shyden-labs/demo/code-scanning/default-setup'], undefined],
      [['api', 'repos/shyden-labs/demo/environments?per_page=100'], undefined],
    ]);
    expect(gh.mock.calls.every(([file]) => file === '/fixed/gh')).toBe(true);
    expect(out.join('')).toBe(
      'main: create\nhotfix: create\nrelease-tags: create\n' +
        'shyden-labs/demo: rulesets main, hotfix/* and release-tags read back as designed; squash merging, auto-merge, merged-branch deletion and immutable releases on.\n' +
        'shyden-labs/demo: secret scanning with push protection, Dependabot alerts and security updates, and CodeQL default setup on; environments as a starter: none.\n' +
        'Last step, by hand (no API sets it): Settings > Actions > Policies > New policy (Active, All workflows), tick "Require lockfile".\n',
    );
  });

  it('updates a ruleset that already exists under its name, then deletes every other ruleset of the repository', () => {
    queue([
      { id: 7, name: 'develop' },
      { id: 11, name: 'main' },
      { id: 8, name: 'main-merges' },
    ]);
    expect(main(ARGS)).toBe(0);
    expect(
      calls()
        .slice(1, 7)
        .map(([args]) => args),
    ).toEqual([
      ['api', '-X', 'PUT', 'repos/shyden-labs/demo/rulesets/11', '--input', '-'],
      ['api', '-X', 'POST', 'repos/shyden-labs/demo/rulesets', '--input', '-'],
      ['api', '-X', 'POST', 'repos/shyden-labs/demo/rulesets', '--input', '-'],
      ['api', '-X', 'DELETE', 'repos/shyden-labs/demo/rulesets/7'],
      ['api', '-X', 'DELETE', 'repos/shyden-labs/demo/rulesets/8'],
      ['api', 'repos/shyden-labs/demo/rulesets?includes_parents=false'],
    ]);
    expect(out.slice(0, 5)).toEqual([
      'main: update\n',
      'hotfix: create\n',
      'release-tags: create\n',
      'develop: delete\n',
      'main-merges: delete\n',
    ]);
  });

  it('fails naming an old ruleset that is still there when read back', () => {
    queue([{ id: 7, name: 'develop' }], {
      after: [
        { id: 7, name: 'develop' },
        { id: 11, name: 'main' },
        { id: 12, name: 'hotfix' },
      ],
    });
    expect(() => main(ARGS)).toThrow('read back, the rulesets fall short:\n  develop: still there');
  });

  it('fails naming each problem when the rulesets read back short', () => {
    const [main_, hotfix, tags] = desiredRulesets(INPUT) as [RulesetBody, RulesetBody, RulesetBody];
    queue([], { readBack: [{ ...main_, bypass_actors: null }, hotfix, tags] });
    expect(() => main(ARGS)).toThrow('read back, the rulesets fall short:\n  main: hides its bypass list; run this with admin rights');
    expect(gh).toHaveBeenCalledTimes(8);
  });

  it('fails naming each repository setting that reads back wrong', () => {
    queue([], { repository: { allow_merge_commit: true, squash_merge_commit_title: 'COMMIT_OR_PR_TITLE' } });
    expect(() => main(ARGS)).toThrow(
      'read back, the repository falls short:\n  allow_merge_commit is true, wants false\n  squash_merge_commit_title is COMMIT_OR_PR_TITLE, wants PR_TITLE',
    );
    expect(gh).toHaveBeenCalledTimes(10);
  });

  it('fails when immutable releases read back off', () => {
    queue([], { immutable: { enabled: false, enforced_by_owner: false } });
    expect(() => main(ARGS)).toThrow('read back, immutable releases are off');
  });

  it('fails naming each security setting that reads back off', () => {
    queue([], {
      security: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'disabled' } },
      alertsOff: true,
      fixes: { enabled: true, paused: true },
      codeql: { state: 'not-configured' },
    });
    expect(() => main(ARGS)).toThrow(
      'read back, security falls short:\n  secret_scanning_push_protection is disabled, wants enabled\n  Dependabot alerts are off\n' +
        '  Dependabot security updates are paused\n  CodeQL default setup is not-configured, wants configured',
    );
  });

  it('fails naming both secret scanning settings when GitHub hides them from a caller without admin rights', () => {
    queue([], { security: null });
    expect(() => main(ARGS)).toThrow(
      'read back, security falls short:\n  secret_scanning is missing, wants enabled\n  secret_scanning_push_protection is missing, wants enabled',
    );
  });

  it("creates a web app's three environments, adds the v* tag policy where missing, and reads them back", () => {
    queue([], { kind: 'web' });
    expect(main(WEB_ARGS)).toBe(0);
    const tail = calls().slice(20);
    const envs = desiredEnvironments('web', SHYDEN_ID);
    expect(tail).toEqual([
      [['api', 'users/ShydenMcM'], undefined],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/environments/dev', '--input', '-'], json(envs[0]?.body)],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/environments/test', '--input', '-'], json(envs[1]?.body)],
      [['api', 'repos/shyden-labs/demo/environments/test/deployment-branch-policies?per_page=100'], undefined],
      [
        ['api', '-X', 'POST', 'repos/shyden-labs/demo/environments/test/deployment-branch-policies', '--input', '-'],
        json({ name: 'v*', type: 'tag' }),
      ],
      [['api', '-X', 'PUT', 'repos/shyden-labs/demo/environments/prod', '--input', '-'], json(envs[2]?.body)],
      [['api', 'repos/shyden-labs/demo/environments/prod/deployment-branch-policies?per_page=100'], undefined],
      [
        ['api', '-X', 'POST', 'repos/shyden-labs/demo/environments/prod/deployment-branch-policies', '--input', '-'],
        json({ name: 'v*', type: 'tag' }),
      ],
      [['api', 'repos/shyden-labs/demo/environments?per_page=100'], undefined],
      [['api', 'repos/shyden-labs/demo/environments/test/deployment-branch-policies?per_page=100'], undefined],
      [['api', 'repos/shyden-labs/demo/environments/prod/deployment-branch-policies?per_page=100'], undefined],
    ]);
    expect(out.at(-1)).toContain(
      'shyden-labs/demo: secret scanning with push protection, Dependabot alerts and security updates, and CodeQL default setup on; environments as a web app: dev (any branch), test and prod (v* tags), prod reviewed by ShydenMcM.\n',
    );
  });

  it('does not add a v* tag policy that is already there', () => {
    queue([], { kind: 'web', existingPolicies: [{ name: 'v*', type: 'tag' }] });
    expect(main(WEB_ARGS)).toBe(0);
    const policyPosts = calls().filter(([args]) => {
      const list = args as string[];
      return list.includes('POST') && list.some((arg) => arg.endsWith('/deployment-branch-policies'));
    });
    expect(policyPosts).toEqual([]);
  });

  it('fails naming an environment the starter should not have, and deletes nothing', () => {
    queue([], { environments: [{ name: 'dev-rehearsal', deployment_branch_policy: null, protection_rules: [] }] });
    expect(() => main(ARGS)).toThrow('read back, the environments fall short:\n  unexpected environment dev-rehearsal');
    expect(calls().some(([args]) => (args as string[]).includes('DELETE'))).toBe(false);
  });

  it('fails when GitHub counts more environments than one page answered, so none goes unread', () => {
    queue([], { environmentCount: 101 });
    expect(() => main(ARGS)).toThrow('read back, GitHub counts 101 environments but answered 0; rerun once fewer than 101 exist');
  });

  it('fails naming a prod environment read back without its reviewer', () => {
    const [dev, test, prod] = WEB_FOUND;
    queue([], { kind: 'web', environments: [dev, test, { ...prod, protection_rules: [] }] });
    expect(() => main(WEB_ARGS)).toThrow('read back, the environments fall short:\n  prod: reviewers are none, wants user 4242');
  });
});
