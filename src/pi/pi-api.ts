/*
 * The small part of pi's ExtensionAPI this extension uses (pi 1.8.0,
 * docs/extensions.md). Declared here so the extension builds without pi's
 * packages; pi passes the real object at load time.
 */

export interface PiUI {
	notify(message: string, level?: "info" | "warning" | "error"): void;
	setStatus(key: string, text: string | undefined): void;
}

export interface PiContext {
	cwd: string;
	hasUI: boolean;
	ui: PiUI;
	isIdle(): boolean;
}

export interface PiToolResult {
	content: { type: "text"; text: string }[];
	details: unknown;
	isError?: boolean;
}

export interface PiTool<P> {
	name: string;
	label: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
	/** JSON Schema; pi validates tool arguments as JSON Schema. */
	parameters: Record<string, unknown>;
	execute(toolCallId: string, params: P, signal: AbortSignal | undefined, onUpdate: unknown, ctx: PiContext): Promise<PiToolResult>;
}

export interface PiCustomMessage {
	customType: string;
	content: string;
	display: boolean;
	details?: unknown;
}

export interface PiSendOptions {
	deliverAs?: "steer" | "followUp" | "nextTurn";
	triggerTurn?: boolean;
}

export interface PiAPI {
	on(event: "session_start" | "session_shutdown", handler: (event: unknown, ctx: PiContext) => unknown): unknown;
	registerTool(tool: PiTool<any>): void;
	registerCommand(name: string, options: { description: string; handler: (args: string, ctx: PiContext) => unknown }): void;
	sendMessage(message: PiCustomMessage, options?: PiSendOptions): void;
}
