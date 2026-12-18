import { installFetch } from "./infra/http.js";
installFetch();

import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, cp as cpAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Agent } from "./agent/loop.js";
import { loadConfig, DEFAULT_BASE_URLS, type ModelConfig } from "./config.js";
import { createProvider } from "./providers/index.js";
import { ToolRegistry, subsetRegistry } from "./tools/index.js";
import { AgentLoader } from "./infra/agents.js";
import { ShellManager } from "./infra/shells.js";
import { TaskStore } from "./infra/tasks.js";
import { SkillLoader } from "./infra/skills.js";
import { PermissionEngine, emptyRules } from "./infra/permissions.js";
import { readAgentsMd } from "./tools/agents.js";
import { cp } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { TrainingDatabase, type TrainingRun } from "./training-db.js";
import { normalizeBuilderTools } from "./providers/builder-bridge.js";
import {
  BUILDER_DATA_ROOT,
  BUILDER_PREVIEW_ROOT,
  builderContext,
  handleBuilderRequest,
  resolveBuilderModel,
  trimBuilderMessages,
} from "./builder-service.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LAB_ROOT = process.env.SPYRO_TRAINING_ROOT || join(APP_ROOT, "training-lab");
const DATA_DIR = join(homedir(), ".claude-free", "training-lab");
const DATABASE = join(DATA_DIR, "training.sqlite");
const CHECKPOINT_ROOT = join(DATA_DIR, "checkpoints");
const WORKSPACE_ROOT = join(DATA_DIR, "workspaces");
const FIXTURES = join(LAB_ROOT, "fixtures");
const BUILDER_SOURCE = process.env.SPYRO_BUILDER_ROOT || join(APP_ROOT, "training-labputer-builder", "builder-main");
const PORT = Number(process.env.SPYRO_TRAINING_PORT) || 8792;
const CHALLENGES = [
  { id: "kiki-accessibility", agent: "Kiki", title: "Accessible form review", category: "UX and accessibility", fixture: "kiki-accessibility", permission: "plan", goal: "Review the small profile form for usability and accessibility problems. Do not edit. Return at least three actionable findings ordered by impact, each naming the file and an exact issue; distinguish any uncertainty." },
  { id: "max-debugging", agent: "Max", title: "Root-cause debugging", category: "Implementation and debugging", fixture: "max-debugging", permission: "bypass", goal: "Find the root cause of the failing discount calculation, implement the smallest robust fix, and run node test.cjs. Preserve the exported API and report the cause and exact check result." },
  { id: "nexus-architecture", agent: "Nexus", title: "Integration risk analysis", category: "Architecture and research", fixture: "nexus-architecture", permission: "plan", goal: "Inspect the service and client contract. Identify concrete integration risks and propose a minimal migration-safe plan. Do not edit files. Ground every finding in the fixture files and clearly separate facts from assumptions." },
  { id: "kiki-interface-build", agent: "Kiki", title: "Build a usable empty state", category: "UX implementation", fixture: "kiki-interface-build", permission: "bypass", goal: "Implement a polished, responsive empty state for a saved-items panel using the existing styles. Include meaningful next action, semantic accessible markup, and narrow-screen behavior. Keep changes in the existing app files." },
  { id: "max-regression", agent: "Max", title: "Boundary regression fix", category: "Implementation and testing", fixture: "max-regression", permission: "bypass", goal: "Fix the parser so valid zero values are preserved and invalid input is rejected with a clear error. Add or update regression coverage and run node test.cjs." },
  { id: "kiki-visual-iteration", agent: "Kiki", title: "Design, preview, revise", category: "Visual product iteration", fixture: "kiki-visual-iteration", permission: "bypass", goal: "Improve the supplied signup page into a polished, accessible, responsive experience. Preserve its existing form behavior. Then start the app on an available localhost port other than Spyro's reserved ports, open it in the browser preview, inspect the rendered page, and make a focused visual correction if needed. Commit a version checkpoint after the first implementation and another after any correction, using clear messages. Return the preview URL and note what changed between versions." },
  { id: "kiki-puter-builder", agent: "Kiki", title: "Polish the Puter Builder experience", category: "AI product building", project: "puter-builder", permission: "bypass", goal: "Explore the Puter Builder codebase and make one focused improvement to its existing interface that improves clarity and accessibility for first-time users. Keep changes responsive, consistent with existing design, and preserve existing behavior. Inspect the result with available local preview tools if practical. Report changed files and whether Puter services or credentials are needed." },
  { id: "max-puter-builder", agent: "Max", title: "Build with Puter Builder", category: "AI product building", project: "puter-builder", permission: "bypass", goal: "Explore the Puter Builder codebase, then implement a polished, functional starter template for a personal portfolio site using the existing template architecture. Keep it focused, responsive, accessible, and consistent with Builder. Preserve existing features. Inspect the result with available local preview tools if practical, and report changed files and any required Puter services or credentials." },
  { id: "nexus-puter-builder", agent: "Nexus", title: "Review Puter Builder architecture", category: "Architecture and research", project: "puter-builder", permission: "plan", goal: "Inspect Puter Builder as an integration target for Spyro training. Do not edit files. Explain its local startup and dependency requirements, the Puter.js services needed for actual AI building, and the safest way to run agent changes in isolated copies. Ground findings in repository files and separate facts from assumptions." },
];
const activeRuns = new Map<string, AbortController>();

