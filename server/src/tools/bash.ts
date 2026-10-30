import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { Tool } from "./types.js";
import { } from "./types.js";
import { planCommand, } from "../infra/sandbox.js";
import { killTree } from "../infra/shell.js";
import { } from "../infra/shell.js";

export const bashTool: Tool = {
  name: "bash",
  description:
    "Execute a shell command on the user's machine and return its stdout/stderr. " +
    "Use for running tests, installing packages or open-source apps from Git repositories, git operations, and inspecting the environment. " +
    "Prefer dedicated tools (read_file, edit_file, glob, grep) for file operations.",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "The bash command to run." },
      description: {
        type: "string",
        description: "A short human-readable description of what the command does.",
      },
      timeout_ms: {
        type: "number",
        description:
          "Optional timeout in milliseconds. Default 600000 (10 minutes). " +
          "Raise it for long builds (npm install, next build, tsc on a large project), " +
          "or use run_in_background for anything longer.",
      },
      run_in_background: {
        type: "boolean",
        description:
          "Run the command in Spyro's managed background shell and return a shell id immediately. " +
          "Do not append '&', nohup, or disown. Poll by calling the bash_output TOOL with that id " +
          "(never type bash_output as a shell command); stop it with kill_shell. Use for long-running servers/watchers.",
      },
      allow_network: {
        type: "boolean",
        description:
          "Allow network access for this command. When the host supports namespace isolation the " +
          "network is blocked by default; set this for installs, git clone, curl, etc.",
      },
    },
    required: ["command"],
  },
  requiresApproval: true,
  execute(args, ctx) {
    const command = String(args.command || "");
    const sudoCommand = ctx.sudoPassword !== undefined && /^\s*sudo\b/.test(command)
      ? command.replace(/^(\s*)sudo\b/, "$1sudo -S -p '' --")
      : command;
    if (ctx.signal?.aborted) return Promise.resolve("Cancelled by user before the command started.");
    const lower = command.toLowerCase();
    const startsServer = /\b(?:npm|pnpm|yarn|bun|next|vite|python(?:3)?|uvicorn|flask|django)\b/i.test(command) &&
      /\b(?:dev|start|serve|runserver|http\.server)\b/i.test(command);
    if (!args.run_in_background && startsServer && /(?:^|\s)&\s*(?:#.*)?$/.test(command)) {
      return Promise.resolve(
        "Do not background this with '&'. Retry the command without '&' and set run_in_background=true so Spyro tracks the server, captures its output, and returns a shell id for the bash_output tool.",
      );
    }
    // Block any command that references the app's own install directory.
    const targetsSelf = ctx.protectedDirs.some(
      (dir) => dir && lower.includes(dir.toLowerCase()),
    );
    if (targetsSelf) {
      return Promise.resolve(
        "Blocked: this command targets Spyro Studio's own installation folder. The agent cannot modify its own source. Work in a different folder instead.",
      );
    }
    if (args.run_in_background) {
      if (!ctx.shells) return Promise.resolve("Error: background shells are not available.");
      const timeout = Number(args.timeout_ms) || 600_000;
      const managedCommand = startsServer ? command.replace(/\s*&\s*(?:#.*)?$/, "") : command;
      const handle = ctx.shells.start(managedCommand, ctx.cwd, timeout, ctx.signal, ctx.sudoPassword);
      return Promise.resolve(
        `Started background shell ${handle.id} (pid ${handle.pid ?? "?"}). ` +
          `Poll output with bash_output(shell_id="${handle.id}").`,
      );
    }
    // Match the documented default (10 minutes). Long installs and builds were
    // being killed at two minutes, which forced the agent to retry from scratch.
    const timeout = Number(args.timeout_ms) || 600_000;

    /** Run one plan; report a spawn-level failure so we can degrade. */
    const run = (exclude: string[]): Promise<{ text: string; failed?: NodeJS.ErrnoException }> =>
      new Promise((resolve) => {
        if (ctx.signal?.aborted) {
          resolve({ text: "Cancelled by user before the command started." });
          return;
        }
        const plan = planCommand(sudoCommand, ctx.cwd, {
          workspace: ctx.cwd,
          allowNetwork: args.allow_network === true,
          limits: { cpuSeconds: Math.max(1, Math.ceil(timeout / 1000)) },
          exclude: (ctx.sudoPassword !== undefined ? [...exclude, "bwrap"] : exclude) as never,
        });
        if (plan.blocked.length) {
          resolve({
            text:
              `Blocked by sandbox policy: ${plan.blocked.join("; ")}. ` +
              `If this is genuinely safe, run it yourself in a terminal.`,
          });
          return;
        }
        if (plan.warnings.length) console.warn(`[sandbox] ${plan.warnings.join("; ")}`);

        // ENOENT is ambiguous: it can mean the sandbox wrapper vanished OR the
        // working directory doesn't exist. Distinguish them, otherwise a typo'd
        // cwd gets misreported as "no usable sandbox layer".
        if (!existsSync(plan.command)) {
          resolve({ text: `Error: sandbox wrapper not found: ${plan.command}`, failed: Object.assign(new Error("wrapper missing"), { code: "ENOENT" }) });
          return;
        }
        if (!existsSync(plan.opts.cwd || "")) {
          resolve({ text: `Error: working directory does not exist: ${plan.opts.cwd}` });
          return;
        }

        const child = spawn(plan.command, plan.args, {
          ...plan.opts,
          // Own process group, so a timeout can signal the whole tree
          // (killTree uses process.kill(-pid)). Without this the shell's
          // children survive and leak until the host refuses to fork.
          detached: true,
        });
        if (ctx.sudoPassword !== undefined) child.stdin?.write(`${ctx.sudoPassword}\n`);
        let out = "";
        let timedOut = false;
        let cancelled = false;
        let settled = false;
        let abortTimer: NodeJS.Timeout | undefined;
        const timer = setTimeout(() => {
          timedOut = true;
          // Kill the whole tree: without this the wrapper dies but the real
          // shell keeps running, and those orphans pile up until the host
          // refuses to fork ("Resource temporarily unavailable").
          killTree(child.pid, "SIGKILL");
        }, timeout);

        const finish = (text: string, failed?: NodeJS.ErrnoException) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearTimeout(abortTimer);
          ctx.signal?.removeEventListener("abort", onAbort);
          resolve({ text, failed });
        };

        const onAbort = () => {
          if (settled) return;
          cancelled = true;
          killTree(child.pid, "SIGTERM");
          abortTimer = setTimeout(() => killTree(child.pid, "SIGKILL"), 1200);
          if (typeof abortTimer.unref === "function") abortTimer.unref();
        };
        ctx.signal?.addEventListener("abort", onAbort, { once: true });
        if (ctx.signal?.aborted) onAbort();

        child.stdout?.on("data", (d) => {
          out += d.toString();
          if (out.length > 200_000) out = out.slice(-200_000);
        });
        child.stderr?.on("data", (d) => {
          out += d.toString();
          if (out.length > 200_000) out = out.slice(-200_000);
        });
        child.on("error", (err: NodeJS.ErrnoException) => {
          // ENOENT: the sandbox wrapper we detected is not actually runnable.
          finish(`Error: ${err.message}`, err);
        });
        child.on("close", (code) => {
          const status = cancelled
            ? "\n[cancelled by user]"
            : timedOut
              ? `\n[timed out after ${timeout}ms]`
              : `\n[exit code: ${code}]`;
          // A sandbox wrapper that dies instantly while naming itself
          // ("bwrap: execvp ...") is unusable here — degrade instead of
          // surfacing a confusing failure to the model.
          const wrapperDied =
            code !== 0 &&
            !timedOut &&
            out.length < 400 &&
            /\b(bwrap|bubblewrap)\b/.test(out) &&
            /execvp|No such file|not found/i.test(out);
          finish((out || "(no output)") + status, wrapperDied ? (new Error("sandbox wrapper unusable") as never) : undefined);
        });
      });

    return (async () => {
      let failed: string[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        if (ctx.signal?.aborted) return "Cancelled by user.";
        const { text, failed: err } = await run(failed);
        if (ctx.signal?.aborted) return text;
        if (!err) return text;
        if (err.code === "EAGAIN") {
          // Fork pressure: retrying immediately makes it worse. Stop and say so.
          return (
            `Error: the system is out of process slots (fork: Resource temporarily unavailable). ` +
            `Close other heavy programs and try again.`
          );
        }
        if (err.code === "ENOENT" || /sandbox wrapper unusable/.test(err.message)) {
          failed = [...failed, "bwrap", "rlimits", "policy-only"].slice(0, attempt + 1);
          // Back off so repeated retries don't add to fork pressure.
          await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
          continue;
        }
        return text;
      }
      return `Error: no usable sandbox layer on this host (tried: ${failed.join(" → ") || "default"}).`;
    })();
  },
};
