import type { Tool } from "./types.js";

function stripAnsi(s: string): string {
  return s.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g, "");
}

export const ptyTool: Tool = {
  name: "pty_shell",
  description:
    "Manage a real PTY (interactive terminal) session. Use for commands that need a real TTY, interactive prompts/REPLs, or multi-step terminal interaction that normal bash cannot handle. " +
    "Actions: start (create/reuse session, optional command to run), write (send input; set enter=true to submit), read (get output since offset; use wait_ms to avoid polling), kill (stop session), list (show sessions). " +
    "Prefer normal bash for non-interactive commands; use bash pty=true for one-shot TTY commands.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["start", "write", "read", "kill", "list"], description: "PTY action." },
      id: { type: "string", description: "Session id (default: agent-pty)." },
      cwd: { type: "string", description: "Working directory for start." },
      command: { type: "string", description: "Optional command to run immediately after start (Enter appended automatically)." },
      input: { type: "string", description: "Input to write (for action=write)." },
      enter: { type: "boolean", description: "For write: append Enter/newline automatically. Recommended when submitting commands." },
      since_offset: { type: "number", description: "Byte offset for read (default 0)." },
      wait_ms: { type: "number", description: "Wait up to this many ms for new output or exit (max 10000). Useful for read and for write+enter." },
      strip_ansi: { type: "boolean", description: "For read: strip ANSI escape codes for readability." },
      cols: { type: "number", description: "Terminal columns (start/resize hint)." },
      rows: { type: "number", description: "Terminal rows (start/resize hint)." },
    },
    required: ["action"],
  },
  async execute(args, ctx) {
    if (!ctx.pty) return JSON.stringify({ ok: false, error: "PTY is not available in this context." });
    const action = String(args.action || "");
    const id = String(args.id || "agent-pty");
    if (action === "start") {
      const cwd = args.cwd ? String(args.cwd) : ctx.cwd;
      const s = await ctx.pty.start(id, cwd, Number(args.cols || 120), Number(args.rows || 30));
      const command = typeof args.command === "string" ? args.command : "";
      ctx.emit({ type: "max_bash_command", shell_id: `pty-session-${id}`, command: command ? `[pty ${id}] ${command}` : `[pty session ${id}]`, cwd, timeout: 0 });
      if (command) ctx.pty.write(id, command.endsWith("\n") ? command : command + "\n");
      // live output pump
      (async () => {
        let last = "";
        for (let i = 0; i < 600; i++) {
          await new Promise(r => setTimeout(r, 250));
          const r = ctx.pty!.read(id, 0);
          if (!r) break;
          if (r.output !== last) {
            last = r.output;
            ctx.emit({ type: "max_bash_output", shell_id: `pty-session-${id}`, stdout: r.output.slice(-60_000), stderr: "", exit_code: r.exitCode ?? 0, done: r.done });
          } else if (r.done) {
            ctx.emit({ type: "max_bash_output", shell_id: `pty-session-${id}`, stdout: r.output.slice(-60_000), stderr: "", exit_code: r.exitCode ?? 0, done: true });
            break;
          }
          if (r.done) break;
        }
      })().catch(() => {});
      return JSON.stringify({ ok: true, ...s, next_action: "Use action=read (optionally wait_ms) to see output, or action=write with enter=true to send commands.", output_offset: 0 });
    }
    if (action === "write") {
      let input = String(args.input ?? "");
      // Models sometimes double-escape control chars in JSON strings.
      if (input.includes("\\n") && !input.includes("\n")) {
        input = input.replace(/\\r\\n/g, "\r\n").replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t");
      }
      if (args.enter && !input.endsWith("\n")) input += "\n";
      const ok = ctx.pty.write(id, input);
      const waitMs = Math.max(0, Math.min(Number(args.wait_ms ?? (args.enter ? 300 : 0)), 10_000));
      let r = ctx.pty.read(id, 0);
      if (waitMs > 0 && r && !r.done) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          await new Promise((res) => setTimeout(res, 100));
          const next = ctx.pty.read(id, 0);
          if (!next) break;
          r = next;
          if (r.done) break;
          // if output grew, give one more short tick for prompt/output settle
          if (r.output.length > 0) { await new Promise((res) => setTimeout(res, 80)); r = ctx.pty.read(id, 0) || r; break; }
        }
      }
      if (r) ctx.emit({ type: "max_bash_output", shell_id: `pty-session-${id}`, stdout: r.output.slice(-60_000), stderr: "", exit_code: r.exitCode ?? 0, done: r.done });
      return JSON.stringify({ ok, id, output: r ? (args.strip_ansi ? stripAnsi(r.output.slice(-20_000)) : r.output.slice(-20_000)) : "", next_action: "Use action=read (wait_ms recommended) to see more output.", output_offset: r?.offset ?? 0, done: r?.done ?? false });
    }
    if (action === "read") {
      const since = Number(args.since_offset || 0);
      const waitMs = Math.max(0, Math.min(Number(args.wait_ms || 0), 10_000));
      let r = ctx.pty.read(id, since);
      if (!r) return JSON.stringify({ ok: false, error: "PTY session not found" });
      if (waitMs > 0 && !r.done && r.output.length === 0) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          await new Promise((res) => setTimeout(res, 150));
          r = ctx.pty.read(id, since);
          if (!r) return JSON.stringify({ ok: false, error: "PTY session not found" });
          if (r.done || r.output.length > 0) break;
        }
      }
      const raw = r.output;
      const outRaw = raw.length > 40_000 ? raw.slice(-40_000) : raw;
      const out = args.strip_ansi ? stripAnsi(outRaw) : outRaw;
      return JSON.stringify({ ok: true, id, output: out, offset: r.offset, done: r.done, exitCode: r.exitCode, truncated: raw.length > 40_000, next_action: r.done ? "Session exited." : "Use action=write (enter=true) to send more input, or action=read with since_offset/wait_ms to poll new output." });
    }
    if (action === "kill") {
      const ok = ctx.pty.kill(id);
      const r = ctx.pty.read(id, 0);
      if (r) ctx.emit({ type: "max_bash_output", shell_id: `pty-session-${id}`, stdout: (r.output + "\n[killed]").slice(-60_000), stderr: "", exit_code: r.exitCode ?? 130, done: true });
      return JSON.stringify({ ok, id });
    }
    if (action === "list") {
      const sessions = (ctx.pty as any).list ? (ctx.pty as any).list() : [];
      return JSON.stringify({ ok: true, sessions });
    }
    return JSON.stringify({ ok: false, error: `Unknown action: ${action}` });
  },
};
