import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, resolve, sep } from "node:path";
import type { Tool } from "./types.js";
import { isProtected } from "./types.js";
import { findAvailablePort, portFromCommand, spyroReservedPorts, urlsFromOutput } from "../ports.js";

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));

function readPackage(project: string): any | null {
  try { return JSON.parse(readFileSync(resolve(project, "package.json"), "utf8")); } catch { return null; }
}

function packageRunner(project: string, pkg: any): "npm" | "pnpm" | "yarn" | "bun" {
  if (String(pkg?.packageManager || "").startsWith("pnpm@") || existsSync(resolve(project, "pnpm-lock.yaml"))) return "pnpm";
  if (String(pkg?.packageManager || "").startsWith("yarn@") || existsSync(resolve(project, "yarn.lock"))) return "yarn";
  if (String(pkg?.packageManager || "").startsWith("bun@") || existsSync(resolve(project, "bun.lockb")) || existsSync(resolve(project, "bun.lock"))) return "bun";
  return "npm";
}

function devCommand(project: string, pkg: any, port: number): { command: string; next: boolean; runner: string; script?: string } | null {
  const runner = packageRunner(project, pkg);
  if (pkg?.scripts?.dev || pkg?.scripts?.start) {
    const script = pkg.scripts.dev ? "dev" : "start";
    let command = runner === "npm" ? "npm run " + script : runner === "pnpm" ? "pnpm run " + script : runner === "bun" ? "bun run " + script : "yarn " + script;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.vite || /\bvite\b/i.test(pkg.scripts[script] || "")) {
      const args = `--host 127.0.0.1 --port ${port} --strictPort`;
      command += runner === "yarn" ? ` ${args}` : ` -- ${args}`;
    }
    return { command, next: Boolean(pkg.dependencies?.next || pkg.devDependencies?.next), runner, script };
  }
  if (existsSync(resolve(project, "manage.py"))) return { command: process.platform === "win32" ? `py -3 manage.py runserver 127.0.0.1:${port}` : `python manage.py runserver 127.0.0.1:${port}`, next: false, runner };
  if (existsSync(resolve(project, "index.html"))) return { command: process.platform === "win32" ? `py -3 -m http.server ${port} --bind 127.0.0.1` : `python3 -m http.server ${port} --bind 127.0.0.1`, next: false, runner };
  return null;
}

function webpackCommand(runner: string): string {
  if (runner === "yarn") return "yarn dev --webpack";
  if (runner === "pnpm") return "pnpm run dev -- --webpack";
  if (runner === "bun") return "bun run dev -- --webpack";
  return "npm run dev -- --webpack";
}

function watcherLimit(output: string): boolean {
  return /ENOSPC|too many (?:open )?files|watch(?:er|ing)? limit|OS file watch limit/i.test(output);
}

async function launchAndObserve(
  command: string,
  project: string,
  ctx: Parameters<Tool["execute"]>[1],
  expectedUrl: string,
  env?: Record<string, string>,
): Promise<{ id: string; command: string; done: boolean; exitCode: number | null; output: string; url?: string }> {
  const handle = ctx.shells!.start(command, project, 8 * 60 * 60 * 1000, undefined, undefined, env);
  let offset = 0;
  let output = "";
  // Cold Vite/Next/Expo starts routinely take longer than 12 s on a laptop.
  // Waiting here costs nothing extra because the loop returns the moment the
  // URL answers; returning early just makes the agent poll and retry.
  const deadline = Date.now() + 45_000;
  do {
    if (ctx.signal?.aborted) break;
    const read = ctx.shells!.read(handle.id, offset);
    if (read) {
      offset = read.readOffset;
      output = (output + read.output).slice(-16_000);
      if (read.done) return { id: handle.id, command, done: true, exitCode: read.exitCode, output };
    }
    const expected = { url: expectedUrl, port: Number(new URL(expectedUrl).port) };
    const candidates = [...urlsFromOutput(output).reverse(), expected]
      .filter((c, i, all) => all.findIndex((x) => x.url === c.url) === i);
    for (const candidate of candidates) {
      try {
        const response = await fetch(candidate.url, { signal: AbortSignal.timeout(600), redirect: "manual" });
        if (response.status < 500) return { id: handle.id, command, done: false, exitCode: null, output, url: candidate.url };
      } catch { /* server may still be compiling */ }
    }
    await delay(250);
  } while (Date.now() < deadline);
  const read = ctx.shells!.read(handle.id, offset);
  if (read?.output) output = (output + read.output).slice(-16_000);
  return { id: handle.id, command, done: Boolean(read?.done), exitCode: read?.exitCode ?? null, output };
}

