import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  desiredRuleset,
  main,
  planRulesets,
  auditBranchRules,
  auditDevEnvironment,
  auditRepoSettings,
  type ExistingRuleset,
  type Rule,
} from '../../scripts/branch-rules-setup.ts';

// `gh` is stood in: a unit test starts no process. Each test queues gh's replies in call order.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const gh = vi.mocked(execFileSync);

/**
 * Every repository requires pull requests to be up to date with their base
 * ("strict" required checks) on `develop` and `main`, each by a ruleset that
 * names its branch (issue shyden-labs/repo-template#8). Measured 2026-10-13 in ShyTalk: develop was not
 * strict, and a ruleset named "main" targeted ~DEFAULT_BRANCH, so when develop
 * became the default branch the real `main` kept only no-force-push.
 */

const CHECKS = ['unit', 'PR Gate'];

function ruleTypes(body: { rules: { type: string }[] }): string[] {
  return body.rules.map((r) => r.type).sort();
}

function checksRule(body: { rules: { type: string; parameters?: unknown }[] }) {
  return body.rules.find((r) => r.type === 'required_status_checks')?.parameters as
    { strict_required_status_checks_policy: boolean; required_status_checks: { context: string }[] } | undefined;
}

describe('desiredRuleset', () => {
  it('targets develop by name only', () => {
    expect(desiredRuleset('develop', CHECKS).conditions).toEqual({
      ref_name: { include: ['refs/heads/develop'], exclude: [] },
    });
  });

  it('targets main by name only', () => {
    expect(desiredRuleset('main', CHECKS).conditions).toEqual({
      ref_name: { include: ['refs/heads/main'], exclude: [] },
    });
  });

  it('requires develop’s checks to be run on an up-to-date branch (strict)', () => {
    expect(checksRule(desiredRuleset('develop', CHECKS))?.strict_required_status_checks_policy).toBe(true);
  });

  // shyden-labs/shydesk#364, copying shyden-labs/repo-template#282: a check pinned to GitHub Actions (app 15368) counts
  // only when Actions posts it, never when another app with checks or statuses write names a status the same.
  it('requires exactly the named checks on develop, in order, each from GitHub Actions alone', () => {
    expect(checksRule(desiredRuleset('develop', CHECKS))?.required_status_checks).toEqual([
      { context: 'unit', integration_id: 15368 },
      { context: 'PR Gate', integration_id: 15368 },
    ]);
  });

  // Each release merge lands on main and never on squash-only develop, so a
  // strict main would refuse every cut after the first (shyden-labs/repo-template#86).
  it('does not require main’s checks to be run on an up-to-date branch', () => {
    expect(checksRule(desiredRuleset('main', CHECKS))?.strict_required_status_checks_policy).toBe(false);
  });

  it('requires the named checks on main, in order, then release-cut, each from GitHub Actions alone', () => {
    expect(checksRule(desiredRuleset('main', CHECKS))?.required_status_checks).toEqual([
      { context: 'unit', integration_id: 15368 },
      { context: 'PR Gate', integration_id: 15368 },
      { context: 'release-cut', integration_id: 15368 },
    ]);
  });

  // A new main's first commit is never a pull request, so it carries no checks
  // and GitHub refuses to create main if they are enforced on creation
  // (shyden-labs/repo-template#171, found as shyden-labs/ShyTalk#70).
  it('does not enforce main’s checks when main is created', () => {
    expect(checksRule(desiredRuleset('main', CHECKS))).toMatchObject({ do_not_enforce_on_create: true });
  });

  it('enforces develop’s checks when develop is created', () => {
    expect(checksRule(desiredRuleset('develop', CHECKS))).toMatchObject({ do_not_enforce_on_create: false });
  });

  it('refuses release-cut among the named checks, since develop would wait on it forever', () => {
    expect(() => desiredRuleset('develop', ['unit', 'release-cut'])).toThrow(
      'release-cut runs only on pull requests into main: leave it out, and main gets it alone',
    );
  });

  // shyden-labs/repo-template#115: a red commit fixed later on a ticket's branch never lands alone on
  // develop, and a release cut keeps develop's history whole on main. develop also takes the one merge
  // commit that brings main in (shyden-labs/shydesk#364, copying shyden-labs/repo-template#236; Shyden 2026-12-06).
  it.each([
    ['develop' as const, ['merge', 'squash']],
    ['main' as const, ['merge']],
  ])('lets %s take pull requests by %j alone', (branch, methods) => {
    const pr = desiredRuleset(branch, CHECKS).rules.find((r) => r.type === 'pull_request')?.parameters;
    expect(pr).toMatchObject({ allowed_merge_methods: methods });
    expect((pr as { allowed_merge_methods: string[] }).allowed_merge_methods).toEqual(methods);
  });

  it('also forbids deletion and force pushes and requires pull requests and signed commits', () => {
    expect(ruleTypes(desiredRuleset('develop', CHECKS))).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_signatures',
      'required_status_checks',
    ]);
  });

  it('is active, on branches, under the branch name', () => {
    const body = desiredRuleset('main', CHECKS);
    expect([body.name, body.target, body.enforcement]).toEqual(['main', 'branch', 'active']);
  });

  it('refuses an empty check list by name', () => {
    expect(() => desiredRuleset('develop', [])).toThrow('name at least one required check: a strict rule with no checks tests nothing');
  });
});

