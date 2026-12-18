import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Tool, ToolContext } from "./types.js";

const execFile = promisify(execFileCb);
async function run(cmd: string, args: string[], cwd: string, timeout = 120000) {
  try {
    const { stdout, stderr } = await execFile(cmd, args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024 });
    return { code: 0, stdout: String(stdout || "").trim(), stderr: String(stderr || "").trim() };
  } catch (e: any) {
    return { code: typeof e?.code === "number" ? e.code : 1, stdout: String(e?.stdout || "").trim(), stderr: String(e?.stderr || e?.message || e).trim() };
  }
}

export const publishProjectTool: Tool = {
  name: "publish_project",
  description:
    "Publish/deploy the current web project. Actions: status (check GitHub/Vercel connection), github_push (create/push repo; requires GitHub auth), github_pages (deploy static build folder to gh-pages branch; requires GitHub auth+repo), vercel_deploy (deploy to Vercel; requires Vercel auth). " +
    "Before push/deploy ask: Public or Private repo (explain tradeoff) and GitHub Pages vs Vercel vs full-stack setup. For private repos recommend Vercel; GitHub Pages may be limited on some private/org plans. " +
    "If DB/provider keys are needed (Supabase/Neon/Firebase/Render/Railway), ask only when required, never print/commit secrets, prefer .env.local or host env vars. After any secret use, remind user to revoke/rotate temporary keys. Never expose secrets.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["status", "github_push", "github_pages", "vercel_deploy"] },
      repoName: { type: "string", description: "GitHub repo name (for github_push)" },
      visibility: { type: "string", enum: ["private", "public"], description: "GitHub repo visibility" },
      buildDir: { type: "string", description: "Build folder for GitHub Pages (default dist, or . for static)" },
      projectName: { type: "string", description: "Vercel project name" },
      target: { type: "string", enum: ["preview", "production"], description: "Vercel deploy target" },
      confirm: { type: "boolean", description: "Must be true to perform deploy/push actions after user confirms" },
    },
    required: ["action"],
  },
  async execute(args: any, ctx: ToolContext): Promise<string> {
    const action = String(args.action || "status");
    const cwd = resolve(ctx.cwd);
    if (action === "status") {
      const [gh, vercel, gitRepo, remote, branch] = await Promise.all([
        run("gh", ["auth", "status", "--hostname", "github.com"], cwd, 8000),
        run("vercel", ["whoami"], cwd, 8000),
        run("git", ["rev-parse", "--is-inside-work-tree"], cwd, 8000),
        run("git", ["remote", "get-url", "origin"], cwd, 8000),
        run("git", ["branch", "--show-current"], cwd, 8000),
      ]);
      return JSON.stringify({
        githubConnected: gh.code === 0,
        vercelConnected: vercel.code === 0,
        vercelUser: vercel.code === 0 ? vercel.stdout : "",
        isGitRepo: gitRepo.code === 0 && gitRepo.stdout.trim() === "true",
        remote: remote.code === 0 ? remote.stdout : "",
        branch: branch.code === 0 ? branch.stdout : "",
        cwd,
      }, null, 2);
    }

    if (args.confirm !== true) {
      return "Confirmation required. Ask the user to confirm the deploy/push action, then call publish_project again with confirm:true.";
    }

    if (action === "github_push") {
      const repoName = String(args.repoName || basename(cwd)).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "spyro-project";
      const visibility = args.visibility === "public" ? "public" : "private";
      const auth = await run("gh", ["auth", "status", "--hostname", "github.com"], cwd, 8000);
      if (auth.code !== 0) return "GitHub is not connected. Ask user to connect GitHub first (`gh auth login --web --hostname github.com --git-protocol https` in Spyro terminal / Publish panel), then retry.";
      const inRepo = await run("git", ["rev-parse", "--is-inside-work-tree"], cwd);
      if (inRepo.code !== 0) { const init = await run("git", ["init"], cwd); if (init.code !== 0) return `git init failed: ${init.stderr}`; }
      await run("git", ["add", "-A", "--", ".", ":(exclude,glob)**/.env*", ":(exclude,glob)**/*.pem", ":(exclude,glob)**/*.key"], cwd);
      const staged = await run("git", ["diff", "--cached", "--name-only"], cwd);
      if (!staged.stdout) return "No files to commit/push.";
      const user = await run("gh", ["api", "user", "--jq", ".login,.id,.name"], cwd, 15000);
      if (user.code !== 0) return `Could not read GitHub user: ${user.stderr}`;
      const lines = user.stdout.split(/\r?\n/);
      const login = (lines[0] || "").trim();
      const id = (lines[1] || "").trim();
      const name = (lines[2] || login).trim() || login;
      await run("git", ["config", "user.name", name], cwd);
      await run("git", ["config", "user.email", `${id}+${login}@users.noreply.github.com`], cwd);
      let branch = (await run("git", ["branch", "--show-current"], cwd)).stdout.trim();
      if (!branch) { await run("git", ["checkout", "-B", "main"], cwd); branch = "main"; }
      await run("git", ["commit", "-m", "Build and update project with Spyro"], cwd);
      const origin = await run("git", ["remote", "get-url", "origin"], cwd);
      if (origin.code !== 0) {
        const create = await run("gh", ["repo", "create", `${login}/${repoName}`, `--${visibility}`, "--source", ".", "--remote", "origin"], cwd, 120000);
        if (create.code !== 0) return `GitHub repo create failed: ${create.stderr || create.stdout}`;
      }
      const push = await run("git", ["push", "--set-upstream", "origin", branch], cwd, 120000);
      if (push.code !== 0) return `Push failed: ${push.stderr || push.stdout}`;
      const remote = await run("git", ["remote", "get-url", "origin"], cwd);
      return `Pushed to GitHub: ${remote.stdout} (branch ${branch})`;
    }

    if (action === "github_pages") {
      const buildDir = String(args.buildDir || "dist").trim() || "dist";
      const auth = await run("gh", ["auth", "status", "--hostname", "github.com"], cwd, 8000);
      if (auth.code !== 0) return "GitHub is not connected. Connect GitHub first.";
      const origin = await run("git", ["remote", "get-url", "origin"], cwd);
      if (origin.code !== 0) return "No GitHub remote found. Push to GitHub first.";
      const absBuild = resolve(cwd, buildDir);
      if (!existsSync(absBuild) || !statSync(absBuild).isDirectory()) return `Build folder not found: ${buildDir}. Build the project first (e.g. dist/build/out) then retry.`;
      const user = await run("gh", ["api", "user", "--jq", ".login,.id,.name"], cwd, 15000);
      if (user.code !== 0) return `Could not read GitHub user: ${user.stderr}`;
      const [login, id, name] = user.stdout.split(/\r?\n/).map(v => (v||"").trim());
      const repoName = origin.stdout.trim().split("/").pop()?.replace(/\.git$/, "") || "repo";
      const tmp = `/tmp/spyro-gh-pages-${Date.now()}`;
      await run("rm", ["-rf", tmp], cwd);
      await run("cp", ["-R", absBuild, tmp], cwd);
      const r = async (a: string[], t=120000) => { const x = await run("git", a, tmp, t); if (x.code !== 0) throw new Error(x.stderr || x.stdout || a.join(" ")); };
      await r(["init"]); await r(["config","user.name", name || login]); await r(["config","user.email", `${id}+${login}@users.noreply.github.com`]);
      await r(["checkout","-B","gh-pages"]); await r(["add","-A"]);
      await run("git", ["commit","-m","Deploy to GitHub Pages via Spyro"], tmp, 120000);
      await r(["remote","add","origin", origin.stdout.trim()]);
      const push = await run("git", ["push","-f","origin","gh-pages"], tmp, 120000);
      if (push.code !== 0) return `GitHub Pages push failed: ${push.stderr || push.stdout}`;
      return `Deployed to GitHub Pages (gh-pages branch).\nURL (after Pages enabled): https://${login}.github.io/${repoName}/\nIf needed, set GitHub repo Settings → Pages → Source: Deploy from branch gh-pages / (root).`;
    }

    if (action === "vercel_deploy") {
      const target = args.target === "production" ? "production" : "preview";
      const projectName = String(args.projectName || basename(cwd)).trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63) || "spyro-project";
      const vercelVersion = await run("vercel", ["--version"], cwd, 8000);
      const cmd = vercelVersion.code === 0 ? "vercel" : "npx";
      const prefix = cmd === "vercel" ? [] : ["--yes", "vercel"];
      const auth = await run(cmd, [...prefix, "whoami"], cwd, 20000);
      if (auth.code !== 0) return "Vercel is not connected. Ask user to connect Vercel first (Publish panel / `npx vercel login`), then retry.";
      if (!existsSync(resolve(cwd, ".vercel", "project.json"))) {
        const link = await run(cmd, [...prefix, "link", "--yes", "--project", projectName], cwd, 120000);
        if (link.code !== 0) return `Vercel link failed: ${link.stderr || link.stdout}`;
      }
      const deployArgs = ["deploy", "--yes", "--cwd", cwd];
      if (target === "production") deployArgs.push("--prod");
      const dep = await run(cmd, [...prefix, ...deployArgs], cwd, 12 * 60_000);
      if (dep.code !== 0) return `Vercel deploy failed: ${dep.stderr || dep.stdout}`;
      const url = dep.stdout.split(/\s+/).find((p) => /^https:\/\//.test(p)) || "";
      return `Vercel ${target} deploy complete.${url ? `\nURL: ${url}` : ""}\n${dep.stdout.slice(-1200)}`;
    }

    return `Unknown action: ${action}`;
  },
};
