# Static checks: typecheck, lint, format

Every code file is typechecked, linted and format-checked (issue shyden-labs/repo-template#61). A
finding fails the build: CI's `checks / verify` job runs each one as a named step, after the install
(`scripts/npm-ci.ts`) and before the unit suite.

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit -p .` over every `.ts` and `.js` file |
| `npm run lint` | ESLint with no warnings allowed |
| `npm run format:check` | Prettier's check; `npm run format` rewrites |

### Before each commit

`.husky/pre-commit` formats and lints the staged files only (husky and lint-staged; the config is
`lint-staged` in `package.json`): Prettier writes every staged file and puts it back in the commit, then
ESLint checks the staged code, and a finding stops the commit. `npm install` (or `npm ci`) installs it:
the `prepare` script runs husky, which points git's `core.hooksPath` at `.husky/_`. No hook runs before a
push, and no hook runs a test suite: run `npm run test:unit` by hand before each push, and leave every
other suite to CI (shyden-labs/repo-template#292).

### One hook's checks at a time

On Shyden's Mac, several sessions' hook checks once ran side by side and froze
it (shyden-labs/repo-template#229). So the hook first waits its turn in the
machine-wide queue, `~/.claude/scripts/test-lock.zsh`, then runs every check
it always runs. A commit that already holds the queue (the lock sets
`TEST_LOCK_HELD`) goes straight on, and a machine without the queue runs the
checks at once. Nothing is skipped either way. Every git hook a project adds
(commit-msg and the rest) copies the same lines from `.husky/pre-commit`, with
its own command in place of `npx lint-staged --concurrent false`.

## Settings, and why

- **`tsconfig.json`** is `strict`, with `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. Node runs these files by stripping types, so
  nothing is emitted and only erasable syntax is allowed
  (`erasableSyntaxOnly`). Relative imports name their `.ts` file, as Node
  needs (`nodenext`).
- **`eslint.config.js`** takes every rule from `@shyden-labs/eslint-config`,
  repo-template's shared package (shyden-labs/repo-template#391), so every
  project lints the same way and a rule change arrives by Dependabot. The
  package applies `@eslint/js` recommended and typescript-eslint's
  `strictTypeChecked`, with type information; an unused disable comment is an
  error, and two options are named (numbers in template strings, rest
  siblings in unused variables). This repository adds no rule of its own: it
  leaves out generated folders and tells ESLint that `public/**/*.js` runs in
  a browser (`globals.browser`), so the undefined-name rule stays on there.
  The config is `.js` because ESLint needs the `jiti` package to load a `.ts`
  config.
- **`package.json` `prettier`** names `@shyden-labs/eslint-config/prettier`,
  which formats at width 140 with single quotes. The width was measured: over every code and config file, 140 changed the fewest lines
  (1,623, against 1,625 at 160, 2,016 at 120 and 3,176 at 100).
  `.prettierignore` leaves out files that tools write (`package-lock.json`,
  `coverage/`) and Markdown, which is prose kept as written.

## When a check finds something

Fix it in the code. A disable comment, a `@ts-ignore` or an `as any` hides the
finding; a cast is used only to state an invariant the types cannot see, with a
comment saying what it is.

No exemption exists: a disable comment, or a rule loosened in
`eslint.config.js`, needs the operator's ruling first.

`tests/unit/lint-config.test.ts` pins the lint config's own choices.
