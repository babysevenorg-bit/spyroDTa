import type { ChatMessage } from "../types.js";
import { isProtected, type SessionExportData, type Tool, type ToolContext } from "./types.js";
import { existsSync, lstatSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";

function contentText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => part.type === "text" ? part.text : `[image attached: ${part.media_type}]`).join("\n");
}

function cleanMessage(message: ChatMessage, includeToolCalls: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {
    role: message.role,
    content: contentText(message.content),
  };
  if (message.name) out.name = message.name;
  if (message.tool_call_id) out.tool_call_id = message.tool_call_id;
  if (message.client_id) out.client_id = message.client_id;
  if (includeToolCalls && message.tool_calls?.length) {
    out.tool_calls = message.tool_calls.map((call) => ({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    }));
  }
  return out;
}

function safeOutputPath(ctx: ToolContext, requested: unknown, fallback: string): string {
  const root = realpathSync(ctx.cwd);
  const target = resolve(root, typeof requested === "string" && requested.trim() ? requested : fallback);
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(rel)) {
    throw new Error("Export path must stay inside the current workspace.");
  }
  if (isProtected(ctx, target)) throw new Error("Export path is inside a protected Spyro Studio folder.");
  const parent = realpathSync(dirname(target));
  const physicalTarget = resolve(parent, basename(target));
  if (isProtected(ctx, parent) || isProtected(ctx, physicalTarget)) {
    throw new Error("Export path is inside a protected Spyro Studio folder.");
  }
  const parentRel = relative(root, parent);
  if (parentRel === ".." || parentRel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(parentRel)) {
    throw new Error("Export folder resolves outside the current workspace.");
  }
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    throw new Error("Refusing to overwrite a symbolic link.");
  }
  return target;
}

function markdownTranscript(session: SessionExportData, includeToolCalls: boolean): string {
  const lines = [
    `# ${session.title || "Spyro Studio session"}`,
    "",
    `- Session: ${session.id}`,
    `- Created: ${new Date(session.createdAt).toISOString()}`,
    `- Updated: ${new Date(session.updatedAt).toISOString()}`,
    `- Workspace: ${session.cwd}`,
    `- Messages: ${session.messages.length}`,
    "",
  ];
  if (session.summary) lines.push("## Earlier conversation summary", "", session.summary, "");
  for (const [index, message] of session.messages.entries()) {
    if (!includeToolCalls && message.role === "tool") continue;
    const label = message.role === "tool" ? `Tool: ${message.name || "unknown"}` : message.role[0].toUpperCase() + message.role.slice(1);
    lines.push(`## ${label} (${index + 1})`, "", contentText(message.content) || "_(no text content)_", "");
    if (includeToolCalls && message.tool_calls?.length) {
      lines.push("### Tool calls", "", "```json", JSON.stringify(message.tool_calls, null, 2), "```", "");
    }
  }
  return lines.join("\n");
}

function htmlTranscript(session: SessionExportData, includeToolCalls: boolean): string {
  const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
  const entries = session.messages
    .map((message, index) => {
      if (!includeToolCalls && message.role === "tool") return "";
      const label = message.role === "tool" ? `Tool: ${message.name || "unknown"}` : message.role;
      const calls = includeToolCalls && message.tool_calls?.length
        ? `<details><summary>Tool calls</summary><pre>${escape(JSON.stringify(message.tool_calls, null, 2))}</pre></details>`
        : "";
      return `<article><h2>${escape(label)} (${index + 1})</h2><pre>${escape(contentText(message.content))}</pre>${calls}</article>`;
    })
    .filter(Boolean)
    .join("\n");
  const summary = session.summary ? `<section><h2>Earlier conversation summary</h2><pre>${escape(session.summary)}</pre></section>` : "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(session.title)}</title><style>body{font:16px system-ui;max-width:900px;margin:2rem auto;padding:0 1rem;color:#222}article,section{border-top:1px solid #ddd;padding:1rem 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f6f6;padding:1rem;border-radius:8px}small{color:#555}</style><h1>${escape(session.title)}</h1><small>Session ${escape(session.id)} · ${session.messages.length} messages · ${escape(session.cwd)}</small>${summary}${entries}</html>`;
}

function getSession(ctx: ToolContext): SessionExportData {
  if (!ctx.session) throw new Error("There is no active conversation to export.");
  return ctx.session;
}

export const sessionExportTool: Tool = {
  name: "session_export",
  requiresApproval: true,
  description: "Export the current conversation transcript, including its earlier summary, to Markdown, HTML, or JSON.",
  parameters: {
    type: "object",
    properties: {
      format: { type: "string", enum: ["markdown", "html", "json"], description: "Export format" },
      path: { type: "string", description: "Output file inside the current workspace" },
      includeToolCalls: { type: "boolean", description: "Include tool calls and tool results (default: true)" },
    },
    required: ["format"],
  },
  async execute(args, ctx) {
    const format = String(args.format || "markdown");
    if (!["markdown", "html", "json"].includes(format)) throw new Error("Format must be markdown, html, or json.");
    const session = getSession(ctx);
    const includeToolCalls = args.includeToolCalls !== false;
    const extension = format === "markdown" ? "md" : format;
    const outPath = safeOutputPath(ctx, args.path, `session-${session.id}.${extension}`);
    const content = format === "html"
      ? htmlTranscript(session, includeToolCalls)
      : format === "json"
        ? JSON.stringify({ ...session, messages: session.messages.filter((m) => includeToolCalls || m.role !== "tool").map((m) => cleanMessage(m, includeToolCalls)) }, null, 2)
        : markdownTranscript(session, includeToolCalls);
    writeFileSync(outPath, content, "utf8");
    return `Exported ${session.messages.length} conversation messages as ${format} to ${outPath}.`;
  },
};

function sessionSummary(session: SessionExportData): string {
  const firstUser = session.messages.find((message) => message.role === "user");
  const lastAssistant = [...session.messages].reverse().find((message) => message.role === "assistant" && contentText(message.content).trim());
  const actions = new Set<string>();
  for (const message of session.messages) {
    for (const call of message.tool_calls || []) actions.add(call.name);
  }
  const lines = [
    `# Session summary: ${session.title || "Untitled"}`,
    "",
    `- Session: ${session.id}`,
    `- Workspace: ${session.cwd}`,
    `- Messages: ${session.messages.length}`,
    `- Created: ${new Date(session.createdAt).toISOString()}`,
    "",
    "## Initial request",
    "",
    firstUser ? contentText(firstUser.content) : "No user message was recorded.",
    "",
    "## Latest assistant response",
    "",
    lastAssistant ? contentText(lastAssistant.content) : "No assistant response was recorded.",
    "",
    "## Tools used",
    "",
    actions.size ? [...actions].map((name) => `- ${name}`).join("\n") : "No tool calls were recorded.",
  ];
  if (session.summary) lines.push("", "## Earlier conversation summary", "", session.summary);
  return lines.join("\n");
}

export const sessionShareTool: Tool = {
  name: "session_share",
  requiresApproval: true,
  description: "Create a shareable Markdown summary from the current conversation, including the initial request, latest response, and tools used.",
  parameters: {
    type: "object",
    properties: { path: { type: "string", description: "Output Markdown file inside the current workspace" } },
  },
  async execute(args, ctx) {
    const session = getSession(ctx);
    const outPath = safeOutputPath(ctx, args.path, `session-summary-${session.id}.md`);
    writeFileSync(outPath, sessionSummary(session), "utf8");
    return `Created a summary from ${session.messages.length} conversation messages at ${outPath}.`;
  },
};
