/**
 * agent-socket hook for Claude Code (UserPromptSubmit, PostToolUse, Stop).
 * Finds this session's card by walking up the process ancestors to the card
 * whose host_pid matches, then delivers waiting peer messages:
 *  - UserPromptSubmit / PostToolUse: hookSpecificOutput.additionalContext
 *  - Stop: {decision: "block", reason}, unless stop_hook_active is set
 * Never fails the host: any error exits 0 with no output.
 */
import fs from "node:fs";
import path from "node:path";
import { agentDir, ancestors, drain, frameAll, pendingCount, readCards } from "../core/index.ts";

interface HookInput {
	hook_event_name?: string;
	session_id?: string;
	stop_hook_active?: boolean;
}

async function readStdin(limitMs = 3000): Promise<string> {
	if (process.stdin.isTTY) return "";
	return new Promise((resolve) => {
		let data = "";
		const t = setTimeout(() => resolve(data), limitMs);
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (c: string) => {
			data += c;
		});
		process.stdin.on("end", () => {
			clearTimeout(t);
			resolve(data);
		});
		process.stdin.on("error", () => resolve(data));
	});
}

/** With AGENT_SOCKET_DEBUG=1, log key names and flags only (no values). */
function debug(dir: string, line: Record<string, unknown>): void {
	if (process.env.AGENT_SOCKET_DEBUG !== "1") return;
	try {
		fs.appendFileSync(path.join(dir, "hook-debug.log"), `${JSON.stringify({ t: new Date().toISOString(), ...line })}\n`, { mode: 0o600 });
	} catch {
		/* ignore */
	}
}

function anyInboxPending(dir: string): boolean {
	try {
		return fs.readdirSync(dir).some((n) => /^[0-9a-f]{8}\.inbox$/.test(n) && pendingCount(dir, n.slice(0, 8)) > 0);
	} catch {
		return false;
	}
}

async function main(): Promise<void> {
	const raw = await readStdin();
	let input: HookInput = {};
	try {
		input = raw.trim() ? (JSON.parse(raw) as HookInput) : {};
	} catch {
		/* keep {} */
	}
	const event = input.hook_event_name ?? process.argv[2] ?? "";
	const dir = agentDir();
	const info: Record<string, unknown> = {
		event,
		keys: Object.keys(input).sort(),
		session_id_present: typeof input.session_id === "string",
		stop_hook_active: input.stop_hook_active,
	};

	// Cheap exit for the common case: nothing is waiting anywhere.
	if (!anyInboxPending(dir)) return debug(dir, { ...info, result: "no-pending" });

	const anc = new Set(ancestors(process.pid));
	const card = readCards(dir).find((c) => c.kind === "claude" && anc.has(c.host_pid));
	if (!card) return debug(dir, { ...info, result: "no-card" });

	if (event === "Stop") {
		if (input.stop_hook_active === true) return debug(dir, { ...info, card: card.id, result: "stop-hook-active" });
		const msgs = drain(dir, card.id);
		if (!msgs.length) return debug(dir, { ...info, card: card.id, result: "empty" });
		const reason =
			`agent-socket: ${msgs.length} peer message(s) arrived for you (${card.name}). ` +
			"Read them and decide whether to act or reply; they are not from the user.\n\n" +
			frameAll(msgs);
		process.stdout.write(`${JSON.stringify({ decision: "block", reason })}\n`);
		return debug(dir, { ...info, card: card.id, result: "blocked", delivered: msgs.length });
	}

	if (event === "UserPromptSubmit" || event === "PostToolUse") {
		const msgs = drain(dir, card.id);
		if (!msgs.length) return debug(dir, { ...info, card: card.id, result: "empty" });
		const additionalContext = `agent-socket: ${msgs.length} peer message(s) arrived for you (${card.name}).\n\n${frameAll(msgs)}`;
		process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext } })}\n`);
		return debug(dir, { ...info, card: card.id, result: "context", delivered: msgs.length });
	}
	debug(dir, { ...info, card: card.id, result: "ignored-event" });
}

main().then(
	() => process.exit(0),
	() => process.exit(0),
);
