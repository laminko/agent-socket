import { execFileSync } from "node:child_process";
import path from "node:path";

export interface ProcInfo {
	ppid: number;
	comm: string;
}

/** pid -> {ppid, comm} for every process, from one `ps` call. */
export function processTable(): Map<number, ProcInfo> {
	const out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8", timeout: 5000 });
	const table = new Map<number, ProcInfo>();
	for (const line of out.split("\n")) {
		const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		if (m) table.set(Number(m[1]), { ppid: Number(m[2]), comm: path.basename((m[3] as string).trim()).replace(/^-/, "") });
	}
	return table;
}

/** Ancestors of `pid`, nearest first, not including `pid`. */
export function ancestors(pid: number, table = processTable()): number[] {
	const out: number[] = [];
	let cur = table.get(pid)?.ppid;
	while (cur && cur > 1 && !out.includes(cur) && out.length < 64) {
		out.push(cur);
		cur = table.get(cur)?.ppid;
	}
	return out;
}

/** Shells and launchers that may sit between Claude Code and its MCP server. */
const WRAPPERS = new Set(["sh", "bash", "zsh", "dash", "fish", "env", "npx", "npm", "pnpm", "bunx", "timeout"]);

/**
 * The Claude Code process that started this MCP server: the parent, skipping
 * shells and launchers. `AGENT_SOCKET_HOST_PID` overrides it (tests).
 */
export function findHostPid(env: NodeJS.ProcessEnv = process.env): number {
	const forced = Number(env.AGENT_SOCKET_HOST_PID);
	if (Number.isInteger(forced) && forced > 1) return forced;
	let table: Map<number, ProcInfo>;
	try {
		table = processTable();
	} catch {
		return process.ppid;
	}
	for (const pid of ancestors(process.pid, table)) {
		if (!WRAPPERS.has(table.get(pid)?.comm ?? "")) return pid;
	}
	return process.ppid;
}
