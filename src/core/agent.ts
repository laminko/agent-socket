import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { removeAgentFiles, writeCard } from "./cards.ts";
import { GONE_CODES, type SendError, sendRaw } from "./client.ts";
import { agentDir, cardPath, checkSockPath, ensureDir, ID_RE, randomId, sockPath } from "./paths.ts";
import { ack, checkMsg, MAX_LINE_BYTES, textTooLarge, TIMEOUT_MS } from "./protocol.ts";
import { listAgents } from "./registry.ts";
import { resolveTarget } from "./resolve.ts";
import type { Ack, Card, Kind, Peer, SendResult, WireMsg } from "./types.ts";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Agents still open in this process, removed by one shared exit handler. */
const openAgents = new Map<string, string>(); // id -> dir
let exitHookInstalled = false;
function trackForExit(dir: string, id: string): void {
	openAgents.set(id, dir);
	if (exitHookInstalled) return;
	exitHookInstalled = true;
	process.on("exit", () => {
		for (const [i, d] of openAgents) removeAgentFiles(d, i);
	});
}

export function checkName(name: string): string | undefined {
	if (!NAME_RE.test(name)) return `invalid name "${name}": use 1-64 of A-Z a-z 0-9 . _ -, starting with a letter or digit`;
	if (ID_RE.test(name)) return `invalid name "${name}": it looks like an agent id`;
	return undefined;
}

export function defaultName(kind: Kind, cwd: string, id: string): string {
	const base =
		path
			.basename(cwd)
			.replace(/[^A-Za-z0-9._-]+/g, "-")
			.replace(/^[^A-Za-z0-9]+/, "")
			.slice(0, 40) || "root";
	return `${kind}-${base}-${id.slice(0, 4)}`;
}

export interface StartOptions {
	kind: Kind;
	cwd: string;
	onMessage: (msg: WireMsg) => void | Promise<void>;
	/** Default: `${AGENT_SOCKET_DIR:-~/.agent-socket}`. */
	dir?: string;
	/** Default: `AGENT_SOCKET_NAME`, else `<kind>-<cwd basename>-<id4>`. */
	name?: string;
	pid?: number;
	hostPid?: number;
	env?: NodeJS.ProcessEnv;
}

export interface Agent {
	readonly dir: string;
	readonly card: Card;
	peer(): Peer;
	list(): Promise<Card[]>;
	send(to: string, text: string, replyTo?: string): Promise<SendResult[]>;
	rename(name: string): Promise<Card>;
	close(): void;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const t = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
		p.then(
			(v) => {
				clearTimeout(t);
				resolve(v);
			},
			(e) => {
				clearTimeout(t);
				reject(e);
			},
		);
	});
}

/** Serve one connection: read one line, deliver it, answer with one ack. */
function serve(conn: net.Socket, self: () => Card, onMessage: StartOptions["onMessage"]): void {
	const chunks: Buffer[] = [];
	let size = 0;
	let handled = false;
	const reply = (a: Ack) => conn.end(`${JSON.stringify(a)}\n`);
	conn.setTimeout(TIMEOUT_MS, () => conn.destroy());
	conn.on("error", () => {
		/* peer hung up */
	});
	conn.on("data", (chunk: Buffer) => {
		if (handled) return;
		chunks.push(chunk);
		size += chunk.length;
		const all = Buffer.concat(chunks);
		const nl = all.indexOf(10);
		if (nl < 0) {
			if (size > MAX_LINE_BYTES) {
				handled = true;
				reply(ack("", `message too large: over ${MAX_LINE_BYTES} bytes; text is limited to 64 KiB`));
			}
			return;
		}
		handled = true;
		let msg: WireMsg;
		try {
			msg = JSON.parse(all.subarray(0, nl).toString("utf8")) as WireMsg;
		} catch {
			reply(ack("", "invalid JSON"));
			return;
		}
		const id = typeof msg?.id === "string" ? msg.id : "";
		const bad = checkMsg(msg);
		if (bad) return reply(ack(id, bad));
		if (msg.to !== self().id) return reply(ack(id, `wrong recipient: this is ${self().id}`));
		withTimeout(Promise.resolve().then(() => onMessage(msg)), TIMEOUT_MS - 1000, "delivery").then(
			() => reply(ack(id)),
			(e: Error) => reply(ack(id, `delivery failed: ${e.message}`)),
		);
	});
}

