/**
 * Load check helper (acceptance check 4), used with scripts/check-pi.sh.
 * A second pi extension that, on session_start, prints the registered and
 * active tool names and the agent-socket cards, then asks pi to shut down.
 * No model call is made.
 */
import fs from "node:fs";

interface ProbeAPI {
	on(event: "session_start", h: (e: unknown, ctx: { shutdown(): void }) => unknown): void;
	getAllTools(): { name: string }[];
	getActiveTools(): string[];
}

export default function (pi: ProbeAPI): void {
	pi.on("session_start", async (_e, ctx) => {
		await new Promise((r) => setTimeout(r, 1500)); // let agent-socket register and get_commands answer
		const dir = process.env.AGENT_SOCKET_DIR ?? "";
		const cards = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
			.filter((n) => n.endsWith(".json"))
			.map((n) => JSON.parse(fs.readFileSync(`${dir}/${n}`, "utf8")) as { kind: string; name: string; pid: number });
		const all = pi.getAllTools().map((t) => t.name);
		process.stderr.write(`PROBE all-tools: ${all.filter((n) => n.startsWith("agent_")).join(",")}\n`);
		process.stderr.write(`PROBE active-tools: ${pi.getActiveTools().filter((n) => n.startsWith("agent_")).join(",")}\n`);
		process.stderr.write(`PROBE cards: ${JSON.stringify(cards.map((c) => ({ kind: c.kind, name: c.name, pid_is_pi: c.pid === process.pid })))}\n`);
		ctx.shutdown();
	});
}
