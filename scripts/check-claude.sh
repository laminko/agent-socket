#!/usr/bin/env bash
# Acceptance check 5: Claude Code, run once with --plugin-dir claude-plugin,
# registers a card with kind "claude" in a temp AGENT_SOCKET_DIR.
# One cheap real run (-p, haiku, no session persistence). While it runs, a
# peer message is sent to it, to see which hook delivers it.
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
test -f "$REPO/claude-plugin/dist/mcp.js" || (cd "$REPO" && node scripts/build.mjs)
ROOT="$(mktemp -d /tmp/as-cc-XXXXXX)"
export AGENT_SOCKET_DIR="$ROOT/reg" AGENT_SOCKET_DEBUG=1
unset AGENT_SOCKET_NAME AGENT_SOCKET_HOST_PID
mkdir -p "$ROOT/work"
CLI="node $REPO/dist/cli.js"

$CLI listen --name probe --kind pi >"$ROOT/probe.jsonl" 2>&1 &
PROBE=$!

cd "$ROOT/work"
claude -p "Reply with one short sentence. If an agent-socket peer message asks you to include a word, include it." \
  --plugin-dir "$REPO/claude-plugin" --model haiku --no-session-persistence \
  --output-format json >"$ROOT/claude.json" 2>"$ROOT/claude.err" &
CLAUDE=$!
( sleep 240; kill "$CLAUDE" 2>/dev/null ) &
WATCH=$!; disown "$WATCH"

card=""
for _ in $(seq 1 600); do
  card=$(grep -l '"kind":"claude"' "$AGENT_SOCKET_DIR"/*.json 2>/dev/null | head -1)
  [ -n "$card" ] && break
  kill -0 "$CLAUDE" 2>/dev/null || break
  sleep 0.1
done
if [ -n "$card" ]; then
  node -e '
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log("card:", JSON.stringify({ kind: c.kind, name: c.name, host_pid_is_claude: c.host_pid === Number(process.argv[2]), mcp_pid_differs: c.pid !== c.host_pid }));
  ' "$card" "$CLAUDE"
  id=$(basename "$card" .json)
  $CLI send --from probe "$id" "agent-socket check: include the word pineapple in your reply. No tool call is needed."
else
  echo "card: NONE (claude exited or timed out)"
fi

wait "$CLAUDE"; rc=$?
kill "$WATCH" 2>/dev/null
echo "claude exit=$rc"
node -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  console.log("claude result:", JSON.stringify({ is_error: r.is_error, num_turns: r.num_turns, pineapple: /pineapple/i.test(r.result ?? ""), result: String(r.result ?? "").slice(0, 160) }));
' "$ROOT/claude.json" 2>/dev/null || { echo "claude stdout/stderr tail:"; tail -c 600 "$ROOT/claude.json" "$ROOT/claude.err"; }
echo "hook log (key names and flags only):"
cat "$AGENT_SOCKET_DIR/hook-debug.log" 2>/dev/null || echo "  (none)"
sleep 1
echo "claude cards left after exit: $(grep -l '"kind":"claude"' "$AGENT_SOCKET_DIR"/*.json 2>/dev/null | wc -l | tr -d ' ')"
kill "$PROBE" 2>/dev/null; wait "$PROBE" 2>/dev/null
echo "real ~/.agent-socket exists: $([ -e "$HOME/.agent-socket" ] && echo yes || echo no)"
rm -rf "$ROOT"
[ -n "$card" ] && echo "claude load ok" || { echo "claude load FAILED"; exit 1; }
