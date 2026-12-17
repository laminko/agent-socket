#!/bin/sh
# Fast path for the Claude Code hooks. Starting Node costs about 70 ms on every
# tool call; this check costs about 4 ms. Node runs only when an inbox holds a
# message, or when AGENT_SOCKET_DEBUG=1 (so the debug log stays complete).
# The glob is wider than the hook's own check; Node makes the exact check.
d="${AGENT_SOCKET_DIR:-$HOME/.agent-socket}"
case "$d" in
"~") d="$HOME" ;;
"~/"*) d="$HOME/${d#\~/}" ;;
esac
if [ "$AGENT_SOCKET_DEBUG" != "1" ]; then
	pending=0
	for f in "$d"/*.inbox/*.json; do
		if [ -e "$f" ]; then
			pending=1
			break
		fi
	done
	if [ "$pending" = 0 ]; then
		# Read the hook input so Claude Code never writes to a closed pipe.
		cat >/dev/null
		exit 0
	fi
fi
exec node "$(dirname "$0")/../dist/hook.js" "$@"