/** Send `text` from `from` to `to` (id, name, unique name prefix, or `*`). */
export async function sendFrom(
	dir: string,
	from: Peer,
	to: string,
	text: string,
	replyTo?: string,
): Promise<SendResult[]> {
	const big = textTooLarge(text);
	if (big) throw new Error(`refused: ${big}`);
	const cards = await listAgents(dir, { probe: false, selfId: from.id });
	const targets = resolveTarget(cards, to, from.id);
	return Promise.all(
		targets.map(async (c): Promise<SendResult> => {
			const msg: WireMsg = {
				v: 1,
				type: "msg",
				id: randomId(6),
				from,
				to: c.id,
				ts: new Date().toISOString(),
				text,
				...(replyTo ? { reply_to: replyTo } : {}),
			};
			const base = { to: { id: c.id, name: c.name, kind: c.kind }, msg_id: msg.id };
			try {
				const a = await sendRaw(c.sock, msg);
				return a.ok ? { ...base, ok: true } : { ...base, ok: false, error: a.error ?? "refused" };
			} catch (e) {
				const err = e as SendError;
				if (GONE_CODES.has(err.code)) {
					removeAgentFiles(dir, c.id);
					return { ...base, ok: false, error: `agent ${c.name} (${c.id}) is gone: its socket refuses connections; its card was removed` };
				}
				return { ...base, ok: false, error: err.message };
			}
		}),
	);
}

export function formatResults(results: SendResult[]): string {
	return results
		.map((r) =>
			r.ok
				? `delivered to ${r.to.name} (${r.to.kind}, id ${r.to.id}): msg ${r.msg_id}`
				: `FAILED to ${r.to.name} (${r.to.kind}, id ${r.to.id}): ${r.error}`,
		)
		.join("\n");
}

/** Register, listen on `<id>.sock` (0600) and write `<id>.json`. */
export async function startAgent(o: StartOptions): Promise<Agent> {
	const env = o.env ?? process.env;
	const dir = o.dir ?? agentDir(env);
	checkSockPath(sockPath(dir, "00000000"));
	ensureDir(dir);
	const existing = await listAgents(dir);

	let id = randomId();
	while (fs.existsSync(cardPath(dir, id)) || fs.existsSync(sockPath(dir, id))) id = randomId();

	const envName = env.AGENT_SOCKET_NAME?.trim();
	const wanted = o.name ?? (envName || defaultName(o.kind, o.cwd, id));
	const bad = checkName(wanted);
	if (bad) throw new Error(`agent-socket: ${bad}`);
	const name = existing.some((c) => c.name === wanted) ? `${wanted}-${id.slice(0, 4)}` : wanted;

	const sock = sockPath(dir, id);
	let card: Card = {
		v: 1,
		id,
		name,
		kind: o.kind,
		cwd: o.cwd,
		pid: o.pid ?? process.pid,
		host_pid: o.hostPid ?? process.pid,
		started: new Date().toISOString(),
		sock,
	};

	const server = net.createServer((conn) => serve(conn, () => card, o.onMessage));
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(sock, () => {
			server.off("error", reject);
			resolve();
		});
	});
	server.on("error", () => {
		/* keep serving */
	});
	fs.chmodSync(sock, 0o600);
	writeCard(dir, card);

	let closed = false;
	trackForExit(dir, id);

	return {
		dir,
		get card() {
			return card;
		},
		peer: () => ({ id: card.id, name: card.name, kind: card.kind, cwd: card.cwd }),
		list: () => listAgents(dir, { selfId: id }),
		send: (to, text, replyTo) => sendFrom(dir, { id: card.id, name: card.name, kind: card.kind, cwd: card.cwd }, to, text, replyTo),
		async rename(newName: string) {
			const n = newName.trim();
			const err = checkName(n);
			if (err) throw new Error(err);
			const taken = (await listAgents(dir, { selfId: id })).find((c) => c.name === n && c.id !== id);
			if (taken) throw new Error(`name "${n}" is taken by ${taken.kind} agent ${taken.id}`);
			card = { ...card, name: n };
			writeCard(dir, card);
			return card;
		},
		close() {
			if (closed) return;
			closed = true;
			openAgents.delete(id);
			server.close();
			removeAgentFiles(dir, id);
		},
	};
}
