/**
 * Sets up a repository the way the CI and environments design asks
 * (docs/superpowers/specs/2026-12-07-ci-and-environments-design.md; shyden-labs/repo-template#292):
 * a `main` ruleset and a `hotfix/*` ruleset (pull request merged by squash alone, strict required checks
 * each pinned to the app that posts it, CodeQL through the code-scanning rule, signed commits, no force
 * push, no bypass; `main` also forbids deletion), then squash merges titled by the pull request,
 * auto-merge, merged-branch deletion and immutable releases. Every other repository ruleset is deleted, after
 * the new ones are written, since rulesets that match a branch all apply at once. Then secret scanning with
 * push protection, Dependabot alerts and security updates, and CodeQL's default setup; and, for a web app,
 * the `dev`, `test` and `prod` environments (shyden-labs/repo-template#315). Every write is read back, and the
 * run fails naming what still falls short, an environment outside the kind's list included (never deleted
 * here: it may hold secrets). Run by the operator (rulesets and environments need admin rights):
 *
 *   node scripts/repo-setup.ts <owner/repo> --kind starter|web --release-app <app id> --check <context>=<app id>...
 *
 * GitHub documents no API for the "Require lockfile" Actions policy (checked 2026-12-07), so the closing
 * line names that Settings step.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface RequiredCheck {
  context: string;
  integrationId: number;
}

export interface Rule {
  type: string;
  parameters?: Record<string, unknown>;
}

/** The body of GitHub's "create a repository ruleset" call, and the ruleset as GitHub answers it. */
export interface RulesetBody {
  name: string;
  target: string;
  enforcement: string;
  conditions: { ref_name: { include: string[]; exclude: string[] } };
  rules: Rule[];
  /** GitHub shows the bypass list only to an admin, and answers `null` to anyone else. */
  bypass_actors: unknown[] | null;
}

interface ChecksParameters {
  required_status_checks: { context: string; integration_id?: number }[];
}

const USAGE = 'usage: node scripts/repo-setup.ts <owner/repo> --kind starter|web --release-app <app id> --check <context>=<app id>...';

const RULESET_BRANCHES = [
  { name: 'main', ref: 'refs/heads/main', deletion: true },
  { name: 'hotfix', ref: 'refs/heads/hotfix/*', deletion: false },
];

/** What the rulesets are built from: the required checks, and the App that alone makes release tags. */
export interface RulesetInput {
  checks: RequiredCheck[];
  releaseAppId: number;
}

/**
 * The tag ruleset (shyden-labs/repo-template#337): no one but the project's App creates, moves or deletes a
 * `v*` tag, so a release can start only from a tag the App made when Shyden said so.
 */
function releaseTagRuleset(releaseAppId: number): RulesetBody {
  return {
    name: 'release-tags',
    target: 'tag',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } },
    rules: [{ type: 'creation' }, { type: 'update' }, { type: 'deletion' }],
    bypass_actors: [{ actor_id: releaseAppId, actor_type: 'Integration', bypass_mode: 'always' }],
  };
}

export function desiredRulesets(input: RulesetInput): RulesetBody[] {
  const branches = RULESET_BRANCHES.map(({ name, ref, deletion }) => ({
    name,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: [ref], exclude: [] } },
    rules: [
      ...(deletion ? [{ type: 'deletion' }] : []),
      { type: 'non_fast_forward' },
      { type: 'required_signatures' },
      {
        type: 'pull_request',
        parameters: {
          allowed_merge_methods: ['squash'],
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_approving_review_count: 0,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          // Stated, so the read-back compares it: true would let a new branch skip the checks.
          do_not_enforce_on_create: false,
          required_status_checks: input.checks.map((c) => ({ context: c.context, integration_id: c.integrationId })),
        },
      },
      {
        type: 'code_scanning',
        parameters: {
          code_scanning_tools: [{ tool: 'CodeQL', alerts_threshold: 'errors', security_alerts_threshold: 'high_or_higher' }],
        },
      },
    ],
    bypass_actors: [],
  }));
  return [...branches, releaseTagRuleset(input.releaseAppId)];
}

/**
 * Whether `found` holds everything `want` does. GitHub adds fields to what it saves and returns rules and
 * checks in its own order, so objects may carry more keys, and arrays must match in length with each
 * wanted element held by some found one.
 */
