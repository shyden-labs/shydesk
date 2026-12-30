# SonarCloud

Every repository runs SonarCloud on every pull request, and a failed quality
gate blocks it (issue shyden-labs/repo-template#27). Shyden ruled on 2026-10-18 that a scan
that does not run must fail, and that a failed gate must block the pull
request. Every finding is fixed as SonarCloud suggests; none is excluded.

## What the template gives you

- repo-template's `.github/workflows/sonarcloud.yml`, a reusable workflow that
  `pull-request.yml` calls at a release, with one job,
  `sonarcloud`. It fails when `SONAR_TOKEN` is missing, then scans with
  `SonarSource/sonarqube-scan-action`, reading the coverage report that
  `checks.yml`'s `verify` job uploads in the same run (artifact
  `coverage-lcov`). It runs no npm, so the token never shares a job with a
  dependency install.
- It is kept apart from `checks.yml` so that only the real pull-request run
  calls it: the self-test's stand-in projects have no SonarCloud project, and
  a job turned off by an input would show as skipped, which never counts as
  green (issue shyden-labs/repo-template#292).
- The gate is SonarCloud's own check, `SonarCloud Code Analysis`, posted by
  its GitHub App (id 12526) and required by the branch ruleset: no step of
  ours reads the gate.
- The scan treats `tests/` as tests and every other tracked path as code, so
  the two sets are disjoint and nothing is excluded.

## One-time setup for a new repository

1. On [sonarcloud.io](https://sonarcloud.io), sign in with GitHub, open the
   `shyden-labs` organisation, choose **Analyze new project**, and pick the
   repository. Note the project key (usually `shyden-labs_<repo>`). If the
   repository isn't listed, follow **GitHub app configuration** on that page
   and add it to the SonarQubeCloud app's repository access.
2. In the project, open **Administration → Analysis Method** and turn
   **Automatic Analysis** off: CI runs the scan.
3. In **Administration → New Code**, set the new-code definition to
   **Previous version**, or to the branch your project diffs against.
4. Under **My Account → Security**, generate a token. Store it as the
   repository Actions secret `SONAR_TOKEN`, and as the Dependabot secret
   `SONAR_TOKEN` too: a Dependabot run receives Dependabot secrets only, and
   Dependabot pull requests are scanned too. Record its expiry as the
   repository variable `SONAR_TOKEN_EXPIRES`.
5. Call the workflow from the pull-request workflow after `checks`, and make
   `sonarcloud / sonarcloud` and `SonarCloud Code Analysis` (app 12526)
   required checks:

   ```yaml
   sonarcloud:
     needs: checks
     permissions:
       contents: read
       pull-requests: read
     uses: $/.github/workflows/sonarcloud.yml
     with:
       sonar-organization: shyden-labs
       sonar-project-key: shyden-labs_<repo>
       sonar-sources: <every tracked path but the tests>
       sonar-tests: tests
     secrets:
       sonar-token: ${{ secrets.SONAR_TOKEN }}
   ```

## Confirmed by the first real scan

repo-template's PR shyden-labs/repo-template#160 (2026-10-31) showed that
uncovered code planted on a pull request fails the gate, as it should:
`new_coverage is 0.0, which fails LT 80`.
