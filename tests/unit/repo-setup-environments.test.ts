import { describe, it, expect } from 'vitest';
import {
  auditEnvironments,
  auditSecurity,
  desiredEnvironments,
  desiredSecurity,
  type FoundEnvironment,
  type FoundSecurity,
} from '../../scripts/repo-setup.ts';

/**
 * The environments and security settings repo-setup gives a repository (shyden-labs/repo-template#315; the
 * CI design: "the only environments are DEV, TEST, PROD"). `dev` takes any branch; `test` and `prod` take
 * release tags `v*` only; `prod` needs Shyden as reviewer. A starter (repo-template) deploys nothing, so it
 * has none.
 */

const SHYDEN = 4242;

/** An environment as GitHub's GET answers it, built from what the design wants. */
function found(name: string, overrides: Partial<FoundEnvironment> = {}): FoundEnvironment {
  const tagOnly = { protected_branches: false, custom_branch_policies: true };
  return {
    name,
    deployment_branch_policy: name === 'dev' ? null : tagOnly,
    // GitHub's default is true; every environment is set to false, so no admin skips its rules
    // (shyden-labs/repo-template#494).
    can_admins_bypass: false,
    protection_rules: name === 'prod' ? [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: SHYDEN } }] }] : [],
    branch_policies: name === 'dev' ? [] : [{ name: 'v*', type: 'tag' }],
    ...overrides,
  };
}
const ALL_WEB = () => [found('dev'), found('test'), found('prod')];

describe('desiredEnvironments', () => {
  it('gives a web app dev on any branch, and test and prod on v* tags, with Shyden reviewing prod and no admin bypass on any', () => {
    expect(desiredEnvironments('web', SHYDEN)).toEqual([
      { name: 'dev', body: { deployment_branch_policy: null, can_admins_bypass: false }, tagPolicies: [] },
      {
        name: 'test',
        body: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, can_admins_bypass: false },
        tagPolicies: ['v*'],
      },
      {
        name: 'prod',
        body: {
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
          can_admins_bypass: false,
          reviewers: [{ type: 'User', id: SHYDEN }],
        },
        tagPolicies: ['v*'],
      },
    ]);
  });

  it('gives a starter no environment', () => {
    expect(desiredEnvironments('starter', SHYDEN)).toEqual([]);
  });
});

describe('auditEnvironments', () => {
  it('finds nothing wrong with a web app set up as designed', () => {
    expect(auditEnvironments(ALL_WEB(), SHYDEN, 'web')).toEqual([]);
  });

  it('finds nothing wrong with a starter that has no environment', () => {
    expect(auditEnvironments([], SHYDEN, 'starter')).toEqual([]);
  });

  it('names a missing environment', () => {
    expect(auditEnvironments([found('dev'), found('test')], SHYDEN, 'web')).toEqual(['prod: missing']);
  });

  it('names an environment outside the kind, and never treats it as fine', () => {
    expect(auditEnvironments([...ALL_WEB(), found('dev-rehearsal')], SHYDEN, 'web')).toEqual(['unexpected environment dev-rehearsal']);
    expect(auditEnvironments([found('sonarcloud')], SHYDEN, 'starter')).toEqual(['unexpected environment sonarcloud']);
  });

  it('names a dev environment limited to some branches', () => {
    const dev = found('dev', { deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } });
    expect(auditEnvironments([dev, found('test'), found('prod')], SHYDEN, 'web')).toEqual([
      'dev: deployment branch policy is {"protected_branches":true,"custom_branch_policies":false}, wants null',
    ]);
  });

  it('names a test environment open to every branch', () => {
    const test = found('test', { deployment_branch_policy: null });
    expect(auditEnvironments([found('dev'), test, found('prod')], SHYDEN, 'web')).toEqual([
      'test: deployment branch policy is null, wants {"protected_branches":false,"custom_branch_policies":true}',
    ]);
  });

  it('names a prod environment whose policies allow a branch, or lack the v* tag', () => {
    const prod = found('prod', { branch_policies: [{ name: 'main', type: 'branch' }] });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual(['prod: policies are branch main, wants tag v*']);
  });

  it('names a prod environment without Shyden as reviewer', () => {
    const prod = found('prod', { protection_rules: [] });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual(['prod: reviewers are none, wants user 4242']);
  });

  it('names a prod environment reviewed by someone else as well', () => {
    const prod = found('prod', {
      protection_rules: [
        {
          type: 'required_reviewers',
          reviewers: [
            { type: 'User', reviewer: { id: SHYDEN } },
            { type: 'User', reviewer: { id: 7 } },
          ],
        },
      ],
    });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual([
      'prod: reviewers are user 4242, user 7, wants user 4242',
    ]);
  });

  it('names a reviewer on an environment that should have none', () => {
    const test = found('test', {
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: SHYDEN } }] }],
    });
    expect(auditEnvironments([found('dev'), test, found('prod')], SHYDEN, 'web')).toEqual(['test: reviewers are user 4242, wants none']);
  });

  it('names a prod environment whose rules an admin can bypass', () => {
    const prod = found('prod', { can_admins_bypass: true });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual([
      'prod: admins can bypass its rules, wants no bypass',
    ]);
  });

  it('names a dev environment whose rules an admin can bypass (shyden-labs/repo-template#494)', () => {
    const dev = found('dev', { can_admins_bypass: true });
    expect(auditEnvironments([dev, found('test'), found('prod')], SHYDEN, 'web')).toEqual([
      'dev: admins can bypass its rules, wants no bypass',
    ]);
  });

  it('names an environment outside the design whose rules an admin can bypass', () => {
    const extra = found('dev-ci', { can_admins_bypass: true });
    expect(auditEnvironments([...ALL_WEB(), extra], SHYDEN, 'web')).toEqual([
      'unexpected environment dev-ci',
      'dev-ci: admins can bypass its rules, wants no bypass',
    ]);
  });

  it('reads a bypass setting GitHub leaves out as its default, which lets admins bypass', () => {
    const { can_admins_bypass: _dropped, ...test } = found('test');
    expect(auditEnvironments([found('dev'), test, found('prod')], SHYDEN, 'web')).toEqual([
      'test: admins can bypass its rules, wants no bypass',
    ]);
  });

  it('reads a reviewers rule that lists nobody as no reviewer', () => {
    const prod = found('prod', { protection_rules: [{ type: 'required_reviewers' }] });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual(['prod: reviewers are none, wants user 4242']);
  });

  it('reads a protection rule of another type as no reviewer', () => {
    const prod = found('prod', { protection_rules: [{ type: 'wait_timer', wait_timer: 5 }] });
    expect(auditEnvironments([found('dev'), found('test'), prod], SHYDEN, 'web')).toEqual(['prod: reviewers are none, wants user 4242']);
  });
});

