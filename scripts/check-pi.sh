#!/usr/bin/env bash
# Acceptance check 4: pi, run once with the extension (no global install),
# lists agent_list and agent_send. No model call: pi runs in RPC mode with
# only the two explicit extensions (-ne), offline, without a session file.
set -euo pipefail
cd "$(dirname "$0")/.."
test -f dist/pi-extension.js || node scripts/build.mjs
export AGENT_SOCKET_DIR="$(mktemp -d /tmp/as-pi-XXXXXX)/reg"
trap 'rm -rf "$(dirname "$AGENT_SOCKET_DIR")"' EXIT
out=$( { echo '{"id":"c1","type":"get_commands"}'; sleep 3; } |
  timeout 60 pi --mode rpc -ne --offline --no-session \
    -e ./dist/pi-extension.js -e ./scripts/pi-probe.ts 2>&1 || true)
echo "$out" | grep '^PROBE' || true
left=$(ls "$AGENT_SOCKET_DIR" 2>/dev/null | grep -c '\.json$' || true)
echo "cards left after exit: $left"
if echo "$out" | grep -q '^PROBE active-tools: .*agent_list.*agent_send\|^PROBE active-tools: .*agent_send.*agent_list'; then
  echo "pi load ok"
else
  echo "pi load FAILED"; echo "$out" | tail -20; exit 1
fi
