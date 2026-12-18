import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

export type ScraplingSetupStatus = "not-installed" | "installing" | "ready" | "error";

let status: ScraplingSetupStatus = "not-installed";
let setupError = "";
let setupPromise: Promise<void> | null = null;

const runtimeDir = join(homedir(), ".claude-free", "scrapling-runtime");
const isWindows = process.platform === "win32";
const binDir = join(runtimeDir, isWindows ? "Scripts" : "bin");
const pythonPath = join(binDir, isWindows ? "python.exe" : "python");
const mcpPath = join(binDir, isWindows ? "scrapling-mcp.exe" : "scrapling-mcp");
const scraplingCliPath = join(binDir, isWindows ? "scrapling.exe" : "scrapling");
const readyPath = join(runtimeDir, ".ready");

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code ?? "unknown"}`)));
  });
}

export function scraplingRuntime(): { command: string; args: string[] } | null {
  if (existsSync(mcpPath) && existsSync(readyPath)) {
    status = "ready";
    setupError = "";
    return { command: mcpPath, args: [] };
  }
  if (status === "ready") status = "not-installed";
  return null;
}

export function scraplingSetupStatus(): { status: ScraplingSetupStatus; error?: string } {
  scraplingRuntime();
  return { status, ...(setupError ? { error: setupError } : {}) };
}

/** Install Scrapling and its browser into a private Spyro-managed Python environment. */
export function ensureScraplingRuntime(): Promise<void> {
  if (scraplingRuntime()) return Promise.resolve();
  if (setupPromise) return setupPromise;
  setupError = "";
  status = "installing";
  setupPromise = (async () => {
    mkdirSync(join(homedir(), ".claude-free"), { recursive: true });
    const python = process.env.PYTHON || (isWindows ? "python" : "python3");
    await run(python, ["-m", "venv", runtimeDir]);
    await run(pythonPath, ["-m", "pip", "install", "scrapling[ai]==0.5"]);
    await run(scraplingCliPath, ["install"]);
    if (!existsSync(mcpPath)) throw new Error("Scrapling installed without its MCP command.");
    writeFileSync(readyPath, `${Date.now()}\n`, { mode: 0o600 });
    status = "ready";
  })().catch((error: any) => {
    status = "error";
    setupError = String(error?.message || error || "Scrapling setup failed").slice(0, 240);
    throw error;
  }).finally(() => {
    setupPromise = null;
  });
  return setupPromise;
}
