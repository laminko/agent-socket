/**
 * e2e helper: a stand-in pi process. Loads the built pi extension with a stub
 * of the ExtensionAPI and talks to the parent over IPC.
 */
import { pathToFileURL } from "node:url";

type Handler = (event: unknown, ctx: unknown) => unknown;
interface Tool {
	execute: (id: string, params: unknown, signal: undefined, onUpdate: undefined, ctx: unknown) => Promise<unknown>;
}
interface Command {
	handler: (args: string, ctx: unknown) => Promise<unknown>;
}
interface Req {
	rid: number;
	cmd: "tool" | "command" | "shutdown";
	name?: string;
	params?: unknown;
	args?: string;
}

const send = (m: unknown): void => {
	process.send?.(m);
};
const handlers: Record<string, Handler[]> = {};
const tools = new Map<string, Tool>();
const commands = new Map<string, Command>();
const ctx = {
	cwd: process.cwd(),
	hasUI: true,
	isIdle: () => true,
	ui: {
		notify: (text: string, level?: string) => send({ event: "notify", text, level }),
		setStatus: (_key: string, text?: string) => send({ event: "status", text }),
	},
};
const pi = {
	on: (ev: string, h: Handler) => {
		if (!handlers[ev]) handlers[ev] = [];
		handlers[ev].push(h);
	},
	registerTool: (t: Tool & { name: string }) => tools.set(t.name, t),
	registerCommand: (n: string, o: Command) => commands.set(n, o),
	sendMessage: (message: unknown, options: unknown) => send({ event: "sendMessage", message, options }),
};

const mod = (await import(pathToFileURL(process.argv[2] as string).href)) as { default: (p: typeof pi) => void };
mod.default(pi);
for (const h of handlers.session_start ?? []) await h({ type: "session_start", reason: "startup" }, ctx);
send({ event: "ready", tools: [...tools.keys()], commands: [...commands.keys()] });

process.on("message", async (req: Req) => {
	try {
		if (req.cmd === "tool") {
			const t = tools.get(req.name ?? "");
			if (!t) throw new Error(`no tool ${req.name}`);
			send({ event: "result", rid: req.rid, result: await t.execute("call-1", req.params, undefined, undefined, ctx) });
		} else if (req.cmd === "command") {
			const c = commands.get(req.name ?? "");
			if (!c) throw new Error(`no command ${req.name}`);
			await c.handler(req.args ?? "", ctx);
			send({ event: "result", rid: req.rid, result: null });
		} else {
			for (const h of handlers.session_shutdown ?? []) await h({ type: "session_shutdown", reason: "quit" }, ctx);
			send({ event: "result", rid: req.rid, result: null });
			setTimeout(() => process.exit(0), 50);
		}
	} catch (e) {
		send({ event: "result", rid: req.rid, error: (e as Error).message });
	}
});
