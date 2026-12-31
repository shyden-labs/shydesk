# Cloudflare API tokens (issue shyden-labs/shydesk#514)

Each Cloudflare account holds only the API tokens a deploy needs, each with the
fewest permission groups that work (least privilege: GitHub's
[security hardening guide](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)
and Cloudflare's [API token docs](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)).
A token is a GitHub environment secret, `CLOUDFLARE_API_TOKEN`, never a
repository secret, so a workflow reaches it only through its environment.

## No token reads customer files

No token holds an R2 permission group (on the live account, once Shyden has
edited `shydesk-production-deploy`: issue shyden-labs/shydesk#514 AC2). Cloudflare's
[R2 authentication page](https://developers.cloudflare.com/r2/api/tokens/)
says `Workers R2 Storage Write` can read, write and list every object, and an
API token can be used as S3 credentials, so such a token would be a key to every
customer attachment. The Worker reaches the attachments bucket through its own
`FILES` binding instead, and a deploy of a Worker with an R2 binding needs no R2
permission (measured on DEV, 31 Dec 2026: deploy-dev run 52925298844, then an
upload and a read through the DEV support form; issue shyden-labs/shydesk#514).

## The tokens

| Account | Token | GitHub environment | Permission groups | Why each is needed |
|---|---|---|---|---|
| ShyDesk (live) | `shydesk-production-deploy` | `production` (Shyden approves every run) | Workers Scripts Write, D1 Write | Workers Scripts Write uploads the Worker and its secrets; D1 Write applies the database migrations (`d1 migrations apply` in deploy-prod). Account Settings Read is not needed: the workflow names the account in `CLOUDFLARE_ACCOUNT_ID`, and the DEV token deploys without it. |
| ShyDesk Non-Prod | `shydesk-github-dev-deploy` | `dev` | Workers Scripts Write, D1 Write | The same deploy and migrations for DEV. |
| ShyDesk Non-Prod | `shydesk-github-ci-d1` | none | D1 Write | Not used: no workflow names it and Cloudflare shows it never used. To be revoked. |

Pull requests run deploy-dev as a rehearsal in the `dev-rehearsal`
environment, which holds no token.

## Checking the tokens

Run on each account, and check the list against the table above:

```sh
CLOUDFLARE_ACCOUNT_ID=<account id> cf accounts tokens list
```

Tokens a user made for themselves do not show in an account's list; they are
under R2 > Manage API tokens and My Profile > API Tokens in the dashboard.
