import { execFile as execFileCallback } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { relative, sep, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { MaxBashEventStore } from "./bash-event-store.js";
import type { ShellManager } from "../infra/shells.js";
import { planCommand } from "../infra/sandbox.js";

const execFile = promisify(execFileCallback);
const MAX_REQUEST_BYTES = 64 * 1024;
const shellPollers = new Map<string, NodeJS.Timeout>();

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > MAX_REQUEST_BYTES) throw new Error("Request body is too large.");
    chunks.push(data);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

/** Agent Server bash command and history contracts used by the local Canvas. */
export async function handleMaxBashHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
  defaultWorkingDir: string,
  store: MaxBashEventStore,
  shells: ShellManager,
  expectedSessionKeys: () => string[],
): Promise<boolean> {
  const stopPath = /^\/api\/bash\/bash_commands\/([^/]+)\/stop$/.exec(path);
  if (
    path !== "/api/bash/execute_bash_command" &&
    path !== "/api/bash/start_bash_command" &&
    !path.startsWith("/api/bash/bash_events") && !stopPath
  ) return false;
  const suppliedKey = req.headers["x-session-api-key"];
  const loopback = (() => { const a = (req.socket as any)?.remoteAddress || ""; return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1"; })();
  const expected = expectedSessionKeys();
  const ok = loopback || (typeof suppliedKey === "string" && suppliedKey.length > 0 && (expected.length === 0 || expected.includes(suppliedKey)));
  if (!ok) {
    json(res, 401, { detail: "Invalid session API key." });
    return true;
  }

  const method = req.method || "GET";
  if ((path === "/api/bash/execute_bash_command" || path === "/api/bash/start_bash_command") && method === "POST") {
    try {
      const payload = await readBody(req) as { command?: unknown; cwd?: unknown; timeout?: unknown };
      const command = typeof payload.command === "string" ? payload.command : "";
      if (!command.trim()) return json(res, 422, { detail: "Command is required." }), true;
      const requestedTimeout = Number(payload.timeout);
      const timeout = Number.isFinite(requestedTimeout) && requestedTimeout > 0
        ? Math.min(300, requestedTimeout)
        : 30;
      const workspace = await realpath(defaultWorkingDir);
      const cwdRaw = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd : workspace;
      // Conversation workspaces may live outside the server cwd (e.g. /home/zoomkid/workspace/project/*).
      // Allow them when they are under HOME (local user workspace) or the configured workspace.
      const allowedRoots = [workspace, process.env.HOME].filter(Boolean) as string[];
      let cwd = workspace;
      try {
        cwd = await realpath(cwdRaw);
      } catch {
        // If cwd doesn't exist (stale conversation dir), fall back to server workspace.
        cwd = workspace;
      }
      if (!(await stat(cwd)).isDirectory()) return json(res, 400, { detail: "Working directory must be a directory." }), true;
      const inAllowed = allowedRoots.some((root) => {
        const rel = relative(root, cwd);
        return rel === "" || (!(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)));
      });
      if (!inAllowed) {
        return json(res, 403, { detail: "Working directory is outside the configured Max workspace." }), true;
      }
      const plan = planCommand(command, cwd, {
        workspace,
        allowNetwork: false,
        limits: { cpuSeconds: Math.max(1, Math.ceil(timeout)) },
      });
      if (plan.blocked.length) {
        return json(res, 403, { detail: `Blocked by sandbox policy: ${plan.blocked.join("; ")}.` }), true;
      }
      if (!existsSync(plan.command)) return json(res, 503, { detail: "No usable local command sandbox is available." }), true;
      if (plan.warnings.length) console.warn(`[max-bash] ${plan.warnings.join("; ")}`);
      const event = store.recordCommand(command, cwd, timeout);
      if (path === "/api/bash/start_bash_command") {
        const env = Object.fromEntries(Object.entries(plan.opts.env || {}).map(([key, value]) => [key, value === undefined ? undefined : String(value)])) as NodeJS.ProcessEnv;
        const shell = shells.start(plan.command, cwd, timeout * 1000, undefined, undefined, env, plan.args, command);
        store.associateShell(event.id, shell.id);
        watchShell(shell.id, event.id, store, shells);
        return json(res, 200, event), true;
      }
      try {
        const result = await execFile(plan.command, plan.args, {
          ...plan.opts,
          cwd,
          timeout: timeout * 1000,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        });
        store.recordOutput(event.id, result.stdout, result.stderr, 0);
        return json(res, 200, { command, exit_code: 0, stdout: result.stdout, stderr: result.stderr, timeout_occurred: false }), true;
      } catch (error: any) {
        const timedOut = Boolean(error.killed);
        const exitCode = typeof error.code === "number" ? error.code : timedOut ? 124 : 1;
        const stdout = String(error.stdout || "");
        const stderr = String(error.stderr || error.message || "");
        store.recordOutput(event.id, stdout, stderr, exitCode);
        return json(res, 200, { command, exit_code: exitCode, stdout, stderr, timeout_occurred: timedOut }), true;
      }
    } catch (error) {
      return json(res, 400, { detail: error instanceof Error ? error.message : String(error) }), true;
    }
  }

  if (path === "/api/bash/bash_events/search" && method === "GET") {
    return json(res, 200, store.search(query)), true;
  }
  if (path === "/api/bash/bash_events" && method === "DELETE") {
    return json(res, 200, { cleared_count: store.clear() }), true;
  }
  if (path === "/api/bash/bash_events/" && method === "GET") {
    try {
      const ids = await readBody(req);
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
        return json(res, 422, { detail: "Event IDs must be an array of strings." }), true;
      }
      return json(res, 200, store.getMany(ids)), true;
    } catch (error) {
      return json(res, 400, { detail: error instanceof Error ? error.message : String(error) }), true;
    }
  }
  const eventPath = /^\/api\/bash\/bash_events\/([^/]+)$/.exec(path);
  if (eventPath && method === "GET") {
    const event = store.get(decodeURIComponent(eventPath[1]));
    return event ? json(res, 200, event) : json(res, 404, { detail: "Bash event not found." }), true;
  }

  if (stopPath && method === "POST") {
    const commandId = decodeURIComponent(stopPath[1]);
    if (!store.get(commandId)) return json(res, 404, { detail: "Bash command not found." }), true;
    const shellId = store.shellForCommand(commandId);
    if (shellId) shells.kill(shellId, "SIGINT");
    return json(res, 200, { success: true }), true;
  }

  const allow = path === "/api/bash/execute_bash_command" || path === "/api/bash/start_bash_command" || stopPath
    ? "POST"
    : "GET, DELETE";
  res.writeHead(405, { Allow: allow, "Content-Type": "application/json" });
  res.end(JSON.stringify({ detail: "Method not allowed." }));
  return true;
}

function watchShell(shellId: string, commandId: string, store: MaxBashEventStore, shells: ShellManager): void {
  let offset = 0;
  let order = 0;
  const poll = () => {
    const result = shells.read(shellId, offset);
    if (!result) {
      const timer = shellPollers.get(commandId);
      if (timer) clearInterval(timer);
      shellPollers.delete(commandId);
      return;
    }
    offset = result.readOffset;
    if (result.output || result.done) {
      const shell = shells.get(shellId);
      store.recordOutput(commandId, result.output, "", result.done ? shell?.timedOut ? 124 : result.exitCode ?? 1 : null, order++);
    }
    if (result.done) {
      const timer = shellPollers.get(commandId);
      if (timer) clearInterval(timer);
      shellPollers.delete(commandId);
    }
  };
  const timer = setInterval(poll, 100);
  timer.unref();
  shellPollers.set(commandId, timer);
  poll();
}
