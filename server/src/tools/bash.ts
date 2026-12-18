import { existsSync } from "node:fs";
import os from "node:os";
import type { Tool } from "./types.js";
import { } from "./types.js";
import { planCommand, } from "../infra/sandbox.js";
import { } from "../infra/shell.js";
import { portFromCommand, spyroReservedPorts } from "../ports.js";
import { explicitPortsFromCommand } from "../ports.js";
import { processTerminationRisk } from "../infra/command-guard.js";

const MAX_COMMAND_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BACKGROUND_TIMEOUT_MS = 8 * 60 * 60 * 1000;

export function likelyNeedsPty(cmd: string): string | null {
  const c = cmd.trim();
  if (/\b(docker|podman)\s+exec\b.*\s-[a-z]*t[a-z]*\b/i.test(c)) return "docker/podman exec -t";
  if (/\b(docker|podman)\s+compose\s+exec\b.*\s-[a-z]*t[a-z]*\b/i.test(c)) return "docker compose exec -t";
  if (/\bkubectl\s+exec\b.*\s-[a-z]*t[a-z]*\b/i.test(c)) return "kubectl exec -t";
  if (/\bssh\b[^\n]*\s-[a-z]*t[a-z]*\b/i.test(c)) return "ssh -t";
  if (/^\s*(expect|script)\b/i.test(c)) return "tty wrapper";
  if (/\b(git\s+commit|git\s+rebase\s+-i)\b/i.test(c)) return "interactive git";
  if (/\b(telnet|ftp|sftp)\b/i.test(c)) return "interactive network client";
  return null;
}

export function likelyInteractiveTty(cmd: string): string | null {
  const c = cmd.trim();
  // Full-screen / long-lived interactive programs: one-shot PTY will hang.
  if (/^(vim?|nvim|nano|emacs|less|more|top|htop|btop|watch|man)\b/i.test(c)) return "full-screen interactive program";
  if (/^(python3?|node|irb|psql|mysql|sqlite3|mongo|redis-cli|R)\s*$/i.test(c)) return "interactive REPL";
  if (/^(bash|sh|zsh|fish)\s*(-i|--login)?\s*$/i.test(c)) return "interactive shell";
  return null;
}

