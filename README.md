# ShyDesk

[![Shyden's coding progress](https://progress.shyden.co.uk/card.svg)](https://progress.shyden.co.uk)

A free, self-hostable support desk, released under the Apache-2.0 licence.
Customers ask for help through a hosted web form, with photo and short video
attachments, and follow their request through a private link. Staff work each
product's tickets in one desk, with canned replies and a read-only media viewer.
Reports, punishments and appeals sent from inside products follow in Release 2.

It runs on Cloudflare's free tier (Workers, D1, R2, Durable Objects, Turnstile,
Access) and sends no-reply notification emails over SMTP (port 587, STARTTLS)
through a mailbox the operator already has. Anything specific to one deployment, such as domains and products, is
configuration, so anyone can run their own copy for free.

Progress toward v1, refreshed from the project board at each work session:
[ShyDesk progress](https://claude.ai/artifact/4x75bUW86DpHypMn4HhTzg).

The approved design is
[`docs/superpowers/specs/2026-11-03-shydesk-v1-design.md`](docs/superpowers/specs/2026-11-03-shydesk-v1-design.md).
The app itself is being built; this repository currently holds its design, CI
and project tooling.

## What is here

| File | What it does |
| --- | --- |
| `.github/workflows/ci.yml` | On every pull request and every push to `develop`: install, `npm audit` (any known vulnerability fails), typecheck, lint, format check and unit tests (`build-and-test`), then coverage as one overall threshold over the TypeScript under `scripts/` (`coverage`). Its first step fails unless the default branch is `develop`. |
| `.github/dependabot.yml` | Version updates for npm, GitHub Actions and the Node pin, each targeting `develop`. |
| `docker/node/Dockerfile` | CI's one exact Node version (`FROM node:<major>.<minor>.<patch>`), bumped by Dependabot as a pull request of its own (shyden-labs/repo-template#143). |
| `scripts/npm-ci.ts` | Every workflow installs through it: `npm ci` that fails on any warning npm prints, naming each line (shyden-labs/repo-template#140). |
| `.github/workflows/sonarcloud.yml`, `scripts/sonar-verdict.ts`, `docs/sonarcloud.md` | A reusable SonarCloud scan whose quality gate blocks the pull request. |
| `.github/workflows/check-release-cut.yml`, `scripts/release-cut.ts`, `docs/release-cut.md` | Proves each pull request into `main` lands exactly a release cut CI tested. |
| `.github/workflows/deploy-prod.yml` | Deploys production, only when started by hand from a release version tag `vX.Y.Z`, and only after Shyden approves it in the `production` environment. A merge to `main` never deploys production (shyden-labs/shydesk#375). See [Deploying production](#deploying-production). |
| `.github/workflows/deploy-dev.yml`, `scripts/deploy-dev.ts` | Every merge into `develop` deploys to dev and every pull request rehearses it. Until the app exists it deploys nothing, and fails naming any changed file that would need a deploy (shyden-labs/shydesk#7). |
| `scripts/develop-history.ts`, `.githooks/pre-push`, `ci.yml` "The branch contains main" | Every branch takes `main` in by a merge before its checks (the hook merges and stops; CI fails a pull request whose branch lacks it), and `develop` takes a merge commit only when it brings in `main` (shyden-labs/shydesk#364, copying shyden-labs/repo-template#236). |
| `scripts/branch-rules-setup.ts` | Sets the `develop` (squash, or a merge commit bringing in `main`) and `main` (merge commit only) rulesets, every required check pinned to GitHub Actions, head-branch deletion, rebase merging off and lets every branch deploy to the `dev` environment, and reads each back. |
| `scripts/board-*.ts`, `scripts/file-story.ts`, `.github/ISSUE_TEMPLATE/story.yml`, `docs/project-board.md` | The project board: filing stories, Estimate and Priority fields, the next ticket, progress, and orphaned In Progress tickets. |
| `tests/unit/supply-chain.test.ts` | Actions pinned to SHAs, Dependabot covering every ecosystem and targeting `develop`, Node read from the Dockerfile. |
| `tests/unit/licences.test.ts`, `tests/unit/licences.ts` | Every package in `package-lock.json` has a licence the global rule accepts: permissive, LGPL and MPL pass, GPL, AGPL, SSPL and unknown refused (shyden-labs/repo-template#169). |
| `tsconfig.json`, `eslint.config.js`, `package.json` `prettier`, `.githooks/pre-push`, `docs/static-checks.md` | Strict typecheck, lint and format, in CI and before every push; lint and format settings come from `@shyden-labs/eslint-config`. |
| `package.json` `overrides` | `minimatch` held at 11.0.31, past its advisories GHSA-g3hv-75wg-m249 and GHSA-p9q2-3w37-w9wr (checked by `tests/unit/minimatch-advisory.test.ts`, shyden-labs/shydesk#505), until eslint and typescript-eslint accept minimatch 11 themselves; then remove it (shyden-labs/repo-template#154). |
| `LICENSE`, `NOTICE` | Apache-2.0, the ASF's text verbatim in `LICENSE`; the copyright line in `NOTICE`, as the ASF advises (shyden-labs/repo-template#147). |

## The rules

1. **Pin actions to full commit SHAs**, with a trailing `# vX.Y.Z` comment so a Dependabot bump is reviewable.
2. **Dependabot covers every ecosystem and `github-actions`, targeting `develop`.**
3. **`develop` is the default branch**, because GitHub opens Dependabot security fixes against the default branch only.
4. **Warnings are build failures**: a vite or node warning fails the unit run.
5. **A unit test runs in under 1 s and starts no process and opens no connection** (`tests/setup/unit-refusal.ts`).
6. **Comments and docs cite issues in full**, as `owner/repo#N`, never a bare `#N` (`tests/unit/issue-refs.test.ts`; shyden-labs/repo-template#146). A repository made from this template copies every file, so a template reference such as `shyden-labs/repo-template#115` keeps pointing at the template's issue, and the new repository cites its own issues the same way. Test titles and messages are strings and are left as they are.

## Deploying production

A merge to `main` never deploys production (Shyden, 2026-12-08; shyden-labs/shydesk#375). Production is deployed only by hand, from a release version tag:

1. In GitHub, open **Actions > deploy-prod > Run workflow**.
2. Under **Use workflow from**, choose **Tags** and the release tag, `vX.Y.Z`, then **Run workflow**.
3. The run waits in the `production` environment until Shyden approves it. Only then does it check out that tag's commit, apply the D1 migrations and deploy the Worker.

**Rolling back** is the same run started from an earlier tag, and it waits for the same approval. A run started from anything other than a `vX.Y.Z` tag fails at its first step, naming the ref. A tag whose commit is not on `main` fails too, before anything is installed. The `production` environment lets only version tags deploy, so a branch cannot get past it.

## After each deploy

The smoke runs after a deploy has finished, never before a merge, to prove the environment just deployed is healthy (Shyden, 2026-11-30; shyden-labs/shydesk#340, copied from shyden-labs/repo-template#243). Pre-merge suites are called end-to-end, journey or integration, never smoke, and a test fails if any workflow job, package script, script or git hook outside the smoke uses the word. When a deploy finishes, the smoke checks the environment it deployed (DEV or production) is healthy, and a failed smoke fails the deploy run.

- **When it runs.** `deploy-dev.yml` calls `.github/workflows/smoke.yml` as its last job, `smoke-dev`, with the dev Worker's address (`https://shydesk.shydesk-non-prod.workers.dev`). The Worker stays up between deploys, so the address is named on every run and the smoke checks it whether or not the run changed it. A failed smoke fails the deploy run, naming each check that broke and what it got. `deploy-prod.yml` runs the same checks (`scripts/smoke.ts`, `smoke-checks.json`) as its last steps, after the deploy, against the live Worker at `https://shydesk.dpdns.org`: in the same job, as repo-template's `promote-prod.yml` does, so they need no second approval, and no step after the deploy reads a secret (shyden-labs/shydesk#460). TEST deploys will call the smoke too (shyden-labs/shydesk#336, shyden-labs/shydesk#345). A pull request's deploy rehearsal runs it against `tests/fixtures/smoke-site`, served on 127.0.0.1, so the step's own lines run on the pull request's commit.
- **What it checks.** `smoke-checks.json` lists ShyDesk's checks: `/health` answers `{"ok":true}`, and `/embed.js` serves the support piece. Its `ceilingSeconds` (1 to 300) is 60. Each check has a unique `name` and a `path` starting with one `/`. The kinds are `page` (the page answers 200 and holds `marker`), `signin` (the same, and it holds a sign-in form) and `ready` (in headless Chromium, the element with `role` and accessible name `label` comes to read `text`). All checks run at once under one ceiling, with no retry, and no redirect is followed. Whether the piece draws on a product's page is each product's own smoke, reading its `data-state` (shyden-labs/shydesk#339). The `ready` kind imports Chromium from the `playwright` package, declared beside `@playwright/test`.
- **DEV doors.** On a `dev.` host the smoke first swaps the `dev` environment's Access service token (secrets `DEV_PASS_CLIENT_ID` and `DEV_PASS_CLIENT_SECRET`, variable `DEV_PASS_SIGNIN`) for a 1-hour machine pass for that host alone (`scripts/smoke-pass.ts`), before anything is installed. ShyDesk's dev Worker is on `workers.dev`, not a `dev.` host, so it needs no pass until its DEV door lands (shyden-labs/shydesk#302). The pass is masked, sent as `X-Dev-Pass` to that host only, and never printed.

## Development

1. `npm ci && npm run test:unit`.
2. Before each push: `npm run test:unit`. The pre-push hook runs format, lint and typecheck.
3. Stories live on the ShyDesk Stories board; `docs/project-board.md` describes filing and progress.
