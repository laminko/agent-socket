import fs from "node:fs";
import path from "node:path";
import { inboxPath, randomId } from "./paths.ts";
import type { WireMsg } from "./types.ts";

/*
 * `<id>.inbox` is a directory (0700) holding one 0600 file per message.
 * Writers create a temp file and rename it in; readers claim a file by
 * renaming it before reading. Both steps are atomic, so the MCP server and
 * the hooks (separate processes) can never lose or double-deliver a message.
 */

/** Orders messages spooled in the same millisecond (only the owning process spools). */
let seq = 0;

export function spool(dir: string, id: string, msg: WireMsg): void {
	const box = inboxPath(dir, id);
	fs.mkdirSync(box, { recursive: true, mode: 0o700 });
	seq = (seq + 1) % 1e9;
	const name = `${String(Date.now()).padStart(15, "0")}-${String(seq).padStart(9, "0")}-${msg.id.replace(/[^A-Za-z0-9]/g, "")}.json`;
	const tmp = path.join(box, `.tmp-${name}-${randomId(3)}`);
	fs.writeFileSync(tmp, JSON.stringify(msg), { mode: 0o600 });
	fs.renameSync(tmp, path.join(box, name));
}

function pendingFiles(dir: string, id: string): string[] {
	try {
		return fs
			.readdirSync(inboxPath(dir, id))
			.filter((n) => !n.startsWith(".") && n.endsWith(".json"))
			.sort();
	} catch {
		return [];
	}
}

export function pendingCount(dir: string, id: string): number {
	return pendingFiles(dir, id).length;
}

/** Take every waiting message, oldest first. */
export function drain(dir: string, id: string): WireMsg[] {
	const box = inboxPath(dir, id);
	const out: WireMsg[] = [];
	for (const n of pendingFiles(dir, id)) {
		const claimed = path.join(box, `.claim-${process.pid}-${n}`);
		try {
			fs.renameSync(path.join(box, n), claimed);
		} catch {
			continue; // another reader took it
		}
		try {
			out.push(JSON.parse(fs.readFileSync(claimed, "utf8")) as WireMsg);
		} catch {
			/* unreadable: drop */
		} finally {
			fs.rmSync(claimed, { force: true });
		}
	}
	return out;
}