async function runInPty(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
  emit?: (event: Record<string, any>) => void,
  shellId = `pty-${Date.now()}`,
): Promise<string> {
  const pty = await import("node-pty");
  const shell = process.env.SHELL || (os.platform() === "win32" ? "powershell.exe" : "bash");
  const args = os.platform() === "win32" ? ["-NoProfile", "-Command", command] : ["-lc", command];
  return await new Promise<string>((resolve) => {
    let out = "";
    let done = false;
    let timedOut = false;
    const proc = pty.spawn(shell, args, {
      name: "xterm-256color",
      cols: 120,
      rows: 30,
      cwd,
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" } as any,
    });
    const emitOut = (exitCode: number | null, isDone: boolean) => {
      emit?.({ type: "max_bash_output", shell_id: shellId, stdout: out, stderr: "", exit_code: exitCode ?? 0, done: isDone });
    };
    const finish = (suffix: string, exitCode: number | null) => {
      if (done) return;
      done = true;
      try { proc.kill(); } catch {}
      const text = (out || "(no output)") + suffix;
      emitOut(exitCode, true);
      resolve(text.length > 120_000 ? text.slice(0, 60_000) + "\n...[truncated]...\n" + text.slice(-60_000) : text);
    };
    proc.onData((data: string) => {
      out += data;
      if (out.length > 240_000) out = out.slice(0, 80_000) + "\n...[truncated]...\n" + out.slice(-160_000);
      emitOut(null, false);
    });
    proc.onExit(({ exitCode }: { exitCode: number }) => finish(timedOut ? `\n[timed out after ${timeoutMs}ms]` : `\n[exit code: ${exitCode}]`, timedOut ? 124 : exitCode));
    const timer = setTimeout(() => { timedOut = true; finish(`\n[timed out after ${timeoutMs}ms]`, 124); }, timeoutMs);
    if (signal) {
      const onAbort = () => { clearTimeout(timer); finish("\n[cancelled by user]", 130); };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function boundedTimeout(value: unknown, defaultMs: number, maxMs: number): number {
  const requested = Number(value);
  return Number.isFinite(requested) && requested > 0
    ? Math.min(requested, maxMs)
    : defaultMs;
}

export const bashTool: Tool = {
  name: "bash",
  description:
    "Execute a shell command on the user's machine and return its stdout/stderr. " +
    "Use for running tests, installing packages or open-source apps from Git repositories, git operations, and inspecting the environment. " +
    "Prefer dedicated tools (read_file, edit_file, glob, grep) for file operations. " +
    "Set pty=true for commands that need a real TTY/interactive terminal (REPLs, interactive installers/prompts, full-screen/ANSI programs, commands that fail with 'not a tty', or complex shell interactions).",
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
          "Optional foreground timeout in milliseconds, capped at 600000 (10 minutes). " +
          "Foreground defaults to 10 minutes; background shells default to 8 hours (also the maximum). " +
          "Long foreground commands show live output in the command panel; use run_in_background for servers or longer jobs.",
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
          "Allow network access for this command. Defaults to true for normal dev commands (installs/fetches need network). " +
          "Set false only when you explicitly want to block network.",
      },
      pty: {
        type: "boolean",
        description:
          "Run in a real PTY (TTY). Use for interactive/TTY-dependent commands, REPLs, prompts, ANSI/full-screen tools, or when a normal command fails because it requires a terminal.",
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
    const terminationRisk = processTerminationRisk(command);
    if (terminationRisk) {
      return Promise.resolve(`Blocked by Spyro's process safety guard: ${terminationRisk}.`);
    }
    const startsServer = /\b(?:npm|pnpm|yarn|bun|next|vite|python(?:3)?|uvicorn|flask|django)\b/i.test(command) &&
      /\b(?:dev|start|serve|runserver|http\.server)\b/i.test(command);
    {
      const reserved = spyroReservedPorts();
      const explicitReserved = [...explicitPortsFromCommand(command)].find((port) => reserved.has(port));
      const requestedPort = startsServer ? portFromCommand(command) : null;
      if (explicitReserved || (requestedPort && reserved.has(requestedPort))) {
        const port = explicitReserved || requestedPort;
        return Promise.resolve(
          `Refusing to use localhost port ${port}: Spyro is using that port. ` +
          "Use run_project to launch the app; it assigns a free port and returns the correct preview URL.",
        );
      }
    }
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
    const interactive = !args.run_in_background && !args.pty ? likelyInteractiveTty(command) : null;
    if (interactive) {
      return Promise.resolve(
        `This command looks like a ${interactive} and may hang in one-shot bash. ` +
        `Use pty_shell (start/write/read with wait_ms) for multi-step interaction, or open the Terminal (PTY) panel for manual use. ` +
        `If you intentionally need a one-shot PTY run, rerun with pty:true and a timeout.`,
      );
    }
    const wantsNetwork = args.allow_network === true || (
      args.allow_network !== false && /\b(npm|pnpm|yarn|bunx?|npx|pip3?|python\s+-m\s+pip|uv|poetry|cargo|go\s+(?:get|mod|build|run)|git\s+(?:clone|fetch|pull|push)|curl|wget|gh|docker|brew|apt-get|apt|apk|composer|gem|bundle|deno|node\s+.*https?:|fetch)\b/i.test(command)
    );
    const existing = !args.pty ? ctx.shells?.findRunning?.(command, ctx.cwd) : undefined;
    if (existing) {
      const since = Math.max(0, Math.floor((Date.now() - existing.startedAt) / 1000));
      return Promise.resolve(
        `A shell is already running this exact command in the same folder (shell ${existing.id}, ${since}s). ` +
        `Do not start a duplicate. Poll with bash_output(shell_id="${existing.id}") or stop it with kill_shell(shell_id="${existing.id}").`
      );
    }
    const ptyReason = !args.run_in_background ? (args.pty ? "requested" : likelyNeedsPty(command)) : null;
    if (ptyReason) {
      const timeout = boundedTimeout(args.timeout_ms, MAX_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS);
      const shellId = `pty-${Date.now()}`;
      ctx.emit({ type: "max_bash_command", shell_id: shellId, command, cwd: ctx.cwd, timeout: timeout / 1000, pty: true, ptyReason });
      return runInPty(sudoCommand || command, ctx.cwd, timeout, ctx.signal, ctx.emit, shellId)
        .then((text) => args.pty ? text : `${text}\n\n[ran in real PTY preemptively: ${ptyReason}]`)
        .catch((e) => `PTY error: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (args.run_in_background) {
      if (!ctx.shells) return Promise.resolve("Error: background shells are not available.");
      const timeout = boundedTimeout(args.timeout_ms, MAX_BACKGROUND_TIMEOUT_MS, MAX_BACKGROUND_TIMEOUT_MS);
      const managedCommand = startsServer ? command.replace(/\s*&\s*(?:#.*)?$/, "") : command;
      const plan = planCommand(
        ctx.sudoPassword !== undefined && /^\s*sudo\b/.test(managedCommand) ? managedCommand.replace(/^(\s*)sudo\b/, "$1sudo -S -p '' --") : managedCommand,
        ctx.cwd,
        {
          workspace: ctx.cwd,
          allowNetwork: wantsNetwork,
          limits: { cpuSeconds: Math.max(1, Math.ceil(timeout / 1000)) },
          exclude: (ctx.sudoPassword !== undefined ? ["bwrap"] : []) as never,
        },
      );
      if (plan.blocked.length) {
        return Promise.resolve(`Blocked by sandbox policy: ${plan.blocked.join("; ")}. If this is genuinely safe, run it yourself in a terminal.`);
      }
      if (plan.warnings.length) console.warn(`[sandbox] ${plan.warnings.join("; ")}`);
      const planEnv = Object.fromEntries(Object.entries(plan.opts.env || {}).map(([key, value]) => [key, value === undefined ? undefined : String(value)])) as NodeJS.ProcessEnv;
      const planCwd = plan.opts.cwd instanceof URL ? plan.opts.cwd.toString() : plan.opts.cwd || ctx.cwd;
      const handle = ctx.shells.start(plan.command, planCwd, timeout, ctx.signal, ctx.sudoPassword, planEnv, plan.args, managedCommand);
      ctx.emit({ type: "max_bash_command", shell_id: handle.id, command: managedCommand, cwd: planCwd, timeout: timeout / 1000 });
      return Promise.resolve(
        `Started background shell ${handle.id} (pid ${handle.pid ?? "?"}). ` +
          `Poll output with bash_output(shell_id="${handle.id}").`,
      );
    }
    // Bound foreground AI commands even if a model requests an excessive timeout.
    const timeout = boundedTimeout(args.timeout_ms, MAX_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS);

    /** Run one plan; report a spawn-level failure so we can degrade. */
    const run = (exclude: string[]): Promise<{ text: string; failed?: NodeJS.ErrnoException }> =>
      new Promise(async (resolve) => {
        if (ctx.signal?.aborted) {
          resolve({ text: "Cancelled by user before the command started." });
          return;
        }
        const plan = planCommand(sudoCommand, ctx.cwd, {
          workspace: ctx.cwd,
          allowNetwork: wantsNetwork,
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

        if (!ctx.shells) {
          resolve({ text: "Error: Spyro's managed project terminal is unavailable." });
          return;
        }
        const planEnv = Object.fromEntries(Object.entries(plan.opts.env || {}).map(([key, value]) => [key, value === undefined ? undefined : String(value)])) as NodeJS.ProcessEnv;
        const planCwd = plan.opts.cwd instanceof URL ? plan.opts.cwd.toString() : plan.opts.cwd || ctx.cwd;
        const handle = ctx.shells.start(plan.command, planCwd, timeout, ctx.signal, ctx.sudoPassword, planEnv, plan.args, command);
        ctx.emit({ type: "max_bash_command", shell_id: handle.id, command, cwd: planCwd, timeout: timeout / 1000 });
        let offset = 0;
        let out = "";
        const startedAt = Date.now();
        while (true) {
          const part = ctx.shells.read(handle.id, offset);
          if (!part) break;
          offset = part.readOffset;
          out += part.output;
          if (part.done) {
            const wrapperDied = part.exitCode !== 0 && out.length < 400 && /\b(bwrap|bubblewrap)\b/.test(out) && /execvp|No such file|not found/i.test(out);
            ctx.emit({
              type: "max_bash_output",
              shell_id: handle.id,
              stdout: out,
              stderr: "",
              exit_code: handle.timedOut ? 124 : part.exitCode ?? 1,
              done: true,
            });
            const status = ctx.signal?.aborted ? "\n[cancelled by user]" : handle.timedOut ? `\n[timed out after ${timeout}ms]` : `\n[exit code: ${part.exitCode}]`;
            resolve({ text: (out || "(no output)") + status, failed: wrapperDied ? (new Error("sandbox wrapper unusable") as never) : undefined });
            return;
          }
          if (Date.now() - startedAt > 45_000) {
            resolve({
              text: (out || "(no output)") + `\n\n[still running after 45s — command continues in background shell ${handle.id}. Use bash_output(shell_id=\"${handle.id}\") to check progress, or kill_shell(shell_id=\"${handle.id}\") to stop it. Do not start a duplicate command.]`,
            });
            return;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        resolve({ text: out || "(no output)" });
      });

        const needsPty = (text: string) => {
      if (!text) return false;
      if (/\[exit code: 0\]/.test(text)) return false;
      return /not a tty|not a terminal|the input device is not a TTY|Inappropriate ioctl for device|could not open a new pseudo tty|requires a terminal|tcgetattr|isatty|no tty present/i.test(text);
    };

    return (async () => {
      let failed: string[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        if (ctx.signal?.aborted) return "Cancelled by user.";
        const { text, failed: err } = await run(failed);
        if (ctx.signal?.aborted) return text;
        if (!err) {
          if (!args.pty && !args.run_in_background && needsPty(text)) {
            try {
              const timeout = boundedTimeout(args.timeout_ms, MAX_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS);
              const shellId = `pty-retry-${Date.now()}`;
              ctx.emit({ type: "max_bash_command", shell_id: shellId, command, cwd: ctx.cwd, timeout: timeout / 1000 });
              const ptyText = await runInPty(sudoCommand || command, ctx.cwd, timeout, ctx.signal, ctx.emit, shellId);
              return `${text}\n\n[auto-retried with real PTY because the command appears to require a TTY]\n${ptyText}`;
            } catch (e) {
              return `${text}\n\n[PTY retry failed: ${e instanceof Error ? e.message : String(e)}]`;
            }
          }
          return text;
        }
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
          await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
          continue;
        }
        if (!args.pty && !args.run_in_background && needsPty(text)) {
          try {
            const timeout = boundedTimeout(args.timeout_ms, MAX_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS);
            const shellId = `pty-retry-${Date.now()}`;
            ctx.emit({ type: "max_bash_command", shell_id: shellId, command, cwd: ctx.cwd, timeout: timeout / 1000 });
            const ptyText = await runInPty(sudoCommand || command, ctx.cwd, timeout, ctx.signal, ctx.emit, shellId);
            return `${text}\n\n[auto-retried with real PTY because the command appears to require a TTY]\n${ptyText}`;
          } catch {}
        }
        return text;
      }
      return `Error: no usable sandbox layer on this host (tried: ${failed.join(" → ") || "default"}).`;
    })();
  },
};
