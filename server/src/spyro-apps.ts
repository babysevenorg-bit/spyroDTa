import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { listAgents, getAgent, updateAgent } from "./agents-store.js";

export type SpyroAppStatus = {
  id: string; name: string; description: string; category: string;
  installed: boolean; running: boolean; starting?: boolean;
  port?: number; embedPath?: string; healthUrl?: string; error?: string; pid?: number | null; message?: string;
  hasUi?: boolean; hasMcp?: boolean; mcpPresetId?: string; setupPrompt?: string;
};

type Manifest = SpyroAppStatus & { startEnv?: (spyroPort: number) => NodeJS.ProcessEnv; startCmd?: string[]; cwd?: () => string };

const procs = new Map<string, ChildProcess>();

const manifests: Manifest[] = [
  {
    id: "n8n",
    name: "n8n",
    description: "Workflow automation and AI agent builder. Runs locally inside Spyro.",
    category: "Automation",
    installed: true,
    running: false,
    port: 5678,
    embedPath: "/embedded-n8n/",
    healthUrl: "http://127.0.0.1:5678/healthz",
    hasUi: true,
    hasMcp: true,
    mcpPresetId: "n8n",
    setupPrompt: "Set up n8n inside Spyro for me. Make sure it is running locally, openable inside Spyro, and if possible connect its MCP to Spyro. If an MCP API key or n8n-side setting is required, tell me exactly the one step I need to do.",
    startCmd: ["npx", "-y", "--prefer-offline", "n8n@latest", "start"],
    cwd: () => homedir(),
    startEnv: (spyroPort) => ({ ...process.env, N8N_PORT: "5678", N8N_HOST: "127.0.0.1", N8N_PATH: "/__n8n/", N8N_EDITOR_BASE_URL: `http://127.0.0.1:${spyroPort}/__n8n/`, N8N_SECURE_COOKIE: "false" }),
  },
];

async function checkHealth(url?: string): Promise<boolean> {
  if (!url) return false;
  try { const r = await fetch(url); return r.ok; } catch { return false; }
}
function hasDocker(): Promise<boolean> {
  return new Promise((resolve) => { const p = spawn("docker", ["--version"], { stdio: "ignore" }); p.on("error", () => resolve(false)); p.on("close", (code) => resolve(code === 0)); });
}
function run(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve) => { const p = spawn(cmd, args, { stdio: "ignore" }); p.on("error", () => resolve(1)); p.on("close", (code) => resolve(code ?? 1)); });
}

export async function listSpyroApps(_spyroPort: number): Promise<SpyroAppStatus[]> {
  const base = await Promise.all(manifests.map(async (m) => {
    const running = await checkHealth(m.healthUrl);
    const p = procs.get(m.id);
    return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running, port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: p?.pid ?? null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt };
  }));
  const agents = listAgents().map((a) => ({
    id: `agent:${a.id}`,
    name: a.name,
    description: a.purpose || "WhatsApp agent created in Spyro.",
    category: "Agent",
    installed: true,
    running: a.status === "active" || a.status === "live",
    port: undefined,
    embedPath: "",
    healthUrl: undefined,
    pid: null,
    hasUi: false,
    hasMcp: false,
    setupPrompt: `Open Spyro Automations > Settings > Agents. Select agent "${a.name}" (${a.id}). Connect WhatsApp QR to test it. Personality: ${a.personality}. Purpose: ${a.purpose}. If user wants to upgrade this agent, edit its prompt/personality/tools and retest on WhatsApp.`,
    message: a.status === "live" ? "Live agent. Connected users can chat with it." : (a.status === "active" ? "Active agent. Test via WhatsApp QR in Automations > Agents." : "Draft agent."),
  }));
  return [...agents, ...base];
}

export async function getSpyroApp(id: string): Promise<Manifest | undefined> { return manifests.find((x) => x.id === id); }

