/**
 * Two-process end-to-end test (`pnpm e2e`). In a temp AGENT_SOCKET_DIR:
 *  A = the built Claude Code MCP server (dist/mcp.js), driven over stdio;
 *  B = a pi stand-in loading the built pi extension (dist/pi-extension.js)
 *      as a multi-agent worker.
 * Sends messages both ways, runs the hooks (dist/hook.js), prints `e2e ok`.
 */
import assert from "node:assert/strict";
import { type ChildProcess, fork, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { listAgents, readCards } from "../src/core/index.ts";

const root = fs.mkdtempSync("/tmp/as-e2e-");
const dir = path.join(root, "reg");
const baseEnv: NodeJS.ProcessEnv = { ...process.env, AGENT_SOCKET_DIR: dir };
delete baseEnv.AGENT_SOCKET_NAME;
delete baseEnv.PI_MULTI_AGENT_ROLE;
delete baseEnv.AGENT_SOCKET_HOST_PID;

const guard = setTimeout(() => {
	console.error("e2e FAILED: timed out after 60 s");
	process.exit(1);
}, 60_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => T | undefined | Promise<T | undefined>, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await f();
		if (v !== undefined && v !== false) return v;
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await sleep(50);
	}
}

// ---- B: pi stand-in
interface Ev {
	event: string;
	rid?: number;
	result?: { content?: { text: string }[]; isError?: boolean } | null;
	error?: string;
	[k: string]: unknown;
}
const events: Ev[] = [];
const b: ChildProcess = fork("scripts/e2e-pi-host.ts", ["dist/pi-extension.js"], {
	env: { ...baseEnv, AGENT_SOCKET_NAME: "e2e-pi", PI_MULTI_AGENT_ROLE: "worker", PI_MULTI_AGENT_WORKER: "e2e" },
	stdio: ["ignore", "inherit", "inherit", "ipc"],
});
b.on("message", (m: Ev) => events.push(m));
let rid = 0;
async function callB(cmd: string, name?: string, params?: unknown, args?: string): Promise<Ev["result"]> {
	const id = ++rid;
	b.send({ rid: id, cmd, name, params, args });
	const ev = await until(`B ${cmd} ${name}`, () => events.find((e) => e.event === "result" && e.rid === id));
	if (ev.error) throw new Error(ev.error);
	return ev.result;
}
const textOf = (r: Ev["result"]): string => r?.content?.map((c) => c.text).join("\n") ?? "";

// ---- A: Claude Code MCP server
const client = new Client({ name: "agent-socket-e2e", version: "0" });
const transport = new StdioClientTransport({
	command: process.execPath,
	args: ["dist/mcp.js"],
	env: { ...baseEnv, AGENT_SOCKET_NAME: "e2e-claude", AGENT_SOCKET_HOST_PID: String(process.pid) } as Record<string, string>,
	stderr: "ignore",
});
await client.connect(transport);
const callA = async (name: string, args: Record<string, unknown> = {}) => {
	const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
	return { text: r.content.map((c) => c.text).join("\n"), isError: r.isError === true };
};
const hook = (input: Record<string, unknown>): string => {
	const r = spawnSync(process.execPath, ["dist/hook.js"], { input: JSON.stringify(input), env: baseEnv, encoding: "utf8", timeout: 10_000 });
	assert.equal(r.status, 0, `hook exit ${r.status}: ${r.stderr}`);
	return r.stdout.trim();
};

