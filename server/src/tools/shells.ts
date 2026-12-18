import type { Tool } from "./types.js";

export const bashOutputTool: Tool = {
  name: "bash_output",
  description:
    "Read the output of a background shell started with bash (run_in_background=true). Returns only " +
    "the new output produced since the last read unless you pass since_offset. Use this to poll long " +
    "builds/servers/installers.",
  parameters: {
    type: "object",
    properties: {
      shell_id: { type: "string", description: "The shell id returned by bash." },
      since_offset: {
        type: "number",
        description: "Byte offset to read from (optional; defaults to where you last read).",
      },
    },
    required: ["shell_id"],
  },
  async execute(args, ctx) {
    const id = String(args.shell_id || "");
    const since = args.since_offset === undefined ? undefined : Number(args.since_offset);
    if (id.startsWith("pty:")) {
      if (!ctx.pty) return "Error: PTY is not available.";
      const r = ctx.pty.read(id.slice(4), since);
      if (!r) return `Error: no PTY session with id "${id.slice(4)}".`;
      if (r.output || r.done) ctx.emit({ type: "max_bash_output", shell_id: id, stdout: r.output, stderr: "", exit_code: r.done ? r.exitCode : null, done: r.done });
      const status = r.done ? `[finished, exit code ${r.exitCode}]` : "[still running]";
      return `Shell ${id} ${status} (read offset ${r.offset})\n${r.output || "(no new output)"}`;
    }
    if (!ctx.shells) return "Error: background shells are not available.";
    const res = ctx.shells.read(id, since);
    if (!res) return `Error: no shell with id "${id}".`;
    if (res.output || res.done) {
      ctx.emit({
        type: "max_bash_output",
        shell_id: id,
        stdout: res.output,
        stderr: "",
        exit_code: res.done ? res.exitCode : null,
        done: res.done,
      });
    }
    const status = res.done
      ? `[finished, exit code ${res.exitCode}]`
      : "[still running]";
    const header = `Shell ${id} ${status} (read offset ${res.readOffset}/${res.totalLength})`;
    return `${header}\n${res.output || "(no new output)"}`;
  },
};

export const killShellTool: Tool = {
  name: "kill_shell",
  description: "Terminate a background shell started with bash (run_in_background=true).",
  parameters: {
    type: "object",
    properties: {
      shell_id: { type: "string", description: "The shell id to kill." },
    },
    required: ["shell_id"],
  },
  async execute(args, ctx) {
    const id = String(args.shell_id || "");
    if (id.startsWith("pty:")) {
      if (!ctx.pty) return "Error: PTY is not available.";
      const ok = ctx.pty.kill(id.slice(4));
      return ok ? `Killed PTY session ${id.slice(4)}.` : `Error: no running PTY session with id "${id.slice(4)}".`;
    }
    if (!ctx.shells) return "Error: background shells are not available.";
    const handle = ctx.shells.get?.(id);
    if (handle?.done) return `Shell ${id} already finished (exit code ${handle.exitCode}).`;
    const ok = ctx.shells.kill(id);
    return ok ? `Killed shell ${id}.` : `Error: no running shell with id "${id}".`;
  },
};