/** The security settings as GitHub reads them back when all are on. */
function security(overrides: Partial<FoundSecurity> = {}): FoundSecurity {
  return {
    securityAndAnalysis: {
      secret_scanning: { status: 'enabled' },
      secret_scanning_push_protection: { status: 'enabled' },
    },
    vulnerabilityAlerts: true,
    automatedSecurityFixes: { enabled: true, paused: false },
    codeScanningDefaultSetup: { state: 'configured' },
    ...overrides,
  };
}

describe('desiredSecurity', () => {
  it('turns on secret scanning with push protection, and configures CodeQL default setup', () => {
    expect(desiredSecurity()).toEqual({
      repository: {
        security_and_analysis: {
          secret_scanning: { status: 'enabled' },
          secret_scanning_push_protection: { status: 'enabled' },
        },
      },
      codeScanningDefaultSetup: { state: 'configured' },
    });
  });
});

describe('auditSecurity', () => {
  it('finds nothing wrong when every setting is on', () => {
    expect(auditSecurity(security())).toEqual([]);
  });

  it('names secret scanning when it is off', () => {
    const off = security({
      securityAndAnalysis: {
        secret_scanning: { status: 'disabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    });
    expect(auditSecurity(off)).toEqual(['secret_scanning is disabled, wants enabled']);
  });

  it('names push protection when GitHub leaves it out', () => {
    const missing = security({ securityAndAnalysis: { secret_scanning: { status: 'enabled' } } });
    expect(auditSecurity(missing)).toEqual(['secret_scanning_push_protection is missing, wants enabled']);
  });

  it('names Dependabot alerts when they are off', () => {
    expect(auditSecurity(security({ vulnerabilityAlerts: false }))).toEqual(['Dependabot alerts are off']);
  });

  it('names Dependabot security updates when they are off or paused', () => {
    expect(auditSecurity(security({ automatedSecurityFixes: { enabled: false, paused: false } }))).toEqual([
      'Dependabot security updates are off',
    ]);
    expect(auditSecurity(security({ automatedSecurityFixes: { enabled: true, paused: true } }))).toEqual([
      'Dependabot security updates are paused',
    ]);
  });

  it('names CodeQL default setup when it is not configured', () => {
    expect(auditSecurity(security({ codeScanningDefaultSetup: { state: 'not-configured' } }))).toEqual([
      'CodeQL default setup is not-configured, wants configured',
    ]);
  });
});