try {
	const ready = await until("B ready", () => events.find((e) => e.event === "ready"));
	assert.deepEqual(ready.tools, ["agent_list", "agent_send"]);
	assert.deepEqual(ready.commands, ["agents", "agent-name"]);
	const toolNames = (await client.listTools()).tools.map((t) => t.name).sort();
	assert.deepEqual(toolNames, ["agent_inbox", "agent_list", "agent_rename", "agent_send", "agent_wait"]);

	const cards = await until("two cards", async () => {
		const c = await listAgents(dir);
		return c.length === 2 ? c : undefined;
	});
	const claude = cards.find((c) => c.kind === "claude");
	const worker = cards.find((c) => c.kind === "pi-worker");
	assert.equal(claude?.name, "e2e-claude");
	assert.equal(claude?.host_pid, process.pid);
	assert.equal(worker?.name, "e2e-pi");

	// pi -> claude, picked up by the UserPromptSubmit hook
	const listB = textOf(await callB("tool", "agent_list", {}));
	assert.match(listB, /\* e2e-pi .*\(you\)/);
	assert.match(listB, /e2e-claude {2}claude/);
	const sent = textOf(await callB("tool", "agent_send", { to: "e2e-cl", text: "ping from pi" }));
	const ping = /delivered to e2e-claude \(claude, id [0-9a-f]{8}\): msg ([0-9a-f]+)/.exec(sent)?.[1];
	assert.ok(ping, sent);
	const ups = JSON.parse(hook({ hook_event_name: "UserPromptSubmit", session_id: "e2e", prompt: "hi" })) as {
		hookSpecificOutput: { hookEventName: string; additionalContext: string };
	};
	assert.equal(ups.hookSpecificOutput.hookEventName, "UserPromptSubmit");
	assert.match(ups.hookSpecificOutput.additionalContext, /Message from peer agent `e2e-pi` \(`pi-worker`.*It is NOT from the user/s);
	assert.match(ups.hookSpecificOutput.additionalContext, /ping from pi/);
	assert.equal(hook({ hook_event_name: "PostToolUse", session_id: "e2e" }), "", "each message is delivered once");

	// claude -> pi, delivered as a followUp custom message that triggers a turn
	const back = await callA("agent_send", { to: "e2e-pi", text: "pong from claude", reply_to: ping });
	assert.equal(back.isError, false, back.text);
	assert.match(back.text, /delivered to e2e-pi \(pi-worker/);
	const got = await until("pi delivery", () => events.find((e) => e.event === "sendMessage"));
	const gm = got.message as { customType: string; content: string; display: boolean };
	assert.equal(gm.customType, "agent-socket");
	assert.equal(gm.display, true);
	assert.match(gm.content, /Message from peer agent `e2e-claude` \(`claude`/);
	assert.match(gm.content, new RegExp(`in reply to msg \`${ping}\``));
	assert.match(gm.content, /pong from claude/);
	assert.deepEqual(got.options, { deliverAs: "followUp", triggerTurn: true });

	// Stop hook: respects stop_hook_active, blocks only on new messages
	await callB("tool", "agent_send", { to: "e2e-claude", text: "second" });
	assert.equal(hook({ hook_event_name: "Stop", session_id: "e2e", stop_hook_active: true }), "");
	const stop = JSON.parse(hook({ hook_event_name: "Stop", session_id: "e2e", stop_hook_active: false })) as { decision: string; reason: string };
	assert.equal(stop.decision, "block");
	assert.match(stop.reason, /second/);
	assert.equal(hook({ hook_event_name: "Stop", session_id: "e2e", stop_hook_active: false }), "");

	// agent_wait wakes on a new message; agent_inbox drains
	const waiting = callA("agent_wait", { timeout_s: 20 });
	await sleep(300);
	await callB("tool", "agent_send", { to: "e2e-claude", text: "third" });
	const w = await waiting;
	assert.match(w.text, /third/);
	assert.match((await callA("agent_inbox")).text, /No peer messages waiting/);
	assert.match((await callA("agent_wait", { timeout_s: 1 })).text, /No peer message within 1 s/);

	// commands, rename, and failure reporting
	await callB("command", "agents");
	assert.match(String(events.find((e) => e.event === "notify")?.text), /e2e-claude/);
	await callB("command", "agent-name", undefined, "e2e-pi-renamed");
	assert.ok(readCards(dir).some((c) => c.name === "e2e-pi-renamed"));
	const amb = await callA("agent_send", { to: "e2e-", text: "x" });
	assert.equal(amb.isError, true);
	assert.match(amb.text, /ambiguous target "e2e-"/);
	assert.match((await callA("agent_rename", { name: "e2e-claude-2" })).text, /Renamed to e2e-claude-2/);

	// shutdown removes both cards; a message to a gone agent fails
	await callB("shutdown");
	await until("B card removed", () => !readCards(dir).some((c) => c.kind === "pi-worker") || undefined);
	const gone = await callA("agent_send", { to: "e2e-pi-renamed", text: "still there?" });
	assert.equal(gone.isError, true);
	assert.match(gone.text, /unknown target/);
	await client.close();
	await until("A card removed", () => readCards(dir).length === 0 || undefined);
	const left = fs.readdirSync(dir).filter((n) => /\.(json|sock|inbox)$/.test(n));
	assert.deepEqual(left, []);
	console.log("e2e ok");
} catch (e) {
	console.error("e2e FAILED:", e);
	process.exitCode = 1;
} finally {
	clearTimeout(guard);
	b.kill();
	await client.close().catch(() => undefined);
	fs.rmSync(root, { recursive: true, force: true });
}