function contains(found: unknown, want: unknown): boolean {
  if (Array.isArray(want)) {
    return Array.isArray(found) && found.length === want.length && want.every((w) => found.some((f) => contains(f, w)));
  }
  if (typeof want === 'object' && want !== null) {
    return (
      typeof found === 'object' &&
      found !== null &&
      Object.entries(want).every(([key, value]) => contains((found as Record<string, unknown>)[key], value))
    );
  }
  return found === want;
}

/** What falls short of the design in `rulesets`, one line each; empty when they match. */
export function auditRulesets(rulesets: RulesetBody[], input: RulesetInput): string[] {
  const problems: string[] = [];
  for (const want of desiredRulesets(input)) {
    const found = rulesets.find((r) => r.name === want.name);
    if (found === undefined) {
      problems.push(`${want.name}: missing`);
      continue;
    }
    if (!Array.isArray(found.bypass_actors)) {
      problems.push(`${want.name}: hides its bypass list; run this with admin rights`);
      continue;
    }
    const checks = found.rules
      .filter((r) => r.type === 'required_status_checks')
      .flatMap((r) => (r.parameters as unknown as ChecksParameters).required_status_checks);
    for (const check of checks) {
      if (check.integration_id === undefined) problems.push(`a required check counts from any app: ${check.context}`);
    }
    const { name, target, enforcement, conditions, rules, bypass_actors } = found;
    if (!contains({ name, target, enforcement, conditions, rules, bypass_actors }, want)) {
      problems.push(`${want.name}: differs from the design`);
    }
  }
  return problems;
}

export function desiredSettings(): { repository: Record<string, boolean | string>; immutableReleases: true } {
  return {
    repository: {
      allow_squash_merge: true,
      allow_merge_commit: false,
      allow_rebase_merge: false,
      squash_merge_commit_title: 'PR_TITLE',
      allow_auto_merge: true,
      delete_branch_on_merge: true,
    },
    immutableReleases: true,
  };
}

/** What a repository hosts: a starter (repo-template) deploys nothing; a web app deploys DEV, TEST and PROD. */
export type Kind = 'starter' | 'web';

type BranchPolicy = { protected_branches: boolean; custom_branch_policies: boolean } | null;

export interface EnvironmentBody {
  name: string;
  body: { deployment_branch_policy: BranchPolicy; can_admins_bypass?: false; reviewers?: { type: 'User'; id: number }[] };
  tagPolicies: string[];
}

/** An environment as GitHub reads it back, with its deployment branch and tag policies. */
export interface FoundEnvironment {
  name: string;
  deployment_branch_policy: BranchPolicy;
  /** GitHub's default, and its reading when the field is left out, is true. */
  can_admins_bypass?: boolean;
  protection_rules: { type: string; reviewers?: { type: string; reviewer: { id: number } }[]; [key: string]: unknown }[];
  branch_policies: { name: string; type: string }[];
}

const TAGS_ONLY = { protected_branches: false, custom_branch_policies: true };

/**
 * The CI design's only environments (Shyden, 2026-12-07: "the only environments are DEV, TEST, PROD"):
 * `dev` takes any branch, so every pull request can deploy its preview; `test` and `prod` take release
 * tags `v*` alone; `prod` holds the production credentials, so Shyden reviews every deploy to it. Admins
 * cannot bypass any environment's rules (GitHub lets them by default; Shyden, 2026-12-28, "on every project",
 * shyden-labs/repo-template#494), so no deploy skips the tag rule or the review. Self-review stays allowed: Shyden is the only reviewer, so a deploy he starts must be his to approve.
 */
export function desiredEnvironments(kind: Kind, reviewerId: number): EnvironmentBody[] {
  if (kind === 'starter') return [];
  return [
    { name: 'dev', body: { deployment_branch_policy: null, can_admins_bypass: false }, tagPolicies: [] },
    { name: 'test', body: { deployment_branch_policy: TAGS_ONLY, can_admins_bypass: false }, tagPolicies: ['v*'] },
    {
      name: 'prod',
      body: { deployment_branch_policy: TAGS_ONLY, can_admins_bypass: false, reviewers: [{ type: 'User', id: reviewerId }] },
      tagPolicies: ['v*'],
    },
  ];
}

const describeReviewers = (ids: number[]): string => (ids.length === 0 ? 'none' : ids.map((id) => `user ${id}`).join(', '));