/** The ruleset as desired, or with its strict setting flipped to `strict`. */
function existing(id: number, name: string, include: string[], strict?: boolean): ExistingRuleset {
  const body = desiredRuleset(name === 'main' ? 'main' : 'develop', CHECKS);
  const rules = body.rules.map((r) =>
    r.type === 'required_status_checks' && strict !== undefined
      ? { ...r, parameters: { ...(r.parameters as object), strict_required_status_checks_policy: strict } }
      : r,
  );
  return { ...body, id, name, conditions: { ref_name: { include, exclude: [] } }, rules, bypass_actors: [] };
}

describe('planRulesets', () => {
  it('creates both rulesets when the repository has none', () => {
    expect(planRulesets([], CHECKS).map((p) => [p.action, p.body.name])).toEqual([
      ['create', 'develop'],
      ['create', 'main'],
    ]);
  });

  it('updates a same-named ruleset that is not strict, by its id', () => {
    const plan = planRulesets([existing(11, 'develop', ['refs/heads/develop'], false)], CHECKS);
    expect(plan.map((p) => [p.action, p.body.name, 'id' in p ? p.id : undefined])).toEqual([
      ['update', 'develop', 11],
      ['create', 'main', undefined],
    ]);
  });

  it('updates a same-named main ruleset that is strict, by its id', () => {
    const plan = planRulesets([existing(11, 'develop', ['refs/heads/develop']), existing(12, 'main', ['refs/heads/main'], true)], CHECKS);
    expect(plan).toMatchObject([
      { action: 'keep', id: 11, body: { name: 'develop' } },
      { action: 'update', id: 12, body: { name: 'main' } },
    ]);
  });

  // A ruleset read without admin rights shows `bypass_actors: null`; a PUT
  // over it could drop a bypass nobody saw (shyden-labs/repo-template#115).
  it.each([null, undefined])('refuses to update a ruleset whose bypass list reads %s, naming it', (bypass) => {
    const hidden = { ...existing(11, 'develop', ['refs/heads/develop'], false), bypass_actors: bypass };
    expect(() => planRulesets([hidden], CHECKS)).toThrow(
      'ruleset 11 "develop" differs, but its bypass list is hidden (read it with admin rights), so an update could drop a bypass',
    );
  });

  it('keeps a matching ruleset whose bypass list is hidden, since nothing is written', () => {
    const hidden = { ...existing(11, 'develop', ['refs/heads/develop']), bypass_actors: null };
    expect(planRulesets([hidden], CHECKS)[0]).toMatchObject({ action: 'keep', id: 11 });
  });

  it('updates a ruleset with its bypass list carried over', () => {
    const bypass = [{ actor_id: 5, actor_type: 'Integration', bypass_mode: 'always' }];
    const found = { ...existing(11, 'develop', ['refs/heads/develop'], false), bypass_actors: bypass };
    expect(planRulesets([found], CHECKS)[0]).toEqual({
      action: 'update',
      id: 11,
      body: { ...desiredRuleset('develop', CHECKS), bypass_actors: bypass },
    });
  });

  it('keeps a ruleset that already matches', () => {
    const plan = planRulesets([existing(11, 'develop', ['refs/heads/develop']), existing(12, 'main', ['refs/heads/main'])], CHECKS);
    expect(plan.map((p) => p.action)).toEqual(['keep', 'keep']);
  });

  it('refuses a ruleset that targets the default branch, naming it', () => {
    expect(() => planRulesets([existing(12613584, 'main', ['~DEFAULT_BRANCH'])], CHECKS)).toThrow(
      'ruleset 12613584 "main" targets ~DEFAULT_BRANCH, which moves when the default branch changes: retarget it to refs/heads/<branch> or delete it first',
    );
  });

  it('leaves unrelated rulesets alone', () => {
    const other: ExistingRuleset = {
      id: 3,
      name: 'no-force-push-anywhere',
      target: 'branch',
      enforcement: 'active',
      conditions: { ref_name: { include: ['~ALL'], exclude: [] } },
      rules: [{ type: 'non_fast_forward' }],
    };
    expect(planRulesets([other], CHECKS).map((p) => p.action)).toEqual(['create', 'create']);
  });
});

