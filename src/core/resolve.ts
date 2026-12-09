import type { Card } from "./types.ts";

export class ResolveError extends Error {
	candidates: Card[];
	constructor(message: string, candidates: Card[]) {
		super(message);
		this.candidates = candidates;
	}
}

const label = (c: Card): string => `${c.name} (${c.kind}, id ${c.id})`;

/**
 * Resolve `to` against live cards: an exact id, an exact name, a unique
 * prefix of a name, or `*` for every agent except `selfId`.
 */
export function resolveTarget(cards: Card[], to: string, selfId?: string): Card[] {
	const t = to.trim();
	const others = cards.filter((c) => c.id !== selfId);
	if (!t) throw new ResolveError("empty target", cards);
	if (t === "*") {
		if (others.length === 0) throw new ResolveError("no other agents are running", []);
		return others;
	}
	const byId = cards.find((c) => c.id === t);
	if (byId) return [byId];
	const exact = cards.filter((c) => c.name === t);
	if (exact.length === 1) return exact;
	const matches = exact.length > 1 ? exact : cards.filter((c) => c.name.startsWith(t));
	if (matches.length === 1) return matches;
	if (matches.length > 1) {
		throw new ResolveError(
			`ambiguous target "${t}": it matches ${matches.map(label).join(", ")}. Use a longer name or the id.`,
			matches,
		);
	}
	const list = others.length ? others.map(label).join(", ") : "none";
	throw new ResolveError(`unknown target "${t}". Other agents: ${list}.`, others);
}
