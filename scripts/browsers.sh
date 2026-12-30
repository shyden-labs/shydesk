#!/usr/bin/env bash
# Runs the end-to-end suite against a local ShyDesk in the browsers named, then proves that each of them
# ran every test, with the same assertions, and skipped none (shyden-labs/shydesk#424):
#
#   scripts/browsers.sh <browser>...
#
# repo-template's `browsers` check calls it through `npm run test:browsers` (Chromium, Chrome, Firefox and
# Edge, on Linux) and `npm run test:browsers:webkit` (WebKit, on macOS).
set -euo pipefail

projects=()
for browser in "$@"; do projects+=(--project "$browser"); done

# The local ShyDesk's own log says what it answered, so a red suite names its cause (shyden-labs/shydesk#473).
# repo-template's check keeps test-results/ when a run fails, so the log goes there on every exit.
trap 'if [ -f .e2e-runs/shydesk.log ]; then mkdir -p test-results && cp .e2e-runs/shydesk.log test-results/; fi' EXIT

./node_modules/.bin/playwright test "${projects[@]}"

# Read after the run: the suite's set-up empties .e2e-runs when it starts.
./node_modules/.bin/playwright test "${projects[@]}" --list --reporter=json > .e2e-runs/playwright-list.json
./node_modules/.bin/one-suite --group "desktop=$(IFS=,; echo "$*")" \
  --list .e2e-runs/playwright-list.json \
  --report .e2e-runs/playwright-report.json \
  --assertions .e2e-runs/assertions.json