/** Every way one found environment differs from what the design wants for it. */
function auditEnvironment(want: EnvironmentBody, env: FoundEnvironment): string[] {
  const problems: string[] = [];
  const policy = JSON.stringify(env.deployment_branch_policy);
  const wantPolicy = JSON.stringify(want.body.deployment_branch_policy);
  if (policy !== wantPolicy) problems.push(`${want.name}: deployment branch policy is ${policy}, wants ${wantPolicy}`);
  if (want.body.can_admins_bypass === false && env.can_admins_bypass !== false) {
    problems.push(`${want.name}: admins can bypass its rules, wants no bypass`);
  }
  const policies = env.branch_policies.map((p) => `${p.type} ${p.name}`).join(', ');
  const wantPolicies = want.tagPolicies.map((name) => `tag ${name}`).join(', ');
  if (want.tagPolicies.length > 0 && policies !== wantPolicies) {
    problems.push(`${want.name}: policies are ${policies}, wants ${wantPolicies}`);
  }
  const reviewers = env.protection_rules
    .filter((rule) => rule.type === 'required_reviewers')
    .flatMap((rule) => (rule.reviewers ?? []).map((r) => r.reviewer.id));
  const wantReviewers = (want.body.reviewers ?? []).map((r) => r.id);
  if (reviewers.join() !== wantReviewers.join()) {
    problems.push(`${want.name}: reviewers are ${describeReviewers(reviewers)}, wants ${describeReviewers(wantReviewers)}`);
  }
  return problems;
}

/** Every way the found environments differ from the design, each naming its environment. */
export function auditEnvironments(found: FoundEnvironment[], reviewerId: number, kind: Kind): string[] {
  const desired = desiredEnvironments(kind, reviewerId);
  const problems: string[] = [];
  for (const want of desired) {
    const env = found.find((e) => e.name === want.name);
    problems.push(...(env === undefined ? [`${want.name}: missing`] : auditEnvironment(want, env)));
  }
  // Never deleted here: an environment may hold secrets nobody can read back, so removing one is Shyden's call.
  // Its bypass is still named: no environment, listed or not, lets an admin skip its rules.
  for (const env of found) {
    if (desired.some((want) => want.name === env.name)) continue;
    problems.push(`unexpected environment ${env.name}`);
    if (env.can_admins_bypass !== false) problems.push(`${env.name}: admins can bypass its rules, wants no bypass`);
  }
  return problems;
}

/** The security settings as GitHub reads them back. */
export interface FoundSecurity {
  securityAndAnalysis: Record<string, { status: string } | undefined>;
  vulnerabilityAlerts: boolean;
  automatedSecurityFixes: { enabled: boolean; paused: boolean };
  codeScanningDefaultSetup: { state: string };
}

const SECRET_SCANNING = ['secret_scanning', 'secret_scanning_push_protection'] as const;

/**
 * The CI design's security settings for every repository: secret scanning with push protection, and CodeQL's
 * default setup. Dependabot alerts and security updates are switches with no body, turned on by their own calls.
 */
export function desiredSecurity(): {
  repository: { security_and_analysis: Record<(typeof SECRET_SCANNING)[number], { status: 'enabled' }> };
  codeScanningDefaultSetup: { state: 'configured' };
} {
  return {
    repository: {
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    },
    codeScanningDefaultSetup: { state: 'configured' },
  };
}

/** Every security setting that is not on, each by name. */
export function auditSecurity(found: FoundSecurity): string[] {
  const problems: string[] = [];
  for (const key of SECRET_SCANNING) {
    const status = found.securityAndAnalysis[key]?.status ?? 'missing';
    if (status !== 'enabled') problems.push(`${key} is ${status}, wants enabled`);
  }
  if (!found.vulnerabilityAlerts) problems.push('Dependabot alerts are off');
  if (!found.automatedSecurityFixes.enabled) problems.push('Dependabot security updates are off');
  else if (found.automatedSecurityFixes.paused) problems.push('Dependabot security updates are paused');
  const state = found.codeScanningDefaultSetup.state;
  if (state !== 'configured') problems.push(`CodeQL default setup is ${state}, wants configured`);
  return problems;
}

