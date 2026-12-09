import { KINDS, type Ack, type Kind, type WireMsg } from "./types.ts";

/** Largest accepted `text`, in UTF-8 bytes. */
export const MAX_TEXT_BYTES = 64 * 1024;
/** Largest accepted line; JSON escaping can grow text up to 6x. */
export const MAX_LINE_BYTES = MAX_TEXT_BYTES * 6 + 16 * 1024;
/** Connect, send and ack each time out after this. */
export const TIMEOUT_MS = 5000;

export function textTooLarge(text: string): string | undefined {
	const n = Buffer.byteLength(text);
	return n > MAX_TEXT_BYTES ? `text is ${n} bytes; the limit is ${MAX_TEXT_BYTES} (64 KiB)` : undefined;
}

export function ack(id: string, error?: string): Ack {
	return error === undefined ? { v: 1, type: "ack", id, ok: true } : { v: 1, type: "ack", id, ok: false, error };
}

const isStr = (x: unknown): x is string => typeof x === "string";

/** Validate a parsed message; returns an error string, or undefined when valid. */
export function checkMsg(m: unknown): string | undefined {
	if (!m || typeof m !== "object") return "message is not an object";
	const o = m as Record<string, unknown>;
	if (o.v !== 1) return "unsupported version";
	if (o.type !== "msg") return "unsupported type";
	if (!isStr(o.id) || !o.id) return "missing id";
	if (!isStr(o.to) || !isStr(o.ts)) return "missing to or ts";
	if (!isStr(o.text)) return "missing text";
	if (o.reply_to !== undefined && !isStr(o.reply_to)) return "bad reply_to";
	const f = o.from as Record<string, unknown> | undefined;
	if (!f || !isStr(f.id) || !isStr(f.name) || !isStr(f.cwd) || !KINDS.includes(f.kind as Kind)) {
		return "bad from";
	}
	return textTooLarge(o.text);
}

export function isAck(x: unknown): x is Ack {
	if (!x || typeof x !== "object") return false;
	const o = x as Record<string, unknown>;
	return o.v === 1 && o.type === "ack" && typeof o.ok === "boolean";
}

export type { WireMsg };
