import net from "node:net";
import { isAck, TIMEOUT_MS } from "./protocol.ts";
import type { Ack, WireMsg } from "./types.ts";

export class SendError extends Error {
	code: string;
	constructor(code: string, message: string) {
		super(message);
		this.code = code;
	}
}

/** Codes that mean nobody listens on the socket any more. */
export const GONE_CODES = new Set(["ECONNREFUSED", "ENOENT", "ENOTSOCK"]);

/**
 * Send one message on its own connection and wait for the ack.
 * Connect, send and ack share one deadline of `timeoutMs`.
 */
export function sendRaw(sock: string, msg: WireMsg | string, timeoutMs = TIMEOUT_MS): Promise<Ack> {
	return new Promise((resolve, reject) => {
		const line = `${typeof msg === "string" ? msg : JSON.stringify(msg)}\n`;
		let buf = "";
		let done = false;
		const conn = net.createConnection(sock);
		const finish = (err: Error | undefined, a?: Ack) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			conn.destroy();
			if (err) reject(err);
			else resolve(a as Ack);
		};
		const timer = setTimeout(
			() => finish(new SendError("ETIMEDOUT", `no ack within ${timeoutMs} ms`)),
			timeoutMs,
		);
		conn.setEncoding("utf8");
		conn.on("connect", () => conn.write(line));
		conn.on("data", (chunk: string) => {
			buf += chunk;
			const nl = buf.indexOf("\n");
			if (nl < 0) {
				if (buf.length > 64 * 1024) finish(new SendError("EPROTO", "ack too long"));
				return;
			}
			try {
				const a = JSON.parse(buf.slice(0, nl)) as unknown;
				if (!isAck(a)) throw new Error("not an ack");
				finish(undefined, a);
			} catch (e) {
				finish(new SendError("EPROTO", `bad ack: ${(e as Error).message}`));
			}
		});
		conn.on("error", (e: NodeJS.ErrnoException) =>
			finish(new SendError(e.code ?? "EIO", `${e.code ?? "error"}: ${e.message}`)),
		);
		conn.on("close", () => finish(new SendError("ECLOSED", "connection closed before the ack")));
	});
}

export type Probe = "ok" | "gone" | "unknown";

/** Connect and hang up at once. `gone` means the socket refuses connections. */
export function probeSocket(sock: string, timeoutMs = 1000): Promise<Probe> {
	return new Promise((resolve) => {
		const conn = net.createConnection(sock);
		const timer = setTimeout(() => {
			conn.destroy();
			resolve("unknown");
		}, timeoutMs);
		conn.on("connect", () => {
			clearTimeout(timer);
			conn.end();
			resolve("ok");
		});
		conn.on("error", (e: NodeJS.ErrnoException) => {
			clearTimeout(timer);
			resolve(GONE_CODES.has(e.code ?? "") ? "gone" : "unknown");
		});
	});
}