const pullRequests = (...methods: string[]): Rule => ({ type: 'pull_request', parameters: { allowed_merge_methods: methods } });

describe('auditBranchRules', () => {
  const good: [Rule, Rule, Rule] = [
    { type: 'deletion' },
    pullRequests('merge', 'squash'),
    { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true } },
  ];
  const mainPullRequests = pullRequests('merge');

  it.each([
    [
      'develop' as const,
      ['merge', 'squash', 'rebase'],
      'develop: pull requests may merge by merge, squash, rebase, not exactly merge, squash',
    ],
    ['develop' as const, ['merge'], 'develop: pull requests may merge by merge, not exactly merge, squash'],
    ['develop' as const, ['squash'], 'develop: pull requests may merge by squash, not exactly merge, squash'],
    ['main' as const, ['squash'], 'main: pull requests may merge by squash, not exactly merge'],
    ['main' as const, ['merge', 'rebase'], 'main: pull requests may merge by merge, rebase, not exactly merge'],
  ])('names a %s whose pull requests may merge by %j', (branch, methods, problem) => {
    const checks = branch === 'develop' ? good[2] : mainChecks(false, ['release-cut']);
    expect(auditBranchRules(branch, [good[0], pullRequests(...methods), checks])).toEqual([problem]);
  });

  it('names a pull request rule that leaves its merge methods out, since it proves nothing', () => {
    expect(auditBranchRules('develop', [good[0], { type: 'pull_request' }, good[2]])).toEqual([
      'develop: pull requests may merge by an unstated method, not exactly merge, squash',
    ]);
  });

  // GitHub may list the methods in any order (shyden-labs/repo-template#236).
  it('passes a develop whose pull requests list squash before merge', () => {
    expect(auditBranchRules('develop', [good[0], pullRequests('squash', 'merge'), good[2]])).toEqual([]);
  });

  // shyden-labs/shydesk#364, copying shyden-labs/repo-template#282: a check another app can post is no check.
  it.each([
    [undefined, 'any app'],
    [99999, 'app 99999'],
  ])('names a required check posted by %s rather than GitHub Actions alone', (app, who) => {
    const unpinned: Rule = {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        do_not_enforce_on_create: false,
        required_status_checks: [{ context: 'build-and-test', ...(app === undefined ? {} : { integration_id: app }) }],
      },
    };
    expect(auditBranchRules('develop', [good[0], good[1], unpinned])).toEqual([
      `develop: build-and-test counts when ${who} posts it, not GitHub Actions (15368) alone`,
    ]);
  });

  it('passes a branch that forbids deletion and requires pull requests and strict checks', () => {
    expect(auditBranchRules('develop', good)).toEqual([]);
  });

  it('names a branch whose required checks are not strict', () => {
    expect(
      auditBranchRules('develop', [
        { type: 'deletion' },
        good[1],
        { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false } },
      ]),
    ).toEqual(['develop: a required-checks rule is not strict']);
  });

  it('names a branch with no required checks at all', () => {
    expect(auditBranchRules('main', [{ type: 'deletion' }, mainPullRequests, { type: 'non_fast_forward' }])).toEqual([
      'main: no rule requires status checks',
    ]);
  });

  it('names a branch that does not require pull requests', () => {
    expect(auditBranchRules('develop', [good[0], good[2]])).toEqual(['develop: no rule requires a pull request']);
  });

  const mainChecks = (strict: boolean, contexts: string[], unenforcedOnCreate: boolean | 'omitted' = true): Rule => ({
    type: 'required_status_checks',
    parameters: {
      strict_required_status_checks_policy: strict,
      required_status_checks: contexts.map((context) => ({ context, integration_id: 15368 })),
      ...(unenforcedOnCreate === 'omitted' ? {} : { do_not_enforce_on_create: unenforcedOnCreate }),
    },
  });
  const MAIN_ENFORCED_ON_CREATE = 'main: a required-checks rule is enforced when main is created, so a new main can never be made';

  it.each([false, 'omitted' as const])(
    'names a main whose required checks are enforced on creation (do_not_enforce_on_create %s)',
    (flag) => {
      expect(auditBranchRules('main', [good[0], mainPullRequests, mainChecks(false, ['unit', 'release-cut'], flag)])).toEqual([
        MAIN_ENFORCED_ON_CREATE,
      ]);
    },
  );

  it('names a develop whose required checks are not enforced on creation', () => {
    expect(auditBranchRules('develop', [good[0], good[1], mainChecks(true, ['unit'], true)])).toEqual([
      'develop: a required-checks rule is not enforced when develop is created',
    ]);
  });

  it('passes a develop that sets do_not_enforce_on_create to false', () => {
    expect(auditBranchRules('develop', [good[0], good[1], mainChecks(true, ['unit'], false)])).toEqual([]);
  });

  it('passes a main that requires release-cut and is not strict', () => {
    expect(auditBranchRules('main', [good[0], mainPullRequests, mainChecks(false, ['unit', 'release-cut'])])).toEqual([]);
  });

  it('names a main whose required checks are strict', () => {
    expect(auditBranchRules('main', [good[0], mainPullRequests, mainChecks(true, ['unit', 'release-cut'])])).toEqual([
      'main: a required-checks rule is strict, so a second release cut could never merge',
    ]);
  });

  // An answer that leaves the parameters out proves nothing, so each branch reads it as short.
  it.each([
    ['develop' as const, ['develop: a required-checks rule is not strict']],
    [
      'main' as const,
      [
        'main: a required-checks rule is strict, so a second release cut could never merge',
        'main: no rule requires release-cut',
        'main: a required-checks rule is enforced when main is created, so a new main can never be made',
      ],
    ],
  ])('names a %s whose required-checks rule has no parameters', (branch, problems) => {
    expect(auditBranchRules(branch, [good[0], branch === 'main' ? mainPullRequests : good[1], { type: 'required_status_checks' }])).toEqual(
      problems,
    );
  });

  it('names a develop that requires release-cut, which never runs on its pull requests', () => {
    expect(auditBranchRules('develop', [good[0], good[1], mainChecks(true, ['unit', 'release-cut'], false)])).toEqual([
      'develop: a rule requires release-cut, which runs only on pull requests into main',
    ]);
  });

  it('names a main that does not require release-cut', () => {
    expect(auditBranchRules('main', [good[0], mainPullRequests, mainChecks(false, ['unit'])])).toEqual([
      'main: no rule requires release-cut',
    ]);
  });

  // With "Automatically delete head branches" on, merging a develop -> main
  // release pull request deletes develop unless a rule forbids it (shyden-labs/repo-template#28).
  it('names a branch that can be deleted', () => {
    expect(auditBranchRules('develop', [good[1], good[2]])).toEqual(['develop: no rule forbids deleting it']);
  });
});

