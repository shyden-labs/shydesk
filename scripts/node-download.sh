#!/usr/bin/env bash
# Puts Node in the runner's tool cache, where actions/setup-node finds it and downloads nothing
# (shyden-labs/shydesk#408):
#
#   scripts/node-download.sh <version> [<download site>]
#
# setup-node puts no time limit on its own download, so one stall ran out its whole step. Here a
# failed or stalled download is tried again: up to 3 times, 15 s apart, each failure named, failing
# only at the limit (Shyden, 2026-12-13). At most 3 x 70 s + 2 x 15 s = 4 minutes, inside the
# step's 5. The archive must match the SHA-256 published beside it.
set -euo pipefail

version=$1
site=${2:-https://nodejs.org/dist}/v$version
archive=node-v$version-linux-x64.tar.xz
# setup-node takes this folder for Node only when the .complete file stands beside it.
home=$RUNNER_TOOL_CACHE/node/$version/x64

if [[ -f "$home.complete" ]]; then
  echo "Node $version is already in the tool cache"
  exit 0
fi

fetch() {
  local seconds=$1 file=$2
  curl --fail --silent --show-error --location --connect-timeout 10 --max-time "$seconds" --output "$RUNNER_TEMP/$file" "$site/$file"
}

download() {
  fetch 10 SHASUMS256.txt &&
    fetch 60 "$archive" &&
    (cd "$RUNNER_TEMP" && grep "  $archive\$" SHASUMS256.txt | sha256sum --check --strict) &&
    rm -rf "$home" &&
    mkdir -p "$home" &&
    tar -xJf "$RUNNER_TEMP/$archive" -C "$home" --strip-components=1 &&
    touch "$home.complete"
}

for attempt in 1 2 3; do
  if download; then
    echo "Node $version downloaded on try $attempt of 3"
    exit 0
  fi
  echo "::warning::Download $attempt of 3 of Node $version failed"
  [[ "$attempt" == 3 ]] || sleep 15
done
echo "::error::Node $version could not be downloaded in 3 tries"
exit 1
