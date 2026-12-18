import type { Tool } from "./types.js";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const MEMORY_FILE = "SPYRO.md";
const MAX_CHARS = 24_000;

function safeText(value: string): string {
  return value
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g, "[redacted secret]")
    .replace(/\b(api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s,;"']{8,}/gi, "$1=[redacted]")
    .trim();
}

export const memoryTool: Tool = {
  name: "project_memory",
  description:
    "Read or update persistent project memory (SPYRO.md) in the current workspace. " +
    "Use this to store durable project facts, decisions, preferences, and lessons that should help future sessions. " +
    "Do not store secrets, tokens, or passwords.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["read", "append", "replace"], description: "read shows current memory; append adds a dated note; replace overwrites with cleaned content." },
      note: { type: "string", description: "Memory text to append or the full replacement content. Required for append/replace." },
      title: { type: "string", description: "Optional short heading for an appended note." },
    },
    required: ["action"],
  },
  async execute(args, ctx) {
    const action = String(args.action || "read");
    const path = join(ctx.cwd, MEMORY_FILE);
    const existing = existsSync(path) ? readFileSync(path, "utf8") : "";

    if (action === "read") {
      if (!existing.trim()) return `No ${MEMORY_FILE} found in the current workspace yet. Use action="append" to create one.`;
      return existing.length > MAX_CHARS ? `${existing.slice(0, MAX_CHARS)}\n\n[truncated]` : existing;
    }

    const note = safeText(String(args.note || "").trim());
    if (!note) return "Error: note is required for append/replace.";

    if (action === "replace") {
      const content = note.slice(0, MAX_CHARS) + (note.endsWith("\n") ? "" : "\n");
      mkdirSync(ctx.cwd, { recursive: true });
      writeFileSync(path, content, "utf8");
      return `Updated ${MEMORY_FILE} (${content.length} chars).`;
    }

    if (action === "append") {
      const title = safeText(String(args.title || "").trim());
      const date = new Date().toISOString().slice(0, 10);
      const heading = title ? `### ${date} — ${title}` : `### ${date}`;
      const entry = `\n${heading}\n- ${note.replace(/\n+/g, "\n- ")}\n`;
      let next = (existing.trim() ? existing.trimEnd() + "\n" : `# Spyro Project Memory\n\nDurable project notes for future sessions.\n`) + entry;
      if (next.length > MAX_CHARS) next = next.slice(next.length - MAX_CHARS);
      mkdirSync(ctx.cwd, { recursive: true });
      writeFileSync(path, next, "utf8");
      return `Appended note to ${MEMORY_FILE}.`;
    }

    return "Error: action must be read, append, or replace.";
  },
};