// shyden-labs/repo-template#115: develop takes squashes and main merge commits, so the repository
// allows both, and rebase merging (which neither branch takes) is off.
const SETTLED = { delete_branch_on_merge: true, allow_rebase_merge: false, allow_squash_merge: true, allow_merge_commit: true };

describe('auditRepoSettings', () => {
  it('passes a repository that deletes merged head branches, allows squashes and merge commits, and refuses rebases', () => {
    expect(auditRepoSettings(SETTLED)).toEqual([]);
  });

  it.each([
    ['delete_branch_on_merge', false, 'merged head branches are not deleted (delete_branch_on_merge is false)'],
    ['allow_rebase_merge', true, 'rebase merging is allowed (allow_rebase_merge is true)'],
    ['allow_squash_merge', false, 'squash merging is off, so develop could take no pull request (allow_squash_merge is false)'],
    ['allow_merge_commit', false, 'merge commits are off, so main could take no release cut (allow_merge_commit is false)'],
  ])('names a repository whose %s is %s', (key, value, problem) => {
    expect(auditRepoSettings({ ...SETTLED, [key]: value })).toEqual([problem]);
  });

  it('names every setting an answer leaves out, since none is proved', () => {
    expect(auditRepoSettings({})).toEqual([
      'merged head branches are not deleted (delete_branch_on_merge is undefined)',
      'rebase merging is allowed (allow_rebase_merge is undefined)',
      'squash merging is off, so develop could take no pull request (allow_squash_merge is undefined)',
      'merge commits are off, so main could take no release cut (allow_merge_commit is undefined)',
    ]);
  });
});

