import fs from "node:fs";
import path from "node:path";
import { probeSocket } from "./client.ts";
import { readCards, removeAgentFiles } from "./cards.ts";
import { cardPath } from "./paths.ts";
import type { Card } from "./types.ts";

export function pidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

export interface ListOptions {
	/** Also connect to each socket and drop the ones that refuse. Default true. */
	probe?: boolean;
	/** Never probe or remove this id (the caller itself). */
	selfId?: string;
}

/** Files left behind without a card are removed after this long. */
const ORPHAN_AGE_MS = 30_000;

/**
 * Live agents, sorted by name. Removes stale entries on the way:
 * a card whose pid is dead, or whose socket refuses connections.
 */
export async function listAgents(dir: string, opts: ListOptions = {}): Promise<Card[]> {
	const probe = opts.probe ?? true;
	const cards = readCards(dir);
	const checks = cards.map(async (c): Promise<Card | undefined> => {
		if (c.id === opts.selfId) return c;
		if (!pidAlive(c.pid)) {
			removeAgentFiles(dir, c.id);
			return undefined;
		}
		if (probe && (await probeSocket(c.sock)) === "gone") {
			removeAgentFiles(dir, c.id);
			return undefined;
		}
		return c;
	});
	const live = (await Promise.all(checks)).filter((c): c is Card => c !== undefined);
	removeOrphans(dir, new Set(cards.map((c) => c.id)));
	return live.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Sockets, inboxes and temp files with no card, older than ORPHAN_AGE_MS. */
function removeOrphans(dir: string, ids: Set<string>): void {
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch {
		return;
	}
	const now = Date.now();
	for (const n of names) {
		const m = /^\.?([0-9a-f]{8})\.(sock|inbox|json\.[0-9a-f]+\.tmp)$/.exec(n);
		if (!m) continue;
		const id = m[1] as string;
		const isTmp = (m[2] as string).endsWith(".tmp");
		// A socket or inbox that still has a card belongs to that card.
		if (!isTmp && (ids.has(id) || fs.existsSync(cardPath(dir, id)))) continue;
		const p = path.join(dir, n);
		try {
			if (now - fs.lstatSync(p).mtimeMs < ORPHAN_AGE_MS) continue;
			fs.rmSync(p, { recursive: true, force: true });
		} catch {
			/* raced with another cleaner */
		}
	}
}
