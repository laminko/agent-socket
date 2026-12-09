// Bundle the four entry points into dist/ and copy the Claude Code files into claude-plugin/dist/.
import { build } from "esbuild";
import fs from "node:fs";

const banner = 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);';
const entries = {
	"pi-extension": "src/pi/extension.ts",
	mcp: "src/claude/mcp.ts",
	hook: "src/claude/hook.ts",
	cli: "src/cli.ts",
};
fs.rmSync("dist", { recursive: true, force: true });
for (const [name, entry] of Object.entries(entries)) {
	await build({
		entryPoints: [entry],
		outfile: `dist/${name}.js`,
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		legalComments: "none",
		logLevel: "warning",
		banner: { js: name === "pi-extension" ? "" : `#!/usr/bin/env node\n${banner}` },
	});
}
fs.chmodSync("dist/cli.js", 0o755);
fs.rmSync("claude-plugin/dist", { recursive: true, force: true });
fs.mkdirSync("claude-plugin/dist", { recursive: true });
for (const n of ["mcp.js", "hook.js"]) fs.copyFileSync(`dist/${n}`, `claude-plugin/dist/${n}`);
console.log("built dist/pi-extension.js dist/mcp.js dist/hook.js dist/cli.js (+ claude-plugin/dist)");