// Anything can deploy to dev at any time (Shyden, 2026-11-13; shyden-labs/shydesk#136): `dev` lets every
// branch deploy, so a pull request's branch can be deployed and tested against dev. Fork pull requests get no
// secrets, and no job naming a dev environment runs on pull_request_target (deploy-dev-anywhere.test.ts).
const ALL = { deployment_branch_policy: null };
const CUSTOM = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const LIMITED = (protectedOnly: boolean, custom: boolean) =>
  `dev: limits which branches may deploy (protected_branches ${String(protectedOnly)}, custom_branch_policies ${String(custom)}), not every branch`;

describe('auditDevEnvironment', () => {
  it('passes a dev with no deployment branch policy, so every branch may deploy', () => {
    expect(auditDevEnvironment(ALL)).toEqual([]);
  });

  it('names a missing dev', () => {
    expect(auditDevEnvironment(undefined)).toEqual(['dev: missing; deploy-dev.yml deploys there']);
  });

  it('names a dev that lets only the branches it names deploy', () => {
    expect(auditDevEnvironment(CUSTOM)).toEqual([LIMITED(false, true)]);
  });

  it('names a dev that lets only protected branches deploy', () => {
    expect(auditDevEnvironment({ deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } })).toEqual([
      LIMITED(true, false),
    ]);
  });
});

