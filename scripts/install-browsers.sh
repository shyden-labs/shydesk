#!/usr/bin/env bash
# ShyDesk's copy of repo-template's browser install, scripts/install-browsers.sh at 50c0f97
# (shyden-labs/repo-template#492, shyden-labs/repo-template#553), kept until ShyDesk's CI calls the template's
# workflows (shyden-labs/shydesk#374; copied for shyden-labs/shydesk#527). Run in the project's folder:
#
#   BROWSERS='<names or empty>' CHANNELS='<branded channels>' INSTALL_FLAGS='<flags>' bash scripts/install-browsers.sh
#
# With BROWSERS, it installs those alone; without, every browser the config can use, then each branded channel.
# INSTALL_FLAGS is ShyDesk's only addition: words added to each named browser's install, such as --only-shell for
# the smoke checks' headless Chromium.
# A failed or stalled install is a failed download, tried again within this step, each failure named, failing at
# the third (Shyden, 2026-12-13). Each try has its own limit, so a hung download is named and tried again
# instead of holding the step until its timeout (measured 2026-12-27: a try hung for 20 minutes, printing nothing;
# AWS Builders' Library, "Timeouts, retries, and backoff with jitter"). A whole install took 19 to 71 s on the
# self-test's runners, so a try gets 180 s. Each try's output is shown as it runs.
set -uo pipefail

TRY_SECONDS="${INSTALL_TRY_SECONDS:-180}"
PAUSE_SECONDS="${INSTALL_PAUSE_SECONDS:-30}"
TRIES=3
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

# Every process under PID, children first, from Linux's ps.
descendants() {
  local child
  for child in $(ps -o pid= --ppid "$1"); do
    echo "$child"
    descendants "$child"
  done
}

# Runs a command under the try's limit; exit 124 or 142: timed out.
# On Linux with passwordless sudo, as GitHub's runners have, a watchdog stops the try as root: Playwright's
# --with-deps runs apt through `sudo -- sh -c`, sudo hands a signal only to that shell, and the runner's user cannot
# signal root's processes, so apt lived on holding tee's pipe and a 180 s try ran for 20 minutes
# (shyden-labs/repo-template#553). The watchdog sends TERM to the try and every process under it, then KILL to any
# still there after 10 s.
# Without sudo, GNU timeout stops the whole process group; GitHub's macOS image has no coreutils, so there Perl's
# alarm stops the command.
limited() {
  if [ "$(uname -s)" = Linux ] && sudo -n true 2>/dev/null; then
    local pid watchdog code expired
    expired="$(mktemp)"
    rm -f "$expired"
    "$@" &
    pid=$!
    (
      sleep "$TRY_SECONDS"
      : >"$expired"
      local -a tree later
      mapfile -t tree < <(echo "$pid" && descendants "$pid")
      sudo -n kill -TERM "${tree[@]}" 2>/dev/null
      for _ in 1 2 3 4 5 6 7 8 9 10; do
        ps -o pid= -p "$(IFS=, && echo "${tree[*]}")" >/dev/null || exit 0
        sleep 1
      done
      mapfile -t later < <(descendants "$pid")
      sudo -n kill -KILL "${tree[@]}" "${later[@]}" 2>/dev/null
    ) >/dev/null 2>&1 &
    watchdog=$!
    wait "$pid"
    code=$?
    # A try that ended well as its limit came is not counted as timed out.
    if [ -e "$expired" ] && [ "$code" != 0 ]; then
      wait "$watchdog"
      rm -f "$expired"
      return 124
    fi
    pkill -P "$watchdog" 2>/dev/null
    kill "$watchdog" 2>/dev/null
    wait "$watchdog" 2>/dev/null
    rm -f "$expired"
    return "$code"
  elif command -v timeout >/dev/null 2>&1; then
    timeout --kill-after=10 "$TRY_SECONDS" "$@"
  else
    perl -e 'alarm shift @ARGV; exec @ARGV or die "cannot run $ARGV[0]: $!\n"' "$TRY_SECONDS" "$@"
  fi
}

# Where a timed-out try's apt download stood, as ", about N kB/s from HOST": the sizes of the packages apt's "Get:"
# lines started (apt counts kB as 1000 bytes), over the try's limit. Nothing when apt printed no "Get:" line.
apt_speed() {
  awk -v seconds="$TRY_SECONDS" '
    /^Get:[0-9]+ [a-z]+:\/\// {
      host = $2
      sub(/^[a-z]+:\/\//, "", host)
      sub(/\/.*/, "", host)
      if (match($0, /\[[0-9.,]+ [kMG]?B\]$/)) {
        split(substr($0, RSTART + 1, RLENGTH - 2), size, " ")
        gsub(",", "", size[1])
        bytes += size[1] * (size[2] == "kB" ? 1e3 : size[2] == "MB" ? 1e6 : size[2] == "GB" ? 1e9 : 1)
      }
    }
    END { if (host != "") printf ", about %d kB/s from %s", bytes / 1000 / seconds + 0.5, host }
  ' "$log"
}

try() {
  local what="$1" attempt code reason
  shift
  for ((attempt = 1; attempt <= TRIES; attempt++)); do
    limited "$@" 2>&1 | tee "$log"
    code="${PIPESTATUS[0]}"
    if [ "$code" = 0 ]; then return 0; fi
    # A branded channel already on the runner is not reinstalled: Playwright refuses without --force.
    if grep -q "is already installed on the system" "$log"; then
      echo "$what is already installed"
      return 0
    fi
    if [ "$code" = 124 ] || [ "$code" = 142 ] || [ "$code" = 137 ]; then reason="timed out after $TRY_SECONDS s$(apt_speed)"; else reason="failed"; fi
    echo "::warning::Installing $what, try $attempt of $TRIES, $reason"
    [ "$attempt" = "$TRIES" ] || sleep "$PAUSE_SECONDS"
  done
  echo "::error title=browsers::$what could not be installed in $TRIES tries"
  return 1
}

playwright=./node_modules/.bin/playwright
# Split into words; the ${flags[@]+...} form adds nothing when it is empty, even under set -u in bash 3.2.
flags=()
read -r -a flags <<<"${INSTALL_FLAGS:-}"
if [ -n "${BROWSERS:-}" ]; then
  for browser in $BROWSERS; do
    try "$browser" "$playwright" install --with-deps ${flags[@]+"${flags[@]}"} "$browser" || exit 1
  done
  exit 0
fi
try "Playwright's browsers" "$playwright" install --with-deps || exit 1
for channel in ${CHANNELS:-}; do
  try "the $channel channel" "$playwright" install --with-deps "$channel" || exit 1
done