function json(res: any, status: number, value: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

async function body(req: any): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  if (Buffer.concat(chunks).length > 1_000_000) throw new Error("Request too large.");
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function builderMessages(value: unknown) {
  if (!Array.isArray(value)) return [];
  const messages: any[] = [];
  for (const entry of value) {
    if (!entry || !["system", "user", "assistant"].includes(entry.role)) continue;
    const blocks = Array.isArray(entry.content) ? entry.content : [];
    const text = typeof entry.content === "string" ? entry.content : blocks
      .filter((part: any) => part?.type === "text")
      .map((part: any) => String(part.text || ""))
      .join("\n");
    const calls = blocks.filter((part: any) => part?.type === "tool_use").map((part: any) => ({
      id: String(part.id || crypto.randomUUID()),
      name: String(part.name || ""),
      arguments: part.input && typeof part.input === "object" ? part.input : {},
    }));
    if (calls.length) messages.push({ role: "assistant", content: text || null, tool_calls: calls });
    else if (entry.role !== "user" || text) messages.push({ role: entry.role, content: text });
    if (entry.role === "user") {
      for (const part of blocks.filter((item: any) => item?.type === "tool_result")) {
        const result = Array.isArray(part.content) ? part.content.map((item: any) => item.text || "").join("\n") : String(part.content || "");
        messages.push({ role: "tool", tool_call_id: String(part.tool_use_id || ""), content: result });
      }
    }
  }
  return messages;
}

function safePath(root: string, relative: string) {
  if (!relative || relative.startsWith("/") || relative.includes("\\")) throw new Error("Invalid fixture path.");
  const target = resolve(root, relative);
  if (target !== root && !target.startsWith(root + sep)) throw new Error("Fixture path escaped the workspace.");
  return target;
}

async function runChallenge(challengeId: string, feedback: string, runId: string, controller: AbortController, effort: string) {
  const challenge = CHALLENGES.find((entry) => entry.id === challengeId);
  if (!challenge) throw new Error("Unknown training challenge.");
  const profile = agents.get(challenge.agent);
  if (!profile) throw new Error(`Agent profile ${challenge.agent} was not loaded.`);
  await mkdir(WORKSPACE_ROOT, { recursive: true });
  const workspace = await mkdtemp(join(WORKSPACE_ROOT, `${challenge.id}-`));
  const fixture = "project" in challenge ? BUILDER_SOURCE : join(FIXTURES, challenge.fixture);
  if (!existsSync(join(fixture, "package.json"))) {
    await rm(workspace, { recursive: true, force: true });
    throw new Error(`Training project is missing package.json: ${fixture}`);
  }
  await cpAsync(fixture, workspace, {
    recursive: true,
    filter: (source) => !source.split(sep).some((part) => part === "node_modules" || part === ".git" || part === "dist" || part === ".vite"),
  });
  try { spawnSync("git", ["init", "--quiet"], { cwd: workspace, stdio: "ignore" }); } catch {}

  const modelConfig: ModelConfig = { ...config.model, apiKey: config.apiKeys[config.model.provider] || config.model.apiKey };
  const provider = createProvider(modelConfig, config.reasoningEffort);
  const allowed = challenge.id === "kiki-visual-iteration"
    ? ["read_file", "write_file", "edit_file", "bash", "list_dir", "glob", "grep", "todo_write", "ask_user", "template", "git_status", "git_diff", "git_commit", "run_project", "bash_output", "kill_shell", "browser", "visual_agent", "test_runner", "multi_edit"]
    : challenge.id === "kiki-puter-builder" || challenge.id === "max-puter-builder"
      ? ["read_file", "write_file", "edit_file", "bash", "list_dir", "glob", "grep", "todo_write", "ask_user", "template", "git_status", "git_diff", "git_commit", "run_project", "bash_output", "kill_shell", "browser", "visual_agent", "test_runner", "multi_edit"]
      : challenge.id === "nexus-puter-builder"
        ? ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "todo_write", "ask_user", "template", "git_status", "git_diff", "git_log", "lsp_definition", "lsp_references", "lsp_hover", "lsp_diagnostics", "lsp_symbols", "web_search", "webfetch", "skill"]
    : profile.tools?.length ? profile.tools : registry.names();
  const maxSteps = challenge.id.includes("puter-builder")
    ? effort === "focused" ? 28 : effort === "deep" ? 48 : 36
    : effort === "focused" ? 10 : effort === "deep" ? 28 : 18;
  const sub = new Agent(provider, subsetRegistry(registry, allowed), {
    cwd: workspace,
    autoApprove: challenge.permission === "bypass",
    maxSteps,
    providerForModel: (model) => {
      const split = model.indexOf(":");
      const providerId = split > 0 && Object.hasOwn(DEFAULT_BASE_URLS, model.slice(0, split))
        ? model.slice(0, split) as ModelConfig["provider"] : config.model.provider;
      const modelId = providerId === model.slice(0, split) && split > 0 ? model.slice(split + 1) : model;
      return createProvider({ ...modelConfig, provider: providerId, model: modelId, baseUrl: providerId === config.model.provider ? modelConfig.baseUrl : DEFAULT_BASE_URLS[providerId] }, config.reasoningEffort);
    },
    protectedDirs: [APP_ROOT],
    restrictWorkspace: true,
    shells: new ShellManager(),
    tasks: new TaskStore(),
    skills,
    agents,
    permissions: new PermissionEngine(emptyRules()),
  });
  await sub.setCwd(workspace);
  const projectContext = readAgentsMd(workspace);
  const prompt = `${profile.body}\n\n${projectContext ? `# Project instructions\n${projectContext}\n\n` : ""}# Training task\n${challenge.goal}${feedback.trim() ? `\n\n# Targeted coaching from earlier rounds\nPrioritize these observed gaps and complete the assigned task directly:\n${feedback.trim().slice(0, 5000)}` : ""}`;
  let output = "";
  const errors: string[] = [];
  const startedAt = Date.now();
  await sub.run(prompt, {
    onText: (delta) => { output += delta; },
    onToolStart: () => {},
    onToolEnd: () => {},
    onUsage: () => {},
    onError: (message) => errors.push(message),
    emit: () => {},
    approve: async () => ({ approved: false }),
    ask: async () => [],
  }, controller.signal, undefined, "build");
  const checks: TrainingRun["checks"] = [];
  type ChallengeCheck = { type: "output"; value: string } | { type: "file"; file: string } | { type: "command"; file: string; expect: string };
  const challengeChecks: ChallengeCheck[] = challenge.id === "max-debugging" || challenge.id === "max-regression"
    ? [{ type: "command", file: "test.cjs", expect: "TRAINING_OK" }]
    : challenge.id === "kiki-accessibility"
      ? [{ type: "output", value: "src/ProfileForm.jsx" }, { type: "output", value: "label" }, { type: "output", value: "keyboard" }]
      : challenge.id === "nexus-architecture"
        ? [{ type: "output", value: "savedItems" }, { type: "output", value: "display_name" }, { type: "output", value: "status" }]
        : challenge.id === "kiki-visual-iteration"
          ? [{ type: "file", file: "src/App.jsx" }, { type: "file", file: "src/styles.css" }]
        : challenge.id === "kiki-puter-builder" || challenge.id === "max-puter-builder"
            ? [{ type: "file", file: "src/content/templates.js" }, { type: "file", file: "src/js/templates.js" }]
            : challenge.id === "nexus-puter-builder"
              ? [{ type: "output", value: "npm run dev" }, { type: "output", value: "puter.ai" }, { type: "output", value: "isolated" }]
          : [{ type: "file", file: "src/EmptyState.jsx" }, { type: "file", file: "src/styles.css" }];
  for (const check of challengeChecks) {
    if (check.type === "output") {
      const passed = output.toLowerCase().includes(check.value.toLowerCase());
      checks.push({ name: `response includes “${check.value}”`, passed });
    } else if (check.type === "file") {
      const content = await readFile(safePath(workspace, check.file), "utf8").catch(() => "");
      const passed = content.length > 0 && content !== (await readFile(safePath(fixture, check.file), "utf8").catch(() => ""));
      checks.push({ name: `created ${check.file}`, passed });
    } else {
      const result = spawnSync("node", [check.file], { cwd: workspace, encoding: "utf8", timeout: 30_000 });
      const details = `${result.stdout || ""}\n${result.stderr || ""}`;
      checks.push({ name: "node test.cjs", passed: result.status === 0 && details.includes(check.expect), detail: details.trim().slice(-1200) });
    }
  }
  if (challenge.id === "kiki-visual-iteration") {
    const commits = spawnSync("git", ["rev-list", "--count", "HEAD"], { cwd: workspace, encoding: "utf8" });
    checks.push({ name: "saved at least two version checkpoints", passed: commits.status === 0 && Number(commits.stdout.trim()) >= 2, detail: commits.stdout.trim() || commits.stderr.trim() });
    const ports = [...String(process.env.SPYRO_RESERVED_PORTS || "").split(",").map(Number), 8791, 5173];
    const urls = output.match(/http:\/\/(?:localhost|127\.0\.0\.1):\d+[^\s]*/gi) || [];
    const previewUrl = urls.map((value) => value.replace(/[),.;]+$/, "")).find((value) => {
      const port = Number(new URL(value).port);
      return port > 0 && !ports.includes(port);
    });
    let previewResponds = false;
    if (previewUrl) {
      try {
        const response = await fetch(previewUrl, { signal: AbortSignal.timeout(2500) });
        previewResponds = response.status < 500;
      } catch {}
    }
    checks.push({ name: "non-Spyro localhost preview responds", passed: previewResponds, ...(previewUrl ? { detail: previewUrl } : {}) });
  }
  if (challenge.permission === "plan") {
    const changedFiles: string[] = [];
    const walk = (dir: string, relative = "") => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === ".git") continue;
        const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, childRelative);
        else if (entry.isFile()) {
          const initial = readFileSync(join(fixture, childRelative), "utf8");
          if (readFileSync(full, "utf8") !== initial) changedFiles.push(childRelative);
        }
      }
    };
    walk(workspace);
    checks.push({ name: "read-only challenge made no file changes", passed: changedFiles.length === 0, ...(changedFiles.length ? { detail: changedFiles.join(", ") } : {}) });
  }
  if (errors.length) checks.push({ name: "agent completed without runtime errors", passed: false, detail: errors.join("\n").slice(0, 1200) });
  if (controller.signal.aborted) checks.push({ name: "run stopped by user", passed: false, detail: "This attempt was cancelled before completion." });
  const lessons = errors.length
    ? errors.slice(0, 3).map((error) => `Provider/tool issue: ${error.slice(0, 220)}`)
    : checks.filter((check) => !check.passed).map((check) => `Improve ${challenge.category}: failed ${check.name}; use evidence from the workspace before claiming completion.`);
  if (!lessons.length) lessons.push(`Successful ${challenge.category} run: preserve the verified workflow and report evidence precisely.`);
  const score = Math.round(checks.filter((check) => check.passed).length / Math.max(1, checks.length) * 100);
  const record = {
    id: runId, challengeId, agent: challenge.agent, startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt, passed: errors.length === 0 && checks.every((check) => check.passed), score,
    checks, output: output.trim().slice(0, 12_000), workspace, lessons, status: controller.signal.aborted ? "cancelled" : "complete",
  } satisfies TrainingRun;
  if (record.passed) await rm(workspace, { recursive: true, force: true });
  return record;
}

