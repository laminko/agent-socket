/**
 * agent-socket CLI, for people and scripts:
 *   agent-socket list
 *   agent-socket send [--from <name|id>] [--reply-to <msg>] <to> <text...>
 *   agent-socket listen [--name <name>] [--kind pi|pi-worker|claude]
 */
import {
	agentDir,
	formatList,
	formatResults,
	frame,
	KINDS,
	listAgents,
	randomId,
	resolveTarget,
	sendFrom,
	startAgent,
} from "./core/index.ts";
import type { Kind, Peer } from "./core/types.ts";

const USAGE = `usage:
  agent-socket list
  agent-socket send [--from <name|id>] [--reply-to <msg id>] <to> <text...>
  agent-socket listen [--name <name>] [--kind pi|pi-worker|claude]

  Directory: \${AGENT_SOCKET_DIR:-~/.agent-socket}. 'send' without --from uses a
  one-off sender named 'cli' that cannot receive replies.`;

function opts(args: string[]): { flags: Record<string, string>; rest: string[] } {
	const flags: Record<string, string> = {};
	const rest: string[] = [];
	for (let i = 0; i < args.length; i++) {
		const a = args[i] as string;
		if (a.startsWith("--") && rest.length === 0) {
			const v = args[i + 1];
			if (v === undefined) throw new Error(`${a} needs a value`);
			flags[a.slice(2)] = v;
			i++;
		} else rest.push(a);
	}
	return { flags, rest };
}

async function main(argv: string[]): Promise<number> {
	const [cmd, ...args] = argv;
	const dir = agentDir();
	if (cmd === "list") {
		console.log(formatList(await listAgents(dir)));
		return 0;
	}
	if (cmd === "send") {
		const { flags, rest } = opts(args);
		const [to, ...words] = rest;
		if (!to || words.length === 0) throw new Error(USAGE);
		let from: Peer = { id: randomId(), name: "cli", kind: "pi", cwd: process.cwd() };
		if (flags.from) {
			const [c] = resolveTarget(await listAgents(dir), flags.from);
			if (!c) throw new Error(`unknown sender ${flags.from}`);
			from = { id: c.id, name: c.name, kind: c.kind, cwd: c.cwd };
		}
		const results = await sendFrom(dir, from, to, words.join(" "), flags["reply-to"]);
		console.log(formatResults(results));
		return results.some((r) => r.ok) ? 0 : 1;
	}
	if (cmd === "listen") {
		const { flags } = opts(args);
		const kind = (flags.kind ?? "pi") as Kind;
		if (!KINDS.includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
		const agent = await startAgent({
			kind,
			cwd: process.cwd(),
			name: flags.name,
			onMessage: (msg) => {
				console.log(JSON.stringify({ event: "msg", msg, framed: frame(msg) }));
			},
		});
		console.log(JSON.stringify({ event: "ready", card: agent.card }));
		const stop = () => {
			agent.close();
			process.exit(0);
		};
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		return new Promise<number>(() => {
			/* run until a signal */
		});
	}
	console.error(USAGE);
	return cmd === "help" || cmd === "--help" ? 0 : 2;
}

main(process.argv.slice(2)).then(
	(code) => process.exit(code),
	(e: Error) => {
		console.error(`agent-socket: ${e.message}`);
		process.exit(1);
	},
);