function parseArgs(args: string[]): { repo: string; kind: Kind; checks: RequiredCheck[]; releaseAppId: number } {
  const [repo, ...rest] = args;
  if (repo === undefined || !/^[^/\s]+\/[^/\s]+$/.test(repo) || rest.length % 2 !== 0) throw new Error(USAGE);
  const checks: RequiredCheck[] = [];
  const kinds: string[] = [];
  const apps: number[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const value = rest[i + 1] as string;
    if (rest[i] === '--kind') {
      kinds.push(value);
      continue;
    }
    if (rest[i] === '--release-app') {
      if (!/^\d+$/.test(value)) throw new Error(USAGE);
      apps.push(Number(value));
      continue;
    }
    const match = /^(.+)=(\d+)$/.exec(value);
    if (rest[i] !== '--check' || match === null) throw new Error(USAGE);
    checks.push({ context: match[1] as string, integrationId: Number(match[2]) });
  }
  const [kind] = kinds;
  const [releaseAppId] = apps;
  if (checks.length === 0 || kinds.length !== 1 || (kind !== 'starter' && kind !== 'web')) throw new Error(USAGE);
  if (releaseAppId === undefined || apps.length !== 1) throw new Error(USAGE);
  return { repo, kind, checks, releaseAppId };
}

/** gh's JSON answer; a write GitHub answers with no body (204) gives `undefined`. */
function gh(args: string[], input?: string): unknown {
  const text = execFileSync(toolPath('gh'), args, { encoding: 'utf8', input });
  return text === '' ? undefined : JSON.parse(text);
}

const fallsShort = (what: string, problems: string[]): Error => new Error(`read back, ${what}:\n  ${problems.join('\n  ')}`);

/** Turns every security setting on, reads each back, and fails naming any still off. */
function setSecurity(repo: string): void {
  const { repository, codeScanningDefaultSetup } = desiredSecurity();
  gh(['api', '-X', 'PATCH', `repos/${repo}`, '--input', '-'], JSON.stringify(repository));
  gh(['api', '-X', 'PUT', `repos/${repo}/vulnerability-alerts`]);
  gh(['api', '-X', 'PUT', `repos/${repo}/automated-security-fixes`]);
  gh(['api', '-X', 'PATCH', `repos/${repo}/code-scanning/default-setup`, '--input', '-'], JSON.stringify(codeScanningDefaultSetup));
  const { security_and_analysis } = gh(['api', `repos/${repo}`]) as { security_and_analysis?: FoundSecurity['securityAndAnalysis'] };
  // GitHub answers 204 when Dependabot alerts are on and 404 when they are off; gh exits non-zero on the 404.
  let vulnerabilityAlerts = true;
  try {
    gh(['api', `repos/${repo}/vulnerability-alerts`]);
  } catch {
    vulnerabilityAlerts = false;
  }
  const problems = auditSecurity({
    securityAndAnalysis: security_and_analysis ?? {},
    vulnerabilityAlerts,
    automatedSecurityFixes: gh(['api', `repos/${repo}/automated-security-fixes`]) as FoundSecurity['automatedSecurityFixes'],
    codeScanningDefaultSetup: gh(['api', `repos/${repo}/code-scanning/default-setup`]) as FoundSecurity['codeScanningDefaultSetup'],
  });
  if (problems.length > 0) throw fallsShort('security falls short', problems);
}

/** Writes the kind's environments, adding each tag policy only where missing (GitHub refuses a duplicate). */
function writeEnvironments(repo: string, kind: Kind): number {
  if (kind === 'starter') return 0;
  const reviewerId = (gh(['api', `users/${REVIEWER}`]) as { id: number }).id;
  for (const env of desiredEnvironments(kind, reviewerId)) {
    const path = `repos/${repo}/environments/${encodeURIComponent(env.name)}`;
    gh(['api', '-X', 'PUT', path, '--input', '-'], JSON.stringify(env.body));
    if (env.tagPolicies.length === 0) continue;
    const { branch_policies } = gh(['api', `${path}/deployment-branch-policies?per_page=100`]) as FoundEnvironment;
    for (const name of env.tagPolicies) {
      if (branch_policies.some((p) => p.name === name && p.type === 'tag')) continue;
      gh(['api', '-X', 'POST', `${path}/deployment-branch-policies`, '--input', '-'], JSON.stringify({ name, type: 'tag' }));
    }
  }
  return reviewerId;
}

