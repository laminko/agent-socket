import fs from "node:fs";
import path from "node:path";
import { cardPath, ID_RE, inboxPath, randomId, sockPath } from "./paths.ts";
import { KINDS, type Card, type Kind } from "./types.ts";

export function writeCard(dir: string, card: Card): void {
	const final = cardPath(dir, card.id);
	const tmp = path.join(dir, `.${card.id}.json.${randomId()}.tmp`);
	fs.writeFileSync(tmp, `${JSON.stringify(card)}\n`, { mode: 0o600 });
	fs.renameSync(tmp, final);
}

function isCard(x: unknown): x is Card {
	if (!x || typeof x !== "object") return false;
	const o = x as Record<string, unknown>;
	return (
		o.v === 1 &&
		typeof o.id === "string" &&
		ID_RE.test(o.id) &&
		typeof o.name === "string" &&
		KINDS.includes(o.kind as Kind) &&
		typeof o.cwd === "string" &&
		Number.isInteger(o.pid) &&
		Number.isInteger(o.host_pid) &&
		typeof o.sock === "string"
	);
}

/** Read every valid card. Missing directory means no agents. */
export function readCards(dir: string): Card[] {
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw e;
	}
	const cards: Card[] = [];
	for (const n of names) {
		if (!/^[0-9a-f]{8}\.json$/.test(n)) continue;
		try {
			const c = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")) as unknown;
			if (isCard(c) && `${c.id}.json` === n) cards.push(c);
		} catch {
			// Removed or half-written meanwhile: skip.
		}
	}
	return cards;
}

export function readCard(dir: string, id: string): Card | undefined {
	return readCards(dir).find((c) => c.id === id);
}

/** Remove the card, socket and inbox of an agent. Never throws. */
export function removeAgentFiles(dir: string, id: string): void {
	for (const p of [cardPath(dir, id), sockPath(dir, id)]) {
		try {
			fs.unlinkSync(p);
		} catch {
			/* already gone */
		}
	}
	try {
		fs.rmSync(inboxPath(dir, id), { recursive: true, force: true });
	} catch {
		/* ignore */
	}
}