export const runProjectTool: Tool = {
  name: "run_project",
  description:
    "Start a local project and verify that its HTTP server responds. Detects common npm/pnpm/yarn/bun, Django, and static HTML projects. " +
    "Returns the managed background shell id and captured startup output. For Next.js watcher-limit errors it retries with Webpack mode and polling, without changing system settings or project files. Use this instead of shell commands ending in '&'.",
  requiresApproval: true,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Project folder relative to the current workspace. Defaults to the current folder." },
      command: { type: "string", description: "Optional explicit start command. If omitted, use the detected dev/start script." },
    },
  },
  async execute(args, ctx) {
    if (!ctx.shells) return "Error: managed background shells are not available.";
    const requested = String(args.path || ".");
    const root = resolve(ctx.cwd);
    let project = resolve(root, requested);
    if (project !== root && !project.startsWith(root + sep)) {
      return "Blocked: choose a project inside the current workspace; protected app folders cannot be run from this tool.";
    }
    if (!existsSync(project)) return "Error: project folder does not exist: " + requested;
    try {
      const realRoot = realpathSync(root);
      project = realpathSync(project);
      if (!project.startsWith(realRoot + sep) && project !== realRoot) return "Blocked: project paths cannot escape the current workspace through a symlink.";
      if (!statSync(project).isDirectory()) return "Error: the selected project path is not a folder.";
    } catch (error: any) {
      return "Error reading project folder: " + (error?.message || String(error));
    }
    if (isProtected(ctx, project)) return "Blocked: protected app folders cannot be run from this tool.";

    const pkg = readPackage(project);
    const reserved = spyroReservedPorts();
    let projectPort: number;
    try {
      projectPort = await findAvailablePort(reserved);
    } catch (error: any) {
      return `Could not choose a project port: ${error?.message || String(error)}`;
    }
    const detected = devCommand(project, pkg, projectPort);
    const command = String(args.command || detected?.command || "").trim();
    if (!command) return "Could not find a dev/start script in " + basename(project) + ". Pass the project's start command explicitly.";
    const requestedPort = portFromCommand(command);
    if (requestedPort && reserved.has(requestedPort)) {
      return `Refusing to start this project on port ${requestedPort}: Spyro Studio is already using that localhost port. Remove the hard-coded port from the command so Spyro can assign ${projectPort}, or choose another free port.`;
    }
    const isNext = Boolean(detected?.next || /\bnext(?:\s|$)|next\.js/i.test(command));
    const projectEnv = {
      PORT: String(projectPort),
      HOST: "127.0.0.1",
      SPYRO_RESERVED_PORTS: [...reserved].join(","),
    };
    const expectedUrl = `http://127.0.0.1:${projectPort}/`;

    let result = await launchAndObserve(command, project, ctx, expectedUrl, projectEnv);
    if (result.url) {
      return "Project server is responding at " + result.url + "\nManaged shell: " + result.id + "\nCommand: " + result.command + "\n\n" + (result.output.trim() || "(server started without startup output)");
    }

    if (watcherLimit(result.output) && isNext && !args.command && detected?.script === "dev") {
      if (!result.done) ctx.shells.kill(result.id);
      const fallback = webpackCommand(detected.runner);
      result = await launchAndObserve(fallback, project, ctx, expectedUrl, { ...projectEnv, WATCHPACK_POLLING: "true" });
      if (result.url) {
        return "The default Next.js dev server hit the OS watcher limit. Retried with Webpack mode and polling; the project now responds at " + result.url + ".\nManaged shell: " + result.id + "\nCommand: " + fallback + "\n\n" + result.output.trim();
      }
      return "Next.js hit the OS file-watcher limit. Spyro retried with Webpack and polling, but the server did not respond. No project or system settings were changed.\nManaged shell: " + result.id + (result.done ? " (exit " + result.exitCode + ")" : " (still starting; poll with bash_output using this shell id)") + "\nCommand: " + fallback + "\n\n" + (result.output.trim() || "No startup output yet.");
    }

    const state = result.done ? "exited with code " + result.exitCode : "is still running but has not reported a responding URL yet";
    return "Project server " + state + ". Spyro did not mark it as running because HTTP did not respond.\nManaged shell: " + result.id + "\nCommand: " + result.command + "\n\n" + (result.output.trim() || "No startup output yet. Poll this shell with the bash_output tool using the shell id above.");
  },
};