describe('main', () => {
  const REPO = 'shyden-labs/app';
  const CHECKS = ['build-and-test', 'coverage'];
  const strict = [
    { type: 'deletion' },
    pullRequests('merge', 'squash'),
    { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true } },
  ];
  const mainRules = [
    strict[0],
    pullRequests('merge'),
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: false,
        required_status_checks: [{ context: 'release-cut', integration_id: 15368 }],
        do_not_enforce_on_create: true,
      },
    },
  ];
  const reply = (...values: unknown[]) => {
    for (const value of values) gh.mockReturnValueOnce(JSON.stringify(value));
  };
  /** Each gh call's arguments and the body it sent on stdin, if any. */
  const calls = () => gh.mock.calls.map((c) => [c[1], (c[2] as { input?: string }).input]);
  let out: string[];
  beforeEach(() => {
    gh.mockReset();
    out = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((t) => (out.push(String(t)), true));
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([[[]], [['not-a-repo', 'build-and-test']], [[REPO]]])('refuses the arguments %j', (args) => {
    expect(() => main(args)).toThrow('usage: node scripts/branch-rules-setup.ts <owner/repo> <required check>...');
  });

  const ENVS = `repos/${REPO}/environments`;
  const DEV = `${ENVS}/dev`;
  const SUMMARY = `${REPO}: develop requires strict checks; main requires release-cut instead; both forbid deletion and require pull requests; develop takes squashes alone and main merge commits alone, with rebase merging off; merged head branches are deleted; dev deploys from any branch.\n`;
  /** `dev` already set: listed with no branch policy, read back the same. */
  const devSet = [{ total_count: 1, environments: [{ name: 'dev', ...ALL, protection_rules: [] }] }, ALL];
  const PUT_ALL = [['api', '-X', 'PUT', DEV, '--input', '-'], JSON.stringify(ALL)];
  /** The seven ruleset and repository calls every full run makes first, for the created path. */
  const RULE_REPLIES = [[], {}, {}, strict, mainRules, {}, SETTLED];

  it('creates both rulesets and dev where there are none, reads them all back and exits 0', () => {
    reply(...RULE_REPLIES, { total_count: 0, environments: [] }, {}, ALL);
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls()).toEqual([
      [['api', `repos/${REPO}/rulesets`], undefined],
      [['api', '-X', 'POST', `repos/${REPO}/rulesets`, '--input', '-'], JSON.stringify(desiredRuleset('develop', CHECKS))],
      [['api', '-X', 'POST', `repos/${REPO}/rulesets`, '--input', '-'], JSON.stringify(desiredRuleset('main', CHECKS))],
      [['api', `repos/${REPO}/rules/branches/develop`], undefined],
      [['api', `repos/${REPO}/rules/branches/main`], undefined],
      [
        [
          'api',
          '-X',
          'PATCH',
          `repos/${REPO}`,
          '-F',
          'delete_branch_on_merge=true',
          '-F',
          'allow_rebase_merge=false',
          '-F',
          'allow_squash_merge=true',
          '-F',
          'allow_merge_commit=true',
        ],
        undefined,
      ],
      [['api', `repos/${REPO}`], undefined],
      [['api', ENVS], undefined],
      PUT_ALL,
      [['api', DEV], undefined],
    ]);
    expect(out).toEqual(['develop: create\n', 'main: create\n', 'dev: set\n', SUMMARY]);
  });

  it('leaves a dev that already lets every branch deploy as it is, writing nothing to it', () => {
    reply(...RULE_REPLIES, ...devSet);
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls().slice(7)).toEqual([
      [['api', ENVS], undefined],
      [['api', DEV], undefined],
    ]);
    expect(out.slice(2)).toEqual(['dev: keep\n', SUMMARY]);
  });

  it.each([
    ['names its branches', CUSTOM.deployment_branch_policy],
    ['lets protected branches alone deploy', { protected_branches: true, custom_branch_policies: false }],
  ])('lets every branch deploy to a dev that %s', (_, policy) => {
    reply(
      ...RULE_REPLIES,
      { total_count: 1, environments: [{ name: 'dev', deployment_branch_policy: policy, protection_rules: [{ type: 'branch_policy' }] }] },
      {},
      ALL,
    );
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls().slice(8)).toEqual([PUT_ALL, [['api', DEV], undefined]]);
    expect(out.slice(2)).toEqual(['dev: set\n', SUMMARY]);
  });

  it('refuses to clear the policy of a dev holding other protection rules, writing nothing', () => {
    const guarded = {
      name: 'dev',
      ...CUSTOM,
      protection_rules: [{ type: 'branch_policy' }, { type: 'required_reviewers' }, { type: 'wait_timer' }],
    };
    reply(...RULE_REPLIES, { total_count: 1, environments: [guarded] });
    expect(() => main([REPO, ...CHECKS])).toThrow(
      'dev has protection rules (required_reviewers, wait_timer) that setting its branch policy could drop: set its deployment branches to all branches by hand, then run this again',
    );
    expect(gh).toHaveBeenCalledTimes(8);
  });

  it('keeps a dev listed with no branch policy field, writing nothing', () => {
    reply(...RULE_REPLIES, { total_count: 1, environments: [{ name: 'dev' }] }, ALL);
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls().slice(7)).toEqual([
      [['api', ENVS], undefined],
      [['api', DEV], undefined],
    ]);
  });

  it('keeps a dev that lets every branch deploy and holds other protection rules, writing nothing', () => {
    reply(...RULE_REPLIES, { total_count: 1, environments: [{ name: 'dev', ...ALL, protection_rules: [{ type: 'wait_timer' }] }] }, ALL);
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls().slice(7)).toEqual([
      [['api', ENVS], undefined],
      [['api', DEV], undefined],
    ]);
  });

  it('fails, naming it, when dev still limits its branches after the write', () => {
    reply(...RULE_REPLIES, { total_count: 0, environments: [] }, {}, CUSTOM);
    expect(() => main([REPO, ...CHECKS])).toThrow(`read back, the dev environment still falls short:\n  ${LIMITED(false, true)}`);
    expect(gh).toHaveBeenCalledTimes(10);
  });

  it('keeps a ruleset that matches and updates one that differs, by id', () => {
    const developRuleset = { id: 1, ...desiredRuleset('develop', CHECKS) };
    const mainRuleset = { id: 2, ...desiredRuleset('main', ['build-and-test']), bypass_actors: [] };
    reply([{ id: 1 }, { id: 2 }], developRuleset, mainRuleset, {}, strict, mainRules, {}, SETTLED, ...devSet);
    expect(main([REPO, ...CHECKS])).toBe(0);
    expect(calls().slice(1, 4)).toEqual([
      [['api', `repos/${REPO}/rulesets/1`], undefined],
      [['api', `repos/${REPO}/rulesets/2`], undefined],
      [
        ['api', '-X', 'PUT', `repos/${REPO}/rulesets/2`, '--input', '-'],
        JSON.stringify({ ...desiredRuleset('main', CHECKS), bypass_actors: [] }),
      ],
    ]);
    expect(out.slice(0, 2)).toEqual(['develop: keep\n', 'main: update\n']);
  });

  it('fails, naming each shortfall, when the rules read back fall short', () => {
    reply([], {}, {}, strict, [mainRules[0], mainRules[2]]);
    expect(() => main([REPO, ...CHECKS])).toThrow('read back, the rules still fall short:\n  main: no rule requires a pull request');
    expect(gh).toHaveBeenCalledTimes(5);
  });

  it('fails, naming the setting, when the repository still keeps merged head branches', () => {
    reply([], {}, {}, strict, mainRules, {}, { ...SETTLED, delete_branch_on_merge: false });
    expect(() => main([REPO, ...CHECKS])).toThrow(
      'read back, the repository still falls short:\n  merged head branches are not deleted (delete_branch_on_merge is false)',
    );
  });
});
