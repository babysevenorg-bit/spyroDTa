import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Tool } from "./types.js";

function readPkg(cwd: string): any {
  try { return JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")); } catch { return null; }
}

function hasScript(pkg: any, name: string): boolean {
  return Boolean(pkg?.scripts && typeof pkg.scripts[name] === "string" && pkg.scripts[name].trim());
}

function pickChecks(cwd: string): string[] {
  const pkg = readPkg(cwd);
  const checks: string[] = [];
  if (pkg) {
    const pm = existsSync(join(cwd, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(cwd, "yarn.lock")) ? "yarn" : existsSync(join(cwd, "bun.lockb")) || existsSync(join(cwd, "bun.lock")) ? "bun" : "npm";
    const run = (s: string) => pm === "npm" ? `npm run ${s}` : pm === "yarn" ? `yarn ${s}` : `${pm} run ${s}`;
    for (const s of ["typecheck", "check", "lint", "test", "build"]) {
      if (hasScript(pkg, s)) checks.push(run(s));
    }
    if (!checks.length && hasScript(pkg, "dev")) checks.push(`${run("build")}`);
  }
  if (existsSync(join(cwd, "pyproject.toml")) || existsSync(join(cwd, "pytest.ini"))) checks.push("python -m pytest -q");
  if (existsSync(join(cwd, "go.mod"))) checks.push("go test ./...");
  return checks.slice(0, 4);
}

export const verifyProjectTool: Tool = {
  name: "verify_project",
  description: "Detect and run relevant project verification checks (typecheck/lint/test/build) in the workspace. Use after code changes before claiming done.",
  parameters: {
    type: "object",
    properties: {
      cwd: { type: "string", description: "Project directory (defaults to current workspace)." },
      commands: { type: "array", items: { type: "string" }, description: "Optional explicit commands to run instead of auto-detection." },
    },
    required: [],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    if (!ctx.shells) return "Error: shell is unavailable.";
    const cwd = String(args.cwd || ctx.cwd || ".").trim() || ctx.cwd;
    const explicit = Array.isArray(args.commands) ? args.commands.map((c) => String(c)).filter(Boolean).slice(0, 4) : [];
    const commands = explicit.length ? explicit : pickChecks(cwd);
    if (!commands.length) return "No verification commands detected. Add/check package.json scripts (typecheck/lint/test/build) or pass commands explicitly.";

    const results: string[] = [];
    for (const command of commands) {
      if (ctx.signal?.aborted) return results.join("\n\n") + "\n\n[cancelled]";
      const handle = ctx.shells.start(command, cwd, 5 * 60 * 1000, ctx.signal);
      let offset = 0;
      let out = "";
      while (true) {
        const part = ctx.shells.read(handle.id, offset);
        if (!part) break;
        offset = part.readOffset;
        out += part.output;
        if (part.done) {
          const tail = out.trim().split("\n").slice(-40).join("\n");
          results.push(`$ ${command}\nexit: ${part.exitCode}\n${tail || "(no output)"}`);
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    const ok = results.every((r) => /exit: 0\b/.test(r));
    return (ok ? "VERIFICATION PASSED\n\n" : "VERIFICATION FAILED\n\n") + results.join("\n\n---\n\n");
  },
};
