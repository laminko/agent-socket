import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** macOS `sun_path` is 104 bytes including the terminating NUL. */
export const MAX_SOCK_PATH_BYTES = 103;

export const ID_RE = /^[0-9a-f]{8}$/;

export function randomId(bytes = 4): string {
	return randomBytes(bytes).toString("hex");
}

/** `${AGENT_SOCKET_DIR:-~/.agent-socket}` as an absolute path. */
export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
	const raw = env.AGENT_SOCKET_DIR?.trim();
	if (!raw) return path.join(os.homedir(), ".agent-socket");
	if (raw.includes("${")) {
		throw new Error(`agent-socket: AGENT_SOCKET_DIR was not expanded: ${raw}`);
	}
	if (raw === "~") return os.homedir();
	if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
	return path.resolve(raw);
}

/** Create the directory with mode 0700 and refuse one that is not ours. */
export function ensureDir(dir: string): void {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const st = fs.lstatSync(dir);
	if (!st.isDirectory()) throw new Error(`agent-socket: ${dir} is not a directory`);
	if (typeof process.getuid === "function" && st.uid !== process.getuid()) {
		throw new Error(`agent-socket: ${dir} is owned by another user`);
	}
	if ((st.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
}

export const sockPath = (dir: string, id: string): string => path.join(dir, `${id}.sock`);
export const cardPath = (dir: string, id: string): string => path.join(dir, `${id}.json`);
export const inboxPath = (dir: string, id: string): string => path.join(dir, `${id}.inbox`);

export function checkSockPath(p: string): void {
	const n = Buffer.byteLength(p);
	if (n > MAX_SOCK_PATH_BYTES) {
		throw new Error(
			`agent-socket: socket path is ${n} bytes, but macOS allows at most ${MAX_SOCK_PATH_BYTES} ` +
				`(104 including the NUL): ${p}. Set AGENT_SOCKET_DIR to a shorter directory.`,
		);
	}
}