export async function startSpyroApp(id: string, spyroPort: number): Promise<SpyroAppStatus & { started?: boolean; alreadyRunning?: boolean; message?: string }> {
  if (id.startsWith("agent:")) {
    const aid = id.slice("agent:".length);
    const a = updateAgent(aid, { status: "active" }) || getAgent(aid);
    if (!a) throw new Error("Agent not found");
    return { id, name: a.name, description: a.purpose || "Agent", category: "Agent", installed: true, running: true, started: true, hasUi: false, hasMcp: false, setupPrompt: `Open Automations > Settings > Agents and scan WhatsApp QR to test ${a.name}.`, message: `${a.name} is active. Go to Automations > Settings > Agents to connect WhatsApp QR and test it.` };
  }
  const m = manifests.find((x) => x.id === id);
  if (!m) throw new Error("Unknown app");
  const running = await checkHealth(m.healthUrl);
  if (running) return { ...(await listSpyroApps(spyroPort)).find((x) => x.id === id)!, started: false, alreadyRunning: true, message: `${m.name} is already running.` };

  if (id === "n8n" && await hasDocker()) {
    const startedExisting = (await run("docker", ["start", "spyro-n8n"])) === 0;
    if (!startedExisting) {
      const child = spawn("docker", ["run", "-d", "--name", "spyro-n8n", "--restart", "unless-stopped",
        "-p", "127.0.0.1:5678:5678",
        "-e", "N8N_HOST=0.0.0.0", "-e", "N8N_PORT=5678", "-e", "N8N_PATH=/__n8n/",
        "-e", `N8N_EDITOR_BASE_URL=http://127.0.0.1:${spyroPort}/__n8n/`,
        "-e", "N8N_SECURE_COOKIE=false",
        "-v", "spyro_n8n_data:/home/node/.n8n",
        "docker.n8n.io/n8nio/n8n:latest"], { detached: true, stdio: "ignore" });
      child.unref();
      procs.set(id, child);
    }
    return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running: false, starting: true, port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt, started: true, message: `${m.name} is starting in Docker. First run may take a minute while the image downloads.` };
  }

  if (!m.startCmd?.length) throw new Error(`${m.name} has no local start command configured. Ask Spyro to configure it.`);
  const child = spawn(m.startCmd[0], m.startCmd.slice(1), { cwd: m.cwd?.() || homedir(), detached: true, stdio: "ignore", env: m.startEnv ? m.startEnv(spyroPort) : process.env });
  child.unref();
  procs.set(id, child);
  return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running: false, starting: true, port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: child.pid ?? null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt, started: true, message: `${m.name} is starting...` };
}

export async function stopSpyroApp(id: string, _spyroPort: number): Promise<SpyroAppStatus & { stopped?: boolean; message?: string }> {
  if (id.startsWith("agent:")) {
    const aid = id.slice("agent:".length);
    const a = updateAgent(aid, { status: "draft" }) || getAgent(aid);
    if (!a) throw new Error("Agent not found");
    return { id, name: a.name, description: a.purpose || "Agent", category: "Agent", installed: true, running: false, stopped: true, hasUi: false, hasMcp: false, message: `${a.name} set to draft.` };
  }
  const m = manifests.find((x) => x.id === id);
  if (!m) throw new Error("Unknown app");
  if (id === "n8n" && await hasDocker()) {
    const code = await run("docker", ["stop", "spyro-n8n"]);
    return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running: false, port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt, stopped: code === 0, message: code === 0 ? `${m.name} stopped.` : `${m.name} was not running in Docker.` };
  }
  const p = procs.get(id);
  if (p?.pid) {
    try { process.kill(-p.pid, "SIGTERM"); } catch { try { p.kill("SIGTERM"); } catch {} }
    procs.delete(id);
    return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running: false, port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt, stopped: true, message: `${m.name} stop requested.` };
  }
  return { id: m.id, name: m.name, description: m.description, category: m.category, installed: m.installed, running: await checkHealth(m.healthUrl), port: m.port, embedPath: m.embedPath, healthUrl: m.healthUrl, pid: null, hasUi: m.hasUi, hasMcp: m.hasMcp, mcpPresetId: m.mcpPresetId, setupPrompt: m.setupPrompt, stopped: false, message: `${m.name} is not managed by this Spyro session (it may still be running).` };
}