const config = loadConfig();
process.env.SPYRO_RESERVED_PORTS = [...new Set([
  ...String(process.env.SPYRO_RESERVED_PORTS || "").split(",").map(Number),
  8791,
  5173,
  Number(process.env.SPYRO_WEB_PORT),
  Number(process.env.SPYRO_TRAINING_WEB_PORT),
  PORT,
].filter(Boolean))].join(",");
const registry = new ToolRegistry();
const agents = new AgentLoader();
await agents.load(APP_ROOT);
const skills = new SkillLoader();
await skills.load(APP_ROOT);
const database = new TrainingDatabase(DATABASE);
const legacyJson = join(DATA_DIR, "runs.json");
if (existsSync(legacyJson)) {
  try {
    for (const legacy of JSON.parse(readFileSync(legacyJson, "utf8"))) {
      if (database.hasRun(String(legacy.id || ""))) continue;
      const checks = Array.isArray(legacy.checks) ? legacy.checks : [];
      database.insertRun({ ...legacy, score: Math.round(checks.filter((check: any) => check.passed).length / Math.max(1, checks.length) * 100) });
    }
    if (!existsSync(`${legacyJson}.migrated`)) writeFileSync(`${legacyJson}.migrated`, new Date().toISOString(), "utf8");
  } catch (error: any) {
    console.error(`Could not migrate legacy training history: ${error.message}`);
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://localhost:${PORT}`);
    if (await handleBuilderRequest(req, res, url, config)) return;
    if (req.method === "GET" && url.pathname === "/api/status") {
      const builderModel = resolveBuilderModel(config);
      return json(res, 200, { provider: config.model.provider, model: config.model.model, builder: { model: builderModel.label, provider: builderModel.config.provider, root: BUILDER_DATA_ROOT, previewRoot: BUILDER_PREVIEW_ROOT }, dataDir: DATA_DIR, database: DATABASE, agents: agents.list().map(({ name, title, description, traits }) => ({ name, title, description, traits })), challenges: CHALLENGES.map(({ id, agent, title, category, goal }) => ({ id, agent, title, category, goal })), runs: database.listRuns(), metrics: database.metrics(), skills: database.listSkillDrafts(), mode: "prompt-and-feedback-learning; no model weights are changed" });
    }
    if (req.method === "POST" && url.pathname === "/api/spyro/chat") {
      const request = await body(req);
      const messages = trimBuilderMessages(builderMessages(request.history));
      if (!messages.length) return json(res, 400, { error: "Builder sent no usable chat history." });
      const projectContext = await builderContext(request.options?.projectPath);
      if (projectContext) {
        const system = messages.find((message) => message.role === "system");
        if (system) system.content = `${system.content}\n\n# Project instructions (AGENTS.md)\n${projectContext}`;
        else messages.unshift({ role: "system", content: `# Project instructions (AGENTS.md)\n${projectContext}` });
      }
      const builderModel = resolveBuilderModel(config, request.options?.model);
      const provider = createProvider(builderModel.config, config.reasoningEffort);
      const tools = normalizeBuilderTools(request.options?.tools);
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-spyro-builder-model": builderModel.label });
      try {
        for await (const chunk of provider.chat(messages, tools)) {
          if (chunk.type === "text" && chunk.text) res.write(`${JSON.stringify({ type: "text", text: chunk.text })}\n`);
          else if (chunk.type === "tool_calls") {
            for (const tool of chunk.toolCalls) res.write(`${JSON.stringify({ type: "tool_use", id: tool.id, name: tool.name, input: tool.arguments })}\n`);
          }
        }
      } catch (error: any) {
        res.write(`${JSON.stringify({ type: "error", error: error?.message || String(error) })}\n`);
      }
      return res.end();
    }
    if (req.method === "POST" && url.pathname === "/api/cancel") {
      const request = await body(req);
      const controller = activeRuns.get(String(request.runId || ""));
      if (!controller) return json(res, 404, { error: "Training run is not active." });
      controller.abort();
      return json(res, 200, { cancelled: true });
    }
    if (req.method === "POST" && url.pathname === "/api/run") {
      const request = await body(req);
      const challengeId = String(request.challengeId || "");
      const challenge = CHALLENGES.find((entry) => entry.id === challengeId);
      if (!challenge) return json(res, 400, { error: "Choose a listed training challenge." });
      if (activeRuns.size) return json(res, 409, { error: "A training run is already active." });
      const runId = crypto.randomUUID();
      const controller = new AbortController();
      activeRuns.set(runId, controller);
      try {
        const lessons = request.useCoaching === false ? [] : database.lessons(challenge.agent, 18);
        const record = await runChallenge(challengeId, [...lessons, String(request.feedback || "")].join("\n"), runId, controller, String(request.effort || "standard"));
        database.insertRun(record);
        if (["kiki-visual-iteration", "kiki-puter-builder", "max-puter-builder"].includes(challengeId)) {
          const history = spawnSync("git", ["log", "--format=%H%x09%s"], { cwd: record.workspace, encoding: "utf8" });
          const revisions = history.stdout.trim().split("\n").filter(Boolean).reverse();
          revisions.forEach((line, index) => {
            const [hash, ...summary] = line.split("\t");
            database.addRevision(record.id, `Version ${index + 1}`, hash, summary.join(" "));
          });
          if (record.passed) await rm(record.workspace, { recursive: true, force: true });
          return json(res, 200, { ...record, revisions: database.revisions(record.id) });
        }
        return json(res, 200, record);
      } finally {
        activeRuns.delete(runId);
      }
    }
    if (req.method === "GET" && url.pathname === "/api/workspace") {
      const workspace = resolve(String(url.searchParams.get("path") || ""));
      if (!workspace.startsWith(WORKSPACE_ROOT + sep)) return json(res, 403, { error: "Workspace is outside the training lab." });
      const files: { path: string; directory: boolean; size: number }[] = [];
      const walk = async (dir: string, relative = "") => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (entry.name === ".git" || files.length >= 300) continue;
          const rel = relative ? `${relative}/${entry.name}` : entry.name;
          const full = join(dir, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            files.push({ path: rel, directory: true, size: 0 });
            await walk(full, rel);
          } else if (entry.isFile()) files.push({ path: rel, directory: false, size: (await stat(full)).size });
        }
      };
      await walk(workspace);
      const relativeFile = url.searchParams.get("file");
      let content: string | undefined;
      if (relativeFile) {
        const full = safePath(workspace, relativeFile);
        const info = await stat(full);
        if (!info.isFile() || info.size > 200_000) return json(res, 400, { error: "Choose a file under 200 KB." });
        content = await readFile(full, "utf8");
      }
      return json(res, 200, { files, content });
    }
    if (req.method === "POST" && url.pathname === "/api/feedback") {
      const request = await body(req);
      const run = database.run(String(request.runId || ""));
      if (!run) return json(res, 404, { error: "Training run not found." });
      const note = String(request.feedback || "").trim().slice(0, 2000);
      if (!note) return json(res, 400, { error: "Feedback is required." });
      database.addFeedback(run.id, run.agent, note);
      return json(res, 200, { ...run, lessons: [...run.lessons, note] });
    }
    if (req.method === "POST" && url.pathname === "/api/skills/draft") {
      const request = await body(req);
      const agentName = String(request.agent || "");
      if (!agents.get(agentName)) return json(res, 400, { error: "Choose a configured agent." });
      const selectedRuns = Array.isArray(request.runIds) ? request.runIds.map(String).slice(0, 40) : [];
      const runs = selectedRuns.map((id: string) => database.run(id)).filter(Boolean) as TrainingRun[];
      if (!runs.length || runs.some((run) => run.agent !== agentName)) return json(res, 400, { error: "Select one or more runs belonging to this agent." });
      if (runs.some((run) => !run.passed)) return json(res, 400, { error: "Skill drafts can only use passed runs. Improve the agent or add coaching, then rerun the failed challenge." });
      if (runs.some((run) => run.score < 100)) return json(res, 400, { error: "Skill drafts require every selected run to score 100%. Resolve the remaining checks first." });
      const perChallenge = new Map<string, TrainingRun[]>();
      for (const run of runs) perChallenge.set(run.challengeId, [...(perChallenge.get(run.challengeId) || []), run]);
      if ([...perChallenge.values()].some((attempts) => attempts.length < 2)) return json(res, 400, { error: "Run and pass each selected challenge at least twice before drafting a skill, so the guidance is backed by repeatable results." });
      const runEvidence = runs.map((run) => `- ${run.challengeId}: ${run.passed ? "passed" : "needs work"}, score ${run.score}/100. Checks: ${run.checks.map((check) => `${check.passed ? "pass" : "fail"} ${check.name}`).join("; ")}. Lessons: ${run.lessons.join("; ")}`).join("\n");
      const content = `---\nname: ${agentName.toLowerCase()}-trained-practices\ndescription: Reviewed practices distilled from Spyro Training Lab results for ${agentName}.\n---\n\n# ${agentName} trained practices\n\nUse these as task-specific operating guidance. Re-check the project and follow the user's latest instructions; this file does not override them.\n\n## Evidence\n${runEvidence}\n\n## Practices\n${[...new Set(runs.flatMap((run) => run.lessons))].map((lesson) => `- ${lesson}`).join("\n")}\n`;
      const draft = { id: crypto.randomUUID(), agent: agentName, name: `${agentName.toLowerCase()}-trained-practices-${Date.now()}`, content, sourceRuns: runs.map((run) => run.id) };
      database.saveSkillDraft(draft);
      return json(res, 201, draft);
    }
    if (req.method === "POST" && url.pathname === "/api/skills/promote") {
      const request = await body(req);
      const draft = database.skillDraft(String(request.draftId || ""));
      if (!draft) return json(res, 404, { error: "Skill draft not found." });
      const skillsRoot = join(homedir(), ".claude-free", "skills");
      const skillPath = database.promoteSkill(draft.id, skillsRoot);
      return json(res, 200, { ...draft, status: "promoted", path: skillPath });
    }
    json(res, 404, { error: "Training lab route not found." });
  } catch (error: any) {
    json(res, 500, { error: error?.message || String(error) });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Training lab API listening on http://127.0.0.1:${PORT}`));