/** Every environment of the repository, each with its deployment branch and tag policies. */
function readEnvironments(repo: string): FoundEnvironment[] {
  // One page of 100, GitHub's largest: a count above what came back fails rather than audit a partial list.
  const { total_count, environments } = gh(['api', `repos/${repo}/environments?per_page=100`]) as {
    total_count: number;
    environments: Omit<FoundEnvironment, 'branch_policies'>[];
  };
  if (total_count > environments.length) {
    throw new Error(
      `read back, GitHub counts ${total_count} environments but answered ${environments.length}; rerun once fewer than 101 exist`,
    );
  }
  return environments.map((env) => ({
    ...env,
    branch_policies:
      env.deployment_branch_policy === null
        ? []
        : (
            gh(['api', `repos/${repo}/environments/${encodeURIComponent(env.name)}/deployment-branch-policies?per_page=100`]) as {
              branch_policies: { name: string; type: string }[];
            }
          ).branch_policies.map(({ name, type }) => ({ name, type })),
  }));
}

/** The one person every `prod` deploy waits for. */
const REVIEWER = 'ShydenMcM';

export function main(args: string[]): number {
  const { repo, kind, checks, releaseAppId } = parseArgs(args);
  const input = { checks, releaseAppId };
  // Repository rulesets only: an organization's rulesets cannot be changed here.
  const list = () => gh(['api', `repos/${repo}/rulesets?includes_parents=false`]) as { id: number; name: string }[];
  const existing = list();
  const desired = desiredRulesets(input);
  const savedIds: number[] = [];
  // The new rulesets are written before any old one goes, so main is never left unprotected.
  for (const body of desired) {
    const before = existing.find((r) => r.name === body.name);
    const write =
      before === undefined
        ? ['api', '-X', 'POST', `repos/${repo}/rulesets`, '--input', '-']
        : ['api', '-X', 'PUT', `repos/${repo}/rulesets/${before.id}`, '--input', '-'];
    savedIds.push((gh(write, JSON.stringify(body)) as { id: number }).id);
    process.stdout.write(`${body.name}: ${before === undefined ? 'create' : 'update'}\n`);
  }
  // Every ruleset that applies to a branch applies at once, so an old one left in place could clash
  // with the design (develop's merge-commit-only main-merges against main's squash-only).
  const isOld = (r: { name: string }) => !desired.some((d) => d.name === r.name);
  for (const old of existing.filter(isOld)) {
    gh(['api', '-X', 'DELETE', `repos/${repo}/rulesets/${old.id}`]);
    process.stdout.write(`${old.name}: delete\n`);
  }
  const leftOver = list()
    .filter(isOld)
    .map((r) => `${r.name}: still there`);
  const rulesetProblems = [
    ...leftOver,
    ...auditRulesets(
      savedIds.map((id) => gh(['api', `repos/${repo}/rulesets/${id}`]) as RulesetBody),
      input,
    ),
  ];
  if (rulesetProblems.length > 0) throw fallsShort('the rulesets fall short', rulesetProblems);

  const { repository } = desiredSettings();
  gh(['api', '-X', 'PATCH', `repos/${repo}`, '--input', '-'], JSON.stringify(repository));
  const saved = gh(['api', `repos/${repo}`]) as Record<string, unknown>;
  const settingProblems = Object.entries(repository)
    .filter(([key, want]) => saved[key] !== want)
    .map(([key, want]) => `${key} is ${String(saved[key])}, wants ${String(want)}`);
  if (settingProblems.length > 0) throw fallsShort('the repository falls short', settingProblems);

  gh(['api', '-X', 'PUT', `repos/${repo}/immutable-releases`]);
  if (!(gh(['api', `repos/${repo}/immutable-releases`]) as { enabled: boolean }).enabled) {
    throw new Error('read back, immutable releases are off');
  }
  setSecurity(repo);
  const reviewerId = writeEnvironments(repo, kind);
  const environmentProblems = auditEnvironments(readEnvironments(repo), reviewerId, kind);
  if (environmentProblems.length > 0) throw fallsShort('the environments fall short', environmentProblems);
  const environments =
    kind === 'starter'
      ? 'environments as a starter: none'
      : `environments as a web app: dev (any branch), test and prod (v* tags), prod reviewed by ${REVIEWER}`;
  process.stdout.write(
    `${repo}: rulesets main, hotfix/* and release-tags read back as designed; squash merging, auto-merge, merged-branch deletion and immutable releases on.\n` +
      `${repo}: secret scanning with push protection, Dependabot alerts and security updates, and CodeQL default setup on; ${environments}.\n` +
      'Last step, by hand (no API sets it): Settings > Actions > Policies > New policy (Active, All workflows), tick "Require lockfile".\n',
  );
  return 0;
}

await runIfEntry(import.meta.url, main);
