export type Kind = "pi" | "pi-worker" | "claude";
export const KINDS: readonly Kind[] = ["pi", "pi-worker", "claude"];

/** Registry card, written to `<dir>/<id>.json`. */
export interface Card {
	v: 1;
	id: string;
	name: string;
	kind: Kind;
	cwd: string;
	/** Process that owns the socket (pi itself, or the Claude Code MCP server). */
	pid: number;
	/** The agent process the user talks to (pi itself, or the Claude Code process). */
	host_pid: number;
	/** ISO timestamp. */
	started: string;
	sock: string;
}

export interface Peer {
	id: string;
	name: string;
	kind: Kind;
	cwd: string;
}

export interface WireMsg {
	v: 1;
	type: "msg";
	id: string;
	from: Peer;
	to: string;
	ts: string;
	text: string;
	reply_to?: string;
}

export interface Ack {
	v: 1;
	type: "ack";
	id: string;
	ok: boolean;
	error?: string;
}

export interface SendResult {
	to: { id: string; name: string; kind: Kind };
	msg_id: string;
	ok: boolean;
	error?: string;
}
