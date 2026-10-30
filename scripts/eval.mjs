#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "server", "dist", "cli-main.js");
const TASKS = path.join(ROOT, "evals", "tasks.json");
const HELP = `Spyro task evaluation

Runs a small, repeatable task set against the configured model. This sends prompts
to that model and may incur API cost. Build first with: npm run build

Uses the provider/model saved in ~/.claude-free/config.json by default. Override
with SPYRO_EVAL_PROVIDER / SPYRO_EVAL_MODEL, and optionally set
SPYRO_EVAL_API_KEY / SPYRO_EVAL_BASE_URL. Local Ollama needs no API key.

Usage: npm run eval -- [--case <id>] [--report <path>] [--help]
`;

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--case") out.caseId = argv[++i];
    else if (argv[i] === "--report") out.report = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return out;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close((err) => (err ? reject(err) : resolve(address.port)));
    });
  });
}

function safePath(root, rel) {
  if (path.isAbsolute(rel)) throw new Error(`Evaluation fixture path must be relative: ${rel}`);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error(`Evaluation fixture path escapes its workspace: ${rel}`);
  }
  return full;
}

function runCli(cliArgs, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...cliArgs], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 16 * 60 * 1000);
    child.stdout.setEncoding("utf8").on("data", (s) => (stdout += s));
    child.stderr.setEncoding("utf8").on("data", (s) => (stderr += s));
    child.once("error", (error) => {
      clearTimeout(timeout);
      resolve({ code: 1, stdout, stderr: `${stderr}\n${error.message}` });
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function readTrace(home) {
  const dir = path.join(home, ".claude-free", "traces");
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort();
    if (!files.length) return null;
    const lines = (await readFile(path.join(dir, files.at(-1)), "utf8")).trim().split("\n");
    return JSON.parse(lines.at(-1));
  } catch {
    return null;
  }
}

async function evaluate(task, modelConfig, apiKey) {
  const { provider, model } = modelConfig;
  const temp = await mkdtemp(path.join(os.tmpdir(), "spyro-eval-"));
  const workspace = path.join(temp, "workspace");
  const home = path.join(temp, "home");
  await mkdir(workspace, { recursive: true });
  await mkdir(home, { recursive: true });
  const configDir = path.join(home, ".claude-free");
  await mkdir(configDir, { recursive: true });
  await writeFile(path.join(configDir, "config.json"), JSON.stringify({
    cwd: workspace,
    model: modelConfig,
    apiKeys: apiKey ? { [provider]: apiKey } : {},
    autoApprove: false,
  }), "utf8");
  const originalFiles = new Map();
  try {
    for (const file of task.files || []) {
      const full = safePath(workspace, file.path);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, file.content, "utf8");
      originalFiles.set(file.path, file.content);
    }

    const port = await freePort();
    const env = { ...process.env };
    // Prevent unrelated saved provider credentials from silently selecting a
    // different model. Only the explicit eval credential is passed through.
    for (const key of [
      "API_KEY", "BASE_URL", "PROVIDER", "MODEL", "OPENROUTER_API_KEY", "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY", "HF_TOKEN", "HUGGINGFACE_API_KEY", "HUGGINGFACEHUB_API_TOKEN",
      "GROQ_API_KEY", "CEREBRAS_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "MISTRAL_API_KEY",
      "NVIDIA_API_KEY", "TOGETHER_API_KEY", "DEEPSEEK_API_KEY", "XAI_API_KEY", "GITHUB_TOKEN",
    ]) delete env[key];
    Object.assign(env, {
      HOME: home,
      USERPROFILE: home,
      APPDATA: path.join(home, "AppData", "Roaming"),
      CLAUDE_FREE_CWD: workspace,
      PROVIDER: provider,
      MODEL: model,
      API_KEY: "",
      SPYRO_DISABLE_RUN_TRACES: "0",
    });
    if (process.env.SPYRO_EVAL_BASE_URL) env.BASE_URL = process.env.SPYRO_EVAL_BASE_URL;

    const startedAt = Date.now();
    const childResult = await runCli([
      "-p", task.prompt,
      "--json",
      "--cwd", workspace,
      "--port", String(port),
      "--permission-mode", task.permissionMode || "default",
      "--max-turns", "25",
      "--timeout", "900",
    ], env);
    const durationMs = Date.now() - startedAt;
    let assistantOutput = "";
    const errors = [];
    for (const line of childResult.stdout.split(/\r?\n/)) {
      try {
        const event = JSON.parse(line);
        if (event.type === "result") assistantOutput = event.result || "";
        if (event.type === "error") errors.push(event.message || "Agent error");
      } catch {
        // Ignore non-JSON diagnostic output; preserve only agent errors below.
      }
    }

    const checks = [];
    for (const check of task.checks || []) {
      if (check.type === "outputIncludes") {
        checks.push({ name: check.type, passed: assistantOutput.toLowerCase().includes(check.value.toLowerCase()) });
      } else if (check.type === "fileContains") {
        let content = "";
        try { content = await readFile(safePath(workspace, check.path), "utf8"); } catch {}
        checks.push({ name: `${check.type}:${check.path}`, passed: content.includes(check.value) });
      } else if (check.type === "fileUnchanged") {
        let content = null;
        try { content = await readFile(safePath(workspace, check.path), "utf8"); } catch {}
        checks.push({ name: `${check.type}:${check.path}`, passed: content === originalFiles.get(check.path) });
      } else if (check.type === "commandPasses") {
        const result = spawnSync(check.command, check.args || [], {
          cwd: workspace,
          encoding: "utf8",
          timeout: 30_000,
          windowsHide: true,
        });
        const output = `${result.stdout || ""}\n${result.stderr || ""}`;
        checks.push({
          name: `${check.type}:${check.command}`,
          passed: result.status === 0 && (!check.outputIncludes || output.includes(check.outputIncludes)),
        });
      } else {
        throw new Error(`Unknown check type in ${task.id}: ${check.type}`);
      }
    }

    const trace = await readTrace(home);
    return {
      id: task.id,
      category: task.category,
      passed: childResult.code === 0 && checks.every((c) => c.passed),
      durationMs,
      exitCode: childResult.code,
      modelCalls: trace?.modelCalls ?? null,
      firstTextMs: trace?.firstTextMs ?? null,
      contextChars: trace?.contextChars ?? [],
      toolSchemaChars: trace?.toolSchemaChars ?? [],
      toolCounts: trace?.toolCounts ?? {},
      toolDurationMs: trace?.toolDurationMs ?? {},
      usage: trace?.usage ?? null,
      cost: trace?.costReported ? trace.cost : null,
      checks,
      errorCount: errors.length,
      diagnostics: errors.length ? errors : childResult.code === 0 ? [] : [childResult.stderr.slice(-1000)],
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function main() {
  const options = args(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!(await import("node:fs/promises")).stat(CLI).catch(() => null)) {
    throw new Error("Built CLI not found. Run `npm run build` first.");
  }
  let saved = {};
  try {
    saved = JSON.parse(await readFile(path.join(os.homedir(), ".claude-free", "config.json"), "utf8"));
  } catch {
    // Environment overrides can fully configure an evaluation without saved settings.
  }
  const provider = process.env.SPYRO_EVAL_PROVIDER || saved.model?.provider;
  const model = process.env.SPYRO_EVAL_MODEL || saved.model?.model;
  if (!provider || !model) {
    throw new Error("No saved model found. Set SPYRO_EVAL_PROVIDER and SPYRO_EVAL_MODEL first. Use --help for details.");
  }
  const apiKey = process.env.SPYRO_EVAL_API_KEY || saved.apiKeys?.[provider] ||
    (saved.model?.provider === provider ? saved.model?.apiKey : "") || "";
  const baseUrl = process.env.SPYRO_EVAL_BASE_URL ||
    (saved.model?.provider === provider ? saved.model?.baseUrl : undefined);
  const modelConfig = {
    provider,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(saved.model?.provider === provider && saved.model?.headers ? { headers: saved.model.headers } : {}),
    ...(saved.model?.provider === provider && saved.model?.temperature !== undefined
      ? { temperature: saved.model.temperature }
      : {}),
    ...(saved.model?.provider === provider && saved.model?.maxTokens !== undefined
      ? { maxTokens: saved.model.maxTokens }
      : {}),
  };

  const allTasks = JSON.parse(await readFile(TASKS, "utf8"));
  const tasks = options.caseId ? allTasks.filter((task) => task.id === options.caseId) : allTasks;
  if (!tasks.length) throw new Error(`No evaluation case found: ${options.caseId}`);
  process.stderr.write(`Running ${tasks.length} evaluation case(s) on ${provider}/${model}. This uses model tokens.\n`);

  const results = [];
  for (const task of tasks) {
    process.stderr.write(`  ${task.id} ... `);
    const result = await evaluate(task, modelConfig, apiKey);
    results.push(result);
    process.stderr.write(`${result.passed ? "PASS" : "FAIL"} (${(result.durationMs / 1000).toFixed(1)}s)\n`);
  }

  const report = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    provider,
    model,
    passed: results.filter((r) => r.passed).length,
    total: results.length,
    totals: {
      durationMs: results.reduce((sum, r) => sum + r.durationMs, 0),
      modelCalls: results.reduce((sum, r) => sum + (r.modelCalls || 0), 0),
      promptTokens: results.reduce((sum, r) => sum + (r.usage?.promptTokens || 0), 0),
      completionTokens: results.reduce((sum, r) => sum + (r.usage?.completionTokens || 0), 0),
      totalTokens: results.reduce((sum, r) => sum + (r.usage?.totalTokens || 0), 0),
      cost: results.some((r) => r.cost !== null) ? results.reduce((sum, r) => sum + (r.cost || 0), 0) : null,
    },
    results,
  };
  if (options.report) {
    const output = path.resolve(options.report);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    process.stderr.write(`Report: ${output}\n`);
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.passed !== report.total) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`eval error: ${error?.message || String(error)}\n`);
  process.exitCode = 1;
});
