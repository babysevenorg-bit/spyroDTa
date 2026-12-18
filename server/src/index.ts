import { installFetch } from "./infra/http.js";

// Replace the global fetch with an IPv4-forcing implementation. On hosts where
// IPv6 is broken, Node's built-in fetch times out while node:https over IPv4
// works. This must run before any provider/model/MCP code makes a request.
installFetch();

import http, { createServer, request as httpRequest } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { redactSecrets, scanForSecrets } from "./secret-scan.js";
import { readFile, stat, cp } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createReadStream, existsSync, statSync, lstatSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, renameSync, copyFileSync, realpathSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Stability guards.
 *
 * One unhandled rejection or stray exception in a long-running local server is
 * a total outage for the user — they lose the UI and have to restart. Neither
 * should ever take the process down; log and keep serving.
 */
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason instanceof Error ? reason.stack || reason.message : reason);
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err?.stack || err?.message || err);
  // Continuing is only safe for errors that did not corrupt state; a failed
  // synchronous write or a blown heap still needs a clean exit so the desktop
  // app can show a restart rather than a half-dead window.
  const fatal = err instanceof Error && /ENOSPC|EMFILE|ENFILE|heap out of memory/i.test(String(err.message));
  if (fatal) {
    console.error("[fatal] cannot continue safely; exiting so Spyro Studio can restart cleanly.");
    process.exit(1);
  }
});

import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { CollabHub, VIEWER_MESSAGES, isLoopback, roomFromRequest, type CollabMember, type CollabRole } from "./collab.js";
import { CATALOG } from "./plugins/catalog.js";
import { loadConfig, saveModelConfig, writeConfigFile, readConfigFile, DEFAULT_PORT, DEFAULT_PRESETS, DEFAULT_BASE_URLS, DEFAULT_WORKSPACE, FREE_PROVIDER_INFO, APP_ROOT, getAppVersion, SPYRO_BRAND, SPYRO_TRADEMARK, DEFAULT_OWNER, type ModelConfig } from "./config.js";
import { createProvider } from "./providers/index.js";
import { ToolRegistry, type SessionExportData } from "./tools/index.js";
import { Agent } from "./agent/loop.js";
import { loadPlugins } from "./plugins/loader.js";
import { CommandLoader } from "./infra/commands.js";
import { AgentLoader } from "./infra/agents.js";
import { PluginManager } from "./infra/plugins.js";
import { loadGlobalSettings, loadProjectSettings } from "./infra/settings.js";
import { CheckpointStore } from "./infra/checkpoints.js";
import { OutputStyleLoader } from "./infra/output-styles.js";
import { runStatusLine } from "./infra/statusline.js";
import { FileSnapshotStore } from "./infra/snapshot.js";
import { checkProviders } from "./infra/provider-health.js";
import { checkForUpdate } from "./infra/updates.js";
import { detectSupport, resetSandboxSupportCache } from "./infra/sandbox.js";
import { shellName as resolvedShell } from "./infra/shell.js";
import {
  pkce,
  randomState,
  discoverAuth,
  registerClient,
  buildAuthorizeUrl,
  exchangeCode,
  parseCallback,
  getToken,
  githubCliToken,
  setToken,
  clearToken,
  type PendingAuth,
} from "./infra/mcp-oauth.js";
import { subsetRegistry } from "./tools/index.js";
import { ensureSettings } from "./tools/agents.js";
import type { UserQuestionAnswer } from "./tools/types.js";
import { listModels } from "./models.js";
import { resolvePermissionMode, type PermissionMode } from "./config.js";
import { scanLocalServers } from "./local.js";
import { listDir, readTree, readFileForViewer, homeDir, writeTextFile, moveEntry, deleteEntry, createEntry } from "./fsapi.js";
import { findDatabases, listTables, tableSchema, runQuery, updateCell, describeDatabase, dbKind, readSqlDump } from "./dbapi.js";
import { runDiagnostics } from "./diagnostics.js";
import { Accounts } from "./accounts.js";
import { WorkspaceWatcher } from "./watcher.js";
import { explicitPortsFromCommand, urlsFromOutput, listeningPorts, labelFor, portFromCommand, spyroReservedPorts, type PortInfo } from "./ports.js";
import { processTerminationRisk } from "./infra/command-guard.js";
import { ShellManager } from "./infra/shells.js";
import { PtyManager } from "./infra/pty.js";
import { TaskStore } from "./infra/tasks.js";
import { SkillLoader } from "./infra/skills.js";
import { McpManager, loadMcpConfig } from "./infra/mcp.js";
import { createSandboxKey, grantSandboxGrowth, listSandboxKeys, reserveSandboxProjectReview, reserveSandboxRequest, revokeSandboxKey, SANDBOX_MAX_INPUT_CHARS } from "./infra/sandbox-keys.js";
import { SPYRO_SANDBOX_WEB_SDK } from "./infra/sandbox-sdk.js";
import { ensureScraplingRuntime, scraplingRuntime, scraplingSetupStatus } from "./infra/scrapling.js";
import { handleBuilderRequest } from "./builder-service.js";
import { CronScheduler } from "./infra/cron.js";
import { MemoryLoader } from "./infra/memory.js";
import { SessionStore, type SessionWorkspace } from "./infra/sessions.js";
import { appendRunTrace } from "./infra/run-traces.js";
import { MaxConversationStore } from "./max/conversation-store.js";
import { MaxConversationRuntime } from "./max/conversation-runtime.js";
import { MaxBashEventStore } from "./max/bash-event-store.js";
import { handleMaxBashHttp } from "./max/bash-adapter.js";
import { attachMaxConversationSocket, handleMaxConversationHttp } from "./max/http-adapter.js";
import { handleMaxLlmCatalogHttp } from "./max/llm-catalog-adapter.js";
import { handleMaxWorkspaceHttp } from "./max/workspace-adapter.js";
import { handleMaxToolsHttp } from "./max/tools-adapter.js";
import { handleMaxServerInfoHttp } from "./max/server-info-adapter.js";
import { handleMaxAutomationHttp } from "./max/automation-adapter.js";
import { handleMaxProfilesHttp } from "./max/profiles-adapter.js";
import { handleSpyroBoxHttp } from "./spyro-box.js";
import { listSpyroApps, startSpyroApp, stopSpyroApp } from "./spyro-apps.js";
import { handleAutomationsHttp, startTelegramPolling, setBuilderRunner } from "./automations-api.js";
import { getTelegramConfig, saveTelegramConfig } from "./channels/telegram.js";
import { extractPdfText } from "./infra/pdf.js";
import { extractDocxText } from "./infra/docx.js";
import { officeKind, officePreviewBuffer, officeRelativePath, readOfficeDocument, saveOfficeDocument } from "./office-edit.js";
import { serveImageProxy } from "./image-proxy.js";
import { autoImageQuery, suggestFollowUps } from "./auto-images.js";
import { findWebImages, type WebImageResult } from "./tools/websearch-images.js";
import { artifactsMentionedByShell } from "./infra/artifacts.js";
import { PermissionEngine, type PermissionRules, emptyRules } from "./infra/permissions.js";
import { HookRunner } from "./infra/hooks.js";
import { handleSpyroOpenAIRequest } from "./infra/spyro-openai.js";
import type { Provider, ContentPart } from "./types.js";
import type { AgentEvents } from "./agent/loop.js";

/** Absolute path to the OpenHands Agent Canvas build directory. Served from /max/ on port 8791. */
// Check multiple possible locations: dev (OpenHands-main/build) and desktop (max-build)
export const MAX_BUILD_DIR = (() => {
  const candidates = [
    resolve(APP_ROOT, "OpenHands-main", "build", "client"),
    resolve(APP_ROOT, "OpenHands-main", "build"),
    resolve(APP_ROOT, "max-build"),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, "index.html"))) return c;
  }
  return resolve(APP_ROOT, "OpenHands-main", "build");
})();
/** React Router builds may leave index.html in build/client and hashed assets in sibling build/assets. */
const MAX_BUILD_ASSET_DIR = MAX_BUILD_DIR.endsWith(`${sep}client`)
  ? dirname(MAX_BUILD_DIR)
  : MAX_BUILD_DIR;

// Keep the Studio-hosted Max proxy aligned with scripts/dev.mjs, which allows
// these services to move when their preferred local ports are occupied.
const MAX_BACKEND_PORT = Number(process.env.SPYRO_MAX_BACKEND_PORT) || 18000;
const MAX_AUTOMATION_PORT = Number(process.env.SPYRO_MAX_AUTOMATION_PORT) || 18001;

/** Paths to check for the persisted session API key. */
const MAX_SESSION_API_KEY_PATHS = [
  join(homedir(), ".claude-free", "max-session-api-key.txt"), // Desktop app (max-stack.js)
  join(homedir(), ".openhands", "agent-canvas", "api-key.txt"), // Dev mode (dev-static.mjs)
];

/**
 * Reads the persisted session API key from the first available location.
 * Desktop app uses ~/.claude-free/max-session-api-key.txt
 * Dev mode uses ~/.openhands/agent-canvas/api-key.txt
 * Returns null if neither file exists or can't be read.
 */
async function quickBuiltInReply(text: string): Promise<string | null> {
  const t = (text || "").trim();
  const lower = t.toLowerCase();

  if (/^(test agent flow|demo agent flow|test spyro agent)$/i.test(lower)) {
    const { createAgent } = await import("./agents-store.js");
    const a = createAgent({ name: "Maya Demo", purpose: "Demo sales assistant that replies to leads and sends reports.", personality: "Warm, confident, helpful. Asks smart questions and gives clear next steps.", prompt: "You are Maya, a sales assistant. Qualify leads, be friendly, and when asked send a PDF report.", channel: "whatsapp", status: "active" });
    return `Test flow ready ✅\n\n1. Agent created: ${a.name} (${a.purpose})\n2. Open Automations → Settings → Agent Studio\n3. Click “Connect & show QR” (WhatsApp test)\n4. Scan QR and send: “Hi, what can you do?”\n5. Then send: “send me a PDF report”\n\nThis verifies: create agent → QR test → WhatsApp reply → file delivery.`; 
  }

  if (/^(show|open)\s+(whatsapp\s+)?qr(\s+code)?$/i.test(lower) || lower === "connect whatsapp for agent test") {
    try {
      const { startWhatsApp } = await import("./channels/whatsapp.js");
      const st = await startWhatsApp();
      return `WhatsApp ${st.status === 'connected' ? 'is connected' : 'QR is ready/starting'} ✅\n\nOpen Automations → Settings → Agent Studio (or Channels) to scan the QR.\nStatus: ${st.status}${(st as any).phone ? ` (${(st as any).phone})` : ''}`;
    } catch (e:any) {
      return `Could not start WhatsApp QR: ${e?.message || e}`;
    }
  }

  const agentMatch = t.match(/^(create|build|make)\s+(an?\s+)?agent\s*(for|that|who|to|called|named)?\s*(.*)$/i);
  if (agentMatch) {
    const rest = (agentMatch[4] || "").trim();
    if (!rest) return "Sure — I can create an agent for you.\n\nTell me in one message:\n• Name (optional)\n• What it should do\n• Personality/tone (friendly, professional, sales, coach, etc.)\n\nExample: \"Create an agent called Maya for real estate leads. Friendly, fast, asks budget/location, and sends reports as PDF.\"";
    const { createAgent } = await import("./agents-store.js");
    // naive extraction
    const nameMatch = t.match(/\b(?:called|named)\s+([A-Za-z0-9 _-]{2,30})\b/i);
    const name = (nameMatch?.[1] || rest.split(/[.!\n]/)[0]).slice(0, 40).trim() || "New Agent";
    const personalityMatch = t.match(/\b(personality|tone|style)\s*[:\-]\s*([^\n.]+)/i);
    const personality = (personalityMatch?.[2] || "Human, warm, clear, helpful. Adapts to the user.").trim();
    const a = createAgent({ name, purpose: rest, personality, prompt: rest, channel: "whatsapp", status: "active" });
    return `Agent created ✅\n\nName: ${a.name}\nPurpose: ${a.purpose}\nPersonality: ${a.personality}\nChannel: WhatsApp (test)\n\nTest it now:\n1. Open Spyro → Automations → Settings (Agents section)\n2. Click “Connect WhatsApp & show QR” and scan it\n3. Send a WhatsApp message (text/voice/image) — this agent will reply\n\nTip: ask “send me a PDF report” to test file delivery.`;
  }
  // Telegram setup
  const wantsTelegram = /\b(telegram|tg)\b/.test(lower);
  const wantsConnect = /\b(connect|setup|set up|link|how do i|how to|help me)\b/.test(lower);
  if (wantsTelegram && wantsConnect) {
    return `I can help you connect Telegram 👍\n\n1. Open Telegram and message @BotFather\n2. Send /newbot and follow the steps (name + username)\n3. BotFather will give you a bot token\n4. Copy that token and send it here (paste it in this chat)\n\nWhen you send the token, I’ll connect it and tell you what to try next.`;
  }
  const token = t.match(/\b(\d{8,}:[A-Za-z0-9_-]{20,})\b/)?.[1];
  if (token) {
    try {
      saveTelegramConfig({ enabled: true, botToken: token });
      startTelegramPolling();
      const code = String(Math.floor(100000 + Math.random() * 900000));
      saveTelegramConfig({ pairCode: code, pairExpiresAt: Date.now() + 10 * 60 * 1000, enabled: true });
      return `Success ✅ Telegram bot token connected.\n\nNow do this:\n1. Open your bot in Telegram\n2. Send this pairing code: ${code} (expires in 10 minutes)\n\nAfter you send the code, try this prompt in Telegram:\n“build a finance tracker and send me a preview link”`;
    } catch (e:any) {
      return `I got the token, but connecting failed: ${e?.message || e}. Please try again.`;
    }
  }
  if (wantsTelegram && /\b(disconnect|remove|unlink)\b/.test(lower)) {
    saveTelegramConfig({ allowedChatId: "", ownerName: "", pairCode: "", pairExpiresAt: 0, enabled: false, botToken: "" } as any);
    return `Telegram disconnected. If you want to reconnect, just tell me “help me connect to telegram”.`;
  }
  return null;
}

function readMaxSessionApiKey(): string | null {
  for (const p of MAX_SESSION_API_KEY_PATHS) {
    try {
      const key = readFileSync(p, "utf8").trim();
      if (key) return key;
    } catch {
      // Try next path
    }
  }
  return null;
}

/** Keys that Max frontends may carry: the dev Canvas key and desktop Max key. */
function readMaxSessionApiKeys(): string[] {
  return [...new Set(MAX_SESSION_API_KEY_PATHS.flatMap((path) => {
    try {
      const key = readFileSync(path, "utf8").trim();
      return key ? [key] : [];
    } catch {
      return [];
    }
  }))];
}

/**
 * Injects `window.__AGENT_CANVAS_SESSION_API_KEY__` into the Spyro Max index.html
 * so the frontend can authenticate with the automation backend on port 18001.
 * Mirrors the injection performed by scripts/static-server.mjs (makeConfigInjectionScript).
 */
function injectSessionApiKeyIntoHtml(html: string): string {
  const key = readMaxSessionApiKey();
  if (!key) return html;
  const script = `<script>(function(){window.__AGENT_CANVAS_SESSION_API_KEY__="${key}";try{var _k='openhands-agent-server-config',_c=JSON.parse(localStorage.getItem(_k)||'{}');if(_c.sessionApiKey!=="${key}"){_c.sessionApiKey="${key}";localStorage.setItem(_k,JSON.stringify(_c));}}catch(e){}})();</script>`;
  return html.includes("</head>")
    ? html.replace("</head>", `${script}\n</head>`)
    : html.includes("</body>")
      ? html.replace("</body>", `${script}\n</body>`)
      : script + html;
}

type ClientMsg =
  | { type: "user_message"; text: string; images?: { media_type: string; data: string }[]; documents?: { name: string; data: string; kind: "pdf" | "docx" | "text" | "video" }[]; clientId?: string; mode?: "assistant" | "build"; workspace?: "ask" | "build" | "ide"; newWorkspaceSession?: boolean }
  | { type: "cancel" }
  | { type: "reset" }
  | { type: "force_compact" }
  | { type: "set_cwd"; path: string }
  | { type: "add_dir"; path: string }
  | { type: "remove_dir"; path: string }
  | { type: "approval_response"; id: string; approved: boolean; sudoPassword?: string }
  | { type: "set_model"; model: ModelConfig }
  | { type: "set_auto_approve"; value: boolean }
  | { type: "set_permissions"; permissions: PermissionRules }
  | { type: "get_state" }
  | { type: "new_session"; workspace?: "ask" | "build" | "ide"; preserveCwd?: boolean }
  | { type: "swap_surface"; surface: "ask" | "build" | "ide" }
  | { type: "list_sessions" }
  | { type: "load_session"; id: string }
  | { type: "delete_session"; id: string }
  | { type: "kill_shell"; id: string }
  | { type: "ask_response"; id: string; answers: any[] }
  | { type: "run_command"; name: string; args?: string }
  | { type: "shell_start"; command: string; cwd: string; terminalId: string; sudoPassword?: string }
  | { type: "shell_read"; id: string; offset: number; terminalId: string }
  | { type: "shell_kill"; id: string; signal?: "SIGINT" | "SIGKILL" | "SIGTERM" }
  | { type: "shell_input"; id: string; input: string }
  | { type: "pty_start"; id: string; cwd?: string; cols?: number; rows?: number }
  | { type: "pty_input"; id: string; input: string }
  | { type: "pty_resize"; id: string; cols: number; rows: number }
  | { type: "pty_kill"; id: string }
  | { type: "pty_list" }
  | { type: "get_commands" }
  | { type: "plugin_list" }
  | { type: "plugin_add_marketplace"; repo: string }
  | { type: "plugin_remove_marketplace"; name: string }
  | { type: "plugin_install"; name: string; marketplace?: string }
  | { type: "plugin_uninstall"; name: string }
  | { type: "plugin_toggle"; name: string; enabled: boolean }
  | { type: "plugin_update"; name?: string }
  | { type: "set_plan_mode"; enabled: boolean }
  | { type: "set_permission_mode"; mode: PermissionMode }
  | { type: "set_reasoning_effort"; effort: "auto" | "low" | "medium" | "high" }
  | { type: "edit_message"; messageId: string; text: string }
  | { type: "mcp_oauth_start"; server: string; url: string; redirectUri?: string }
  | { type: "mcp_oauth_callback"; server: string; code: string }
  | { type: "mcp_oauth_status" }
  | { type: "mcp_oauth_disconnect"; server: string }
  | { type: "checkpoint_list" }
  | { type: "checkpoint_rewind"; id: string }
  | { type: "set_output_style"; name: string }
  | { type: "get_context" }
  | { type: "get_statusline" }
  | { type: "set_statusline"; command: string }
  | { type: "hooks_list" }
  | { type: "mcp_list" }
  | { type: "mcp_reload" }
  | { type: "collab_hello"; name?: string }
  | { type: "collab_join"; code: string }
  | { type: "collab_leave" }
  | { type: "collab_focus"; file: string | null; line?: number | null }
  | { type: "collab_create_room" }
  | { type: "collab_close_room" }
  | { type: "collab_set_role"; id: string; role: CollabRole }
  | { type: "collab_set_readonly"; value: boolean };

interface PendingApproval {
  resolve: (v: { approved: boolean; sudoPassword?: string }) => void;
  request: any;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingAsk {
  resolve: (v: UserQuestionAnswer[]) => void;
  questions: unknown[];
  timer: ReturnType<typeof setTimeout>;
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".obj": "text/plain",
  ".stl": "model/stl",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".rtf": "application/rtf",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".wasm": "application/wasm",
};

/** Read a JSON request body, with a sane cap. */
async function readBody(req: any, cap = 8 << 20): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > cap) throw new Error("Body too large");
    parts.push(chunk as Buffer);
  }
  if (parts.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new Error("Body must be JSON");
  }
}

function runPublishCommand(cwd: string, command: string, args: string[], timeout = 20_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, timeout, maxBuffer: 24 << 20, windowsHide: true }, (error: any, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: redactSecrets(String(stdout || "")), stderr: redactSecrets(String(stderr || "")) });
    });
  });
}

function safeRemoteUrl(value: string): string {
  const raw = value.trim();
  const scp = /^git@github\.com:([^\s]+)$/i.exec(raw);
  if (scp) return `https://github.com/${scp[1].replace(/\.git$/i, "")}`;
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\.git\/$/i, "").replace(/\/$/, "");
  } catch {
    return raw.replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/i, "$1[credentials]@");
  }
}

/** Text search across the workspace, skipping the usual noise. */
const SEARCH_SKIP = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".cache", "coverage",
  "vendor", "__pycache__", ".venv", "venv", ".smoke-home", ".smoke-workspace",
]);
const SEARCH_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rs", ".go", ".java",
  ".json", ".md", ".css", ".scss", ".html", ".yml", ".yaml", ".toml", ".sh", ".txt",
]);

async function searchWorkspace(query: string, root: string) {
  const q = query.trim();
  if (!q) return { query: q, results: [] };
  const needle = q.toLowerCase();
  const results: any[] = [];
  const perFile = 40;

  const walk = async (dir: string, depth: number) => {
    if (results.length >= 400 || depth > 8) return;
    let entries: any[];
    try {
      entries = (await listDir(dir)).entries;
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= 400) return;
      if (e.name.startsWith(".") && e.name !== ".env") continue;
      if (e.type === "dir") {
        if (SEARCH_SKIP.has(e.name)) continue;
        await walk(e.path, depth + 1);
        continue;
      }
      const ext = extname(e.name);
      if (!SEARCH_EXT.has(ext)) continue;
      let text = "";
      try {
        const st = await stat(e.path);
        if (st.size > 1_500_000) continue;
        text = (await readFile(e.path, "utf8")) as unknown as string;
      } catch {
        continue;
      }
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const col = lines[i].toLowerCase().indexOf(needle);
        if (col === -1) continue;
        results.push({
          path: e.path,
          rel: e.path.startsWith(root) ? e.path.slice(root.length + 1) : e.path,
          line: i + 1,
          col: col + 1,
          text: lines[i].slice(0, 400),
        });
        if (results.filter((r) => r.path === e.path).length >= perFile) break;
      }
    }
  };

  await walk(root, 0);
  return { query: q, results };
}

/** Git facts for the IDE's source-control panel. */
async function gitState(cwd: string) {
  // git writes "fatal: not a git repository" to stderr and exits non-zero,
  // so success has to be judged on the exit code, not the output text.
  const run = (args: string[]): Promise<{ out: string; ok: boolean }> =>
    new Promise((res) => {
      try {
        execFile(
          "git",
          ["-C", cwd, ...args],
          { timeout: 12_000, maxBuffer: 8 << 20 },
          (err: any, stdout: string) => res({ out: err ? "" : String(stdout || ""), ok: !err }),
        );
      } catch {
        res({ out: "", ok: false });
      }
    });

  const probe = await run(["rev-parse", "--is-inside-work-tree"]);
  const isRepo = probe.ok && probe.out.trim() === "true";
  const branch = isRepo ? (await run(["rev-parse", "--abbrev-ref", "HEAD"])).out.trim() : "";

  let status: any[] = [];
  let staged: any[] = [];
  if (isRepo) {
    const porcelain = (await run(["status", "--porcelain=v1"])).out;
    for (const line of porcelain.split("\n")) {
      if (line.length < 4) continue;
      const x = line[0], y = line[1];
      const entry = { path: line.slice(3).trim(), staged: x !== " " && x !== "?", untracked: x === "?" && y === "?" };
      (entry.staged ? staged : status).push(entry);
    }
  }

  const logRaw = isRepo
    ? (await run(["log", "--oneline", "-20", "--format=%h%x09%an%x09%ar%x09%s"])).out
    : "";
  const commits = logRaw.split("\n").filter(Boolean).map((l) => {
    const [hash, author, when, ...rest] = l.split("\t");
    return { hash, author, when, subject: rest.join("\t") };
  });

  return { isRepo, branch: branch || "", status, staged, commits };
}

/** Markers that make a directory look like a real project. */
const PROJECT_MARKERS = [
  "package.json", "pyproject.toml", "requirements.txt", "Cargo.toml",
  "go.mod", "pom.xml", "build.gradle", "index.html", "main.py", "app.py",
  "composer.json", "Gemfile", "Makefile", "CMakeLists.txt",
];

/**
 * Dependency / build / cache folders are never projects themselves. Skipping
 * them here keeps node_modules packages (react, typescript, …) out of the
 * project list and stops the home screen from walking tens of thousands of
 * files.
 */
const PROJECT_SCAN_SKIP = new Set([
  "node_modules", "dist", "dist-bundle", "dist-desktop", "dist-package", "build",
  "out", "target", "vendor", "coverage", ".next", ".nuxt", ".turbo", ".cache",
  "__pycache__", ".venv", "venv", "env", ".smoke-home", ".smoke-workspace",
  ".desktop-stage", "release-artifacts",
]);

/**
 * Scan a workspace folder for projects so the home screen can show them as
 * cards instead of the user navigating a directory tree.
 */
async function listProjects(root: string) {
  const projects: any[] = [];
  const scan = async (dir: string, depth: number) => {
    let entries: any[] = [];
    try {
      entries = (await listDir(dir)).entries;
    } catch {
      return;
    }
    const dirs = entries.filter((e) => e.type === "dir" && !e.name.startsWith(".") && !PROJECT_SCAN_SKIP.has(e.name));
    const files = entries.filter((e) => e.type === "file").map((e) => e.name);

    const markers = PROJECT_MARKERS.filter((m) => files.includes(m));
    const isGit = files.includes(".git") || dirs.some((d) => d.name === ".git");

    if (depth > 0 && (markers.length || isGit)) {
      
      let fileCount = 0;
      let mtime = 0;
      try {
        const tree = await readTree(dir, 3);
        const walk = (n: any) => {
          fileCount++;
          for (const c of n.children || []) walk(c);
        };
        walk(tree);
        try {
          mtime = statSync(dir).mtimeMs;
        } catch {
          mtime = 0;
        }
      } catch {
        /* best effort */
      }
      // A project cover image, if one has been generated for it.
      let cover = "";
      const coverNames = ["cover", "preview", "screenshot", "thumbnail", "hero", "banner"];
      for (const name of coverNames) {
        for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
          const c = join(dir, `${name}${ext}`);
          if (existsSync(c)) { cover = c; break; }
        }
        if (cover) break;
      }
      if (!cover) {
        for (const ext of [".jpg", ".png", ".jpeg", ".webp"]) {
          const c = join(dir, "assets" + ext);
          if (existsSync(c)) { cover = c; break; }
        }
      }
      if (!cover) {
        for (const sub of ["public", "assets", "images"]) {
          for (const name of ["preview", "screenshot", "cover", "thumbnail", "og-image"]) {
            for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
              const c = join(dir, sub, `${name}${ext}`);
              if (existsSync(c)) { cover = c; break; }
            }
            if (cover) break;
          }
          if (cover) break;
        }
      }
      let origin: "ide" | "chat" | "unknown" = "unknown";
      try {
        if (existsSync(join(dir, ".spyro-ide"))) origin = "ide";
      } catch { /* ignore */ }
      projects.push({
        name: basename(dir),
        path: dir,
        markers,
        isGit,
        fileCount,
        mtime,
        cover,
        origin,
        owner: "spyro-main",
      });
      // Don't descend into a project — its subfolders aren't separate projects.
      return;
    }

    if (depth > 0) {
      for (const d of dirs.slice(0, 40)) await scan(join(dir, d.name), depth - 1);
    }
  };

  try {
    const entries = (await listDir(root)).entries;
    // Also treat the root itself as a project if it looks like one.
    const names = entries.filter((e) => e.type === "file").map((e) => e.name);
    if (PROJECT_MARKERS.some((m) => names.includes(m))) await scan(root, 0);
    for (const e of entries.filter((x) => x.type === "dir" && !x.name.startsWith(".") && !PROJECT_SCAN_SKIP.has(x.name)).slice(0, 60)) {
      await scan(join(root, e.name), 2);
    }
  } catch {
    /* unreadable root */
  }

  projects.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  return { root, projects: projects.slice(0, 60) };
}

/**
 * Projects for the home launchpad. A deep workspace such as a build folder has
 * no projects of its own, so also include the user's default projects folder.
 * The merged list is deduped by absolute path and sorted by recency.
 */
async function listProjectsForHome(root: string) {
  const roots = [root];
  try {
    if (resolve(root) !== resolve(DEFAULT_WORKSPACE) && existsSync(DEFAULT_WORKSPACE)) {
      roots.push(DEFAULT_WORKSPACE);
    }
  } catch {
    /* default workspace unavailable */
  }
  const seen = new Set<string>();
  const merged: any[] = [];
  for (const scanRoot of roots) {
    const found = await listProjects(scanRoot);
    for (const project of found.projects) {
      if (seen.has(project.path)) continue;
      seen.add(project.path);
      merged.push(project);
    }
  }
  merged.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  return { root, projects: merged.slice(0, 60) };
}

async function main() {
  let config = loadConfig();
  // Project tools and shell-launched servers need to know every port used by
  // Spyro, including the separate Vite UI port during development.
  process.env.SPYRO_RESERVED_PORTS = [...new Set([
    ...spyroReservedPorts(),
    config.port,
    Number(process.env.SPYRO_WEB_PORT) || 0,
  ].filter((port) => port > 0))].join(",");
  const registry = new ToolRegistry();

  // Extensions come from the user's plugin folder (installed from the
  // marketplace) plus any project-local ones, mirroring how VS Code layers
  // user extensions and workspace ones.
  const userPluginsDir = resolve(homeDir(), ".claude-free", "plugins");
  const localPluginsDir = resolve(process.cwd(), "plugins");
  const plugins = [
    ...(await loadPlugins(userPluginsDir, registry)),
    ...(await loadPlugins(localPluginsDir, registry)),
  ];
  const pluginsDir = userPluginsDir;

  // --- Capability managers shared by the agent and subagents ---
  const shells = new ShellManager();
  const ptys = new PtyManager();
  const listShells = () => {
    const base = shells.list().map((h) => ({
      id: h.id, command: h.command, cwd: h.cwd, done: h.done, exitCode: h.exitCode,
      timedOut: h.timedOut, startedAt: h.startedAt, lastOutputAt: h.lastOutputAt, finishedAt: h.finishedAt, tail: (h.output || "").slice(-400),
    }));
    const pty = ptys.list().map((s) => ({
      id: `pty:${s.id}`, command: `[pty] ${s.id}`, cwd: s.cwd, done: s.done, exitCode: s.exitCode,
      timedOut: false, startedAt: s.createdAt, lastOutputAt: s.lastOutputAt, finishedAt: s.done ? s.lastOutputAt : undefined,
      tail: (ptys.get(s.id)?.output || "").slice(-400), kind: "pty" as const,
    }));
    return [...pty, ...base];
  };
  // Managed project processes and public tunnels belong to this Spyro server
  // instance. Do not leave detached children behind on shutdown or dev reload.
  process.once("exit", () => shells.killAll());
  const tasks = new TaskStore();
  const skills = new SkillLoader();
  const mcp = new McpManager();
  const crons = new CronScheduler();
  const memory = new MemoryLoader();
  const sessions = new SessionStore();
  let readSessionContext: () => SessionExportData | undefined = () => undefined;
  const permissions = new PermissionEngine(config.permissions || emptyRules());
  let userPermissionRules: PermissionRules = readConfigFile().permissions || loadGlobalSettings().permissions || config.permissions || emptyRules();
  const hooks = new HookRunner(config.cwd);
  const commands = new CommandLoader();
  const agents = new AgentLoader();
  const pluginMgr = new PluginManager();
  const checkpoints = new CheckpointStore();
  const snapshots = new FileSnapshotStore();
  const outputStyles = new OutputStyleLoader();
  let outputStyleName = "";
  const configuredWorkspaceCwd = resolve(config.cwd);
  const generatedBuildRoot = `${sep}.spyro-builds${sep}`;
  const generatedBuildIndex = configuredWorkspaceCwd.lastIndexOf(generatedBuildRoot);
  const workspaceBaseCwd = generatedBuildIndex >= 0
    ? configuredWorkspaceCwd.slice(0, generatedBuildIndex) || sep
    : config.cwd;
  const restoredSession = sessions.restoreLast();
  if (restoredSession) config.cwd = restoredSession.session.cwd || workspaceBaseCwd;
  else config.cwd = workspaceBaseCwd;

  const notify = (opts: { title: string; body?: string; level?: string }) => {
    broadcast({ type: "notification", ...opts });
    hooks.run("Notification", undefined, { ...opts, cwd: config.cwd }).catch(() => {});
  };

  let provider: Provider = createProvider(config.model, config.reasoningEffort);
  const agentOptions: ConstructorParameters<typeof Agent>[2] = {
    cwd: config.cwd,
    autoApprove: config.autoApprove,
    providerForModel: (override) => {
      const value = override.trim();
      const split = value.indexOf(":");
      const possibleProvider = split > 0 ? value.slice(0, split) : "";
      const providerId = (possibleProvider && Object.hasOwn(DEFAULT_BASE_URLS, possibleProvider)
        ? possibleProvider
        : config.model.provider) as ModelConfig["provider"];
      const modelId = possibleProvider && providerId === possibleProvider ? value.slice(split + 1).trim() : value;
      if (!modelId) throw new Error("Use model or provider:model format.");
      const resolvedBaseUrl = (config as any).apiBaseUrls?.[providerId]
        || (providerId === config.model.provider ? config.model.baseUrl : undefined)
        || DEFAULT_BASE_URLS[providerId];
      const modelConfig: ModelConfig = {
        ...config.model,
        provider: providerId,
        model: modelId,
        apiKey: config.apiKeys[providerId] || (providerId === config.model.provider ? config.model.apiKey : undefined),
        baseUrl: resolvedBaseUrl,
      };
      return createProvider(modelConfig, config.reasoningEffort);
    },
    getSessionContext: () => readSessionContext(),
    // The agent may read its own source but never write/edit/overwrite it.
    protectedDirs: [APP_ROOT],
    // Extra folders the user granted, for working across projects.
    extraDirs: config.extraDirs || [],
    shells,
    pty: {
      start: (id: string, cwd: string, cols?: number, rows?: number) => ptys.start(id, cwd, cols, rows).then((r) => ({ id: r.session.id, cwd: r.session.cwd, created: r.created })),
      write: (id: string, data: string) => ptys.write(id, data),
      read: (id: string, sinceOffset?: number) => ptys.read(id, sinceOffset),
      resize: (id: string, cols: number, rows: number) => ptys.resize(id, cols, rows),
      kill: (id: string) => ptys.kill(id),
      list: () => ptys.list(),
    },
    tasks,
    skills,
    mcp,
    crons,
    notify,
    memory,
    permissions,
    hooks,
    agents,
    commands,
    markEdit: (abs: string) => snapshots.markEdit(abs),
    get apiKeys() {
      return config.apiKeys;
    },
    getOutputStyle: () => {
      const s = outputStyles.get(outputStyleName);
      return s ? `# Output style: ${s.name}\n${s.body}` : "";
    },
    getAgentRole: () => {
      try { const { getAgentRolePrompt } = require("./agent-roles.js"); return getAgentRolePrompt((config as any).agentRoleId); } catch { return ""; }
    },
    getWebAssetRules: () => {
      try { if (!(config as any).webAssetRulesEnabled) return ""; const { WEB_ASSET_RULES } = require("./web-asset-rules.js"); return WEB_ASSET_RULES; } catch { return ""; }
    },
  };
  const agent = new Agent(provider, registry, agentOptions);
  // A fresh process must adopt the saved permission mode before any tool runs.
  // Passing autoApprove alone left the selector on "Ask before changes" and
  // stalled work waiting for approvals on an unattended screen.
  agent.setPermissionMode(config.permissionMode || "bypass");

  // Max can opt into the Studio agent loop while its remaining API families
  // continue to use the Python Agent Server as a compatibility fallback.
  const maxBashEventStore = new MaxBashEventStore();
  const maxNodeRuntime = new MaxConversationRuntime(
    new MaxConversationStore(),
    (record) => {
      const conversationProvider = record.llm
        ? agentOptions.providerForModel?.(`${record.llm.provider}:${record.llm.model}`) || provider
        : provider;
      const conversationAgent = new Agent(conversationProvider, registry, {
        ...agentOptions,
        cwd: record.cwd,
        // Each Max conversation owns its own history; Studio's active session
        // context belongs to the main Studio conversation.
        getSessionContext: () => undefined,
      });
      // Agent Canvas reports AlwaysConfirm for Node Max conversations. Do not
      // inherit Studio's global bypass/accept-edits choice here: that would
      // silently skip the confirmation endpoint Max exposes to the user.
      conversationAgent.setPermissionMode("default");
      // Max is the builder; start in build mode so tool access is not restricted to chat.
      (conversationAgent as any).setMode?.("build");
      return conversationAgent;
    },
    // Conversation URLs must point back to this Studio server (Node Max runtime).
    `http://127.0.0.1:${config.port}`,
    () => provider.model,
    () => config.model.provider,
    maxBashEventStore,
  );

  let surface: Exclude<SessionWorkspace, "legacy"> = restoredSession?.workspace || "ask";
  let currentSession = restoredSession?.session || sessions.create(workspaceBaseCwd, "ask");
  if (restoredSession) agent.importState(currentSession);

  // Load project context (AGENTS.md) on startup
  await agent.setCwd(config.cwd);
  await ensureSettings(config.cwd);

  // --- Connected websocket clients + shared run state ---
  const clients = new Set<WebSocket>();
  /**
   * Live collaboration. Every connected window gets a member record; remote
   * windows only get in when a room is open and they present its code.
   */
  const collab = new CollabHub();
  collab.port = config.port;
  const memberOf = new WeakMap<WebSocket, CollabMember>();
  let running = false;
  let controller: AbortController | null = null;
  const approvals = new Map<string, PendingApproval>();
  const asks = new Map<string, PendingAsk>();
  const pendingAuth = new Map<string, PendingAuth>();
  /** Cumulative model spend for the current session, when the provider reports it. */
  let sessionCost = 0;

  function broadcast(msg: Record<string, any>): void {
    const data = JSON.stringify(msg);
    for (const c of clients) {
      if (c.readyState === WebSocket.OPEN) c.send(data);
    }
  }

  /** Send to everyone except the socket that caused the message. */
  function broadcastExcept(skip: WebSocket, msg: Record<string, any>): void {
    const data = JSON.stringify(msg);
    for (const c of clients) {
      if (c !== skip && c.readyState === WebSocket.OPEN) c.send(data);
    }
  }

  function broadcastCollab(): void {
    broadcast({ type: "collab_state", ...collab.state() });
  }

  /** True when this socket may still change things. */
  function mayWrite(ws: WebSocket): boolean {
    const m = memberOf.get(ws);
    if (!m) return true; // unregistered socket (this machine's own window)
    if (m.role === "owner") return true;
    if (collab.readOnly) return false;
    return m.role === "editor";
  }

  /** Shut the room and drop every remote window that was let in through it. */
  function closeCollabRoom(): void {
    collab.closeRoom();
    for (const c of [...clients]) {
      const m = memberOf.get(c);
      if (m && !m.local) {
        try {
          c.close(4003, "Collaboration room closed");
        } catch {
          /* already gone */
        }
      }
    }
  }

  function currentStatus(): "idle" | "running" | "needs_input" {
    if (approvals.size > 0 || asks.size > 0) return "needs_input";
    return running ? "running" : "idle";
  }

  /** Session list with the live status of the current session overlaid. */
  function sessionsPayload() {
    // Hide empty sessions. One used to be created on every launch, which buried
    // real conversations under dozens of "New session - 0 msgs" rows.
    const list = sessions.list().filter((s) => (s.messageCount ?? 0) > 0);
    return list.map((s) => ({
      ...s,
      status: s.id === currentSession?.id ? currentStatus() : ("idle" as const),
    }));
  }

  function broadcastSessions(): void {
    broadcast({ type: "sessions", sessions: sessionsPayload() });
  }

  function broadcastShells(): void {
    broadcast({ type: "shells", shells: listShells() });
  }

  const shellFeedTimers = new Map<string, ReturnType<typeof setInterval>>();

  function startShellFeed(key: string): void {
    if (shellFeedTimers.has(key)) return;
    const timer = setInterval(() => {
      broadcastShells();
      if (!shells.list().some((shell) => !shell.done)) {
        clearInterval(timer);
        shellFeedTimers.delete(key);
      }
    }, 300);
    shellFeedTimers.set(key, timer);
  }

  function broadcastCommands(): void {
    broadcast({ type: "commands", commands: commands.list().map((c) => ({
      name: c.name,
      description: c.description,
      argumentHint: c.argumentHint,
      allowedTools: c.allowedTools,
      model: c.model,
    })) });
  }

  function broadcastAgents(): void {
    broadcast({ type: "agents", agents: agents.list().map((a) => ({
      name: a.name,
      description: a.description,
      title: a.title,
      traits: a.traits,
      avatar: a.avatar,
      beta: a.beta ?? true,
      tools: a.tools,
      model: a.model,
    })) });
  }

  async function broadcastPlugins(): Promise<void> {
    broadcast({
      type: "plugins_state",
      marketplaces: await pluginMgr.listMarketplaces(),
      installed: pluginMgr.listInstalled(),
    });
  }

  /** Light checkpoint metadata for the client (omits heavy file manifests). */
  function checkpointSummaries(sessionId: string) {
    return checkpoints.list(sessionId).map((c) => ({
      id: c.id,
      sessionId: c.sessionId,
      createdAt: c.createdAt,
      label: c.label,
      fileCount: c.fileCount ?? Object.keys(c.files || {}).length,
      messageCount: c.messages?.length ?? 0,
    }));
  }

  /** True until the user has chosen a usable model (drives first-run setup). */
  function needsSetup(): boolean {
    const hasKey = Object.values(config.apiKeys || {}).some((k) => typeof k === "string" && k.trim());
    const hasLocal = config.model.provider === "ollama" || config.model.provider === "openai-compatible";
    return !hasKey && !hasLocal;
  }

  function broadcastOutputStyles(): void {
    broadcast({
      type: "output_styles",
      styles: outputStyles.list().map((s) => ({ name: s.name, description: s.description })),
      active: outputStyleName,
    });
  }

  /** HEAD/GET a loopback URL with a short timeout. Never leaves the machine. */
  /**
   * Probe a loopback URL.
   *
   * Dev servers bind inconsistently: Vite/Next often listen on ::1 only, while
   * others use 127.0.0.1. Trying just one reports a perfectly healthy app as
   * "down", so try the IPv4 and IPv6 loopbacks in turn.
   */
  async function proxyRequest(port: number, targetPath: string): Promise<void> {
    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: targetPath,
        method: "GET",
        headers: { host: `127.0.0.1:${port}` },
      },
      (proxyRes: any) => {
        proxyRes.resume();
      },
    );
    proxyReq.on("error", () => {});
    proxyReq.end();
  }

  async function proxyHttpRequest(req: any, res: any, port: number, targetPath: string): Promise<void> {
    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: targetPath,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${port}` },
      },
      (proxyRes: any) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end("Spyro Max backend unavailable.");
      }
    });
    req.pipe(proxyReq);
  }

  async function probeLocal(target: URL): Promise<boolean> {
    const port = Number(target.port) || (target.protocol === "https:" ? 443 : 80);
    const path = target.pathname || "/";
    const hosts = ["127.0.0.1", "::1", "localhost"];

    const one = (host: string): Promise<boolean> =>
      new Promise((resolve) => {
        let done = false;
        const finish = (v: boolean) => {
          if (!done) {
            done = true;
            resolve(v);
          }
        };
        try {
          const req = httpRequest({ host, port, path, method: "GET", timeout: 2200 }, (res: any) => {
            res.resume();
            finish(!!res.statusCode && res.statusCode < 500);
          });
          req.on("timeout", () => {
            req.destroy();
            finish(false);
          });
          req.on("error", () => finish(false));
          req.end();
        } catch {
          finish(false);
        }
      });

    // Probe the loopbacks in parallel: sequentially, a dead port cost three
    // timeouts (6.6 s) before the UI could show "down". Parallel keeps the
    // worst case at one timeout and still succeeds on whichever stack listens.
    return new Promise<boolean>((resolveAll) => {
      let remaining = hosts.length;
      let settled = false;
      for (const host of hosts) {
        one(host).then((ok) => {
          if (settled) return;
          if (ok) {
            settled = true;
            resolveAll(true);
            return;
          }
          remaining -= 1;
          if (remaining === 0) {
            settled = true;
            resolveAll(false);
          }
        });
      }
    });
  }

  
  let sessionUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  async function runAgent(
    userText: string,
    images?: { media_type: string; data: string }[],
    clientId?: string,
    mode: "assistant" | "build" = "assistant",
    uploadedDocuments?: { name: string; data: string; kind: "pdf" | "docx" | "text" | "video" }[],
    integration?: { onText: (delta: string) => void; onError: (message: string) => void },
  ): Promise<void> {
    if (running) {
      broadcast({ type: "error", message: "Agent is already running." });
      return;
    }
    memory.setCurrentSession(currentSession.id);
    memory.setProject(config.cwd);
    sessions.activate(currentSession);
    running = true;
    controller = new AbortController();
    // Visual discussion prompts get a small reference strip even when the
    // model forgets to call search_web_and_images. This runs alongside the
    // model, so it never delays the reply, and the discovered images are
    // handed to the model as conversation context below.
    const autoQuery = !integration && mode === "assistant" && !images?.length && !uploadedDocuments?.length
      ? autoImageQuery(userText)
      : "";
    let autoImages: WebImageResult[] = [];
    if (autoQuery) {
      const { images: found } = await findWebImages(autoQuery);
      autoImages = found;
      if (found.length) {
        const autoId = `auto_images_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        broadcast({ type: "web_images", id: autoId, query: autoQuery, images: found });
        broadcast({ type: "web_suggestions", id: autoId, query: autoQuery, suggestions: suggestFollowUps(autoQuery, found) });
      }
    }
    const traceStarted = Date.now();
    const traceStartedAt = new Date(traceStarted).toISOString();
    const traceId = `${traceStarted.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const trace = {
      schemaVersion: 1 as const,
      id: traceId,
      startedAt: traceStartedAt,
      durationMs: 0,
      model: `${config.model.provider}/${config.model.model}`,
      inputChars: userText.length,
      imageCount: images?.length || 0,
      pdfCount: uploadedDocuments?.filter((file) => file.kind === "pdf").length || 0,
      outcome: "completed" as "completed" | "error" | "cancelled",
      errorCount: 0,
      modelCalls: 0,
      firstTextMs: null as number | null,
      contextChars: [] as number[],
      toolSchemaChars: [] as number[],
      toolCounts: {} as Record<string, number>,
      toolDurationMs: {} as Record<string, number>,
      toolOutputChars: {} as Record<string, number>,
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      cost: 0,
      costReported: false,
    };
    const toolStartedAt = new Map<string, number>();
    const completedToolIds = new Set<string>();
    const diagramArtifacts: Array<{ path: string; name: string }> = [];
    let assistantText = "";
    const sessionSaveInterval = setInterval(() => {
      try {
        const state = agent.exportState();
        currentSession.messages = state.messages;
        currentSession.summary = state.summary;
        currentSession.todos = state.todos;
        currentSession.cwd = config.cwd;
        currentSession.workspace = surface;
        sessions.save(currentSession, true);
      } catch {
        // A missed autosave must not interrupt the active build.
      }
    }, 1000);
    broadcast({ type: "run_start" });
    broadcastSessions();
    let promptText = userText;
    let uploadedBytes = 0;
    let pdfTextChars = 0;
    for (const item of (Array.isArray(uploadedDocuments) ? uploadedDocuments : []).slice(0, 8)) {
      const file = item && typeof item === "object" ? item : { name: "document", data: "", kind: "text" as const };
      const label = String(file.name || "document").replace(/[\r\n]/g, " ").slice(0, 180);
      try {
        if (typeof file.data !== "string" || file.data.length > 35_000_000) {
          promptText += `\n\n[Attached file ${label} could not be read: upload exceeds the 25 MB limit.]`;
          continue;
        }
        const bytes = Buffer.from(file.data, "base64");
        uploadedBytes += bytes.length;
        if (bytes.length > 25 * 1024 * 1024 || uploadedBytes > 25 * 1024 * 1024) {
          promptText += `\n\n[Attached file ${label} could not be read: total attachment limit is 25 MB.]`;
          continue;
        }
        let extractedText: string;
        let description = "";
        if (file.kind === "pdf") {
          if (!bytes.subarray(0, 1024).toString("latin1").includes("%PDF-")) throw new Error("not a valid PDF");
          const result = extractPdfText(bytes);
          extractedText = result.text;
          description = ` (${result.pages} pages)`;
          if (!extractedText) extractedText = `[No extractable text found in this ${result.pages}-page PDF. It may be scanned or use unsupported font encoding.]`;
        } else if (file.kind === "docx") {
          extractedText = extractDocxText(bytes);
        } else if (file.kind === "video") {
          const ext = extname(label).toLowerCase();
          const isMp4 = ext === ".mp4" && bytes.length >= 8 && bytes.subarray(4, 8).toString("ascii") === "ftyp";
          const isWebm = ext === ".webm" && bytes.length >= 4 && bytes.subarray(0, 4).toString("hex") === "1a45dfa3";
          if (!isMp4 && !isWebm) throw new Error("only valid MP4 and WebM video files are supported");
          const mediaDir = join(config.cwd, ".spyro", "video-inputs");
          mkdirSync(mediaDir, { recursive: true });
          const safeName = basename(label).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || `video${ext}`;
          const videoPath = join(mediaDir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`);
          writeFileSync(videoPath, bytes, { flag: "wx", mode: 0o600 });
          promptText += `\n\n## Attached video: ${label}\nLocal media file saved at: ${videoPath}\nUse this file as the source for the user's requested video edit. If OpenChatCut's available MCP tools support importing local media, import this exact file into the selected project. If they do not, explain that the editor's import step is required; do not claim it was imported.`;
          continue;
        } else {
          extractedText = bytes.toString("utf8").replace(/^\uFEFF/, "").replace(/\0/g, "");
        }
        const remainingChars = Math.max(0, 120_000 - pdfTextChars);
        if (!remainingChars) {
          promptText += `\n\n## Attached PDF: ${label}\n[Text omitted because the total PDF text limit for this message was reached.]`;
          continue;
        }
        const clipped = extractedText.length > remainingChars;
        const extracted = extractedText.slice(0, remainingChars);
        pdfTextChars += extracted.length;
        promptText += `\n\n## Attached ${file.kind.toUpperCase()}: ${label}${description}\n\n${extracted}${clipped ? "\n\n[Attachment text truncated]" : ""}`;
      } catch (err: any) {
        promptText += `\n\n[Could not extract text from attached file ${label}: ${err?.message || "unsupported file"}]`;
      }
    }
    const content: ContentPart[] = [];
    if (images?.length) {
      const stagedImages: string[] = [];
      const imageDir = join(config.cwd, ".spyro", "video-inputs");
      for (const [index, img] of images.entries()) {
        content.push({ type: "image", media_type: img.media_type, data: img.data });
        try {
          const mediaType = String(img.media_type || "image/jpeg").toLowerCase().split(";")[0];
          const imageExt: Record<string, string> = {
            "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
            "image/gif": ".gif", "image/avif": ".avif", "image/bmp": ".bmp",
          };
          const ext = imageExt[mediaType];
          const bytes = Buffer.from(img.data, "base64");
          if (!ext || bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
            throw new Error("unsupported image type or image exceeds 25 MB");
          }
          mkdirSync(imageDir, { recursive: true });
          const imagePath = join(imageDir, `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}${ext}`);
          writeFileSync(imagePath, bytes, { flag: "wx", mode: 0o600 });
          stagedImages.push(imagePath);
        } catch (err: any) {
          promptText += `\n\n[Attached image ${index + 1} could not be staged for editing: ${err?.message || "unsupported image"}]`;
        }
      }
      if (stagedImages.length) {
        const wantsVideoEdit = /\b(video|slideshow|clip|reel|edit|animate|openchatcut|montage)\b/i.test(userText);
        const purpose = wantsVideoEdit ? "Attached photos for editing" : "Attached image(s)";
        const note = wantsVideoEdit
          ? "If the user asks for a video from these photos, import these exact files into the OpenChatCut project with import_assets before editing. Export the finished video and give the user its playable download link in this chat."
          : "The user attached these image(s). Treat them as primary evidence: analyze what is visible and answer the user's request based on the image(s).";
        promptText += `\n\n## ${purpose}\n${stagedImages.map((path) => `- ${path}`).join("\n")}\n${note}`;
      }
      content.push({ type: "text", text: promptText || "Please analyze the attached image(s) and help with my request." });
    } else {
      if (autoImages.length) {
        const imageContext = [
          "## Reference images for this discussion",
          ...autoImages.map((image) => `- ${image.title}: ${image.sourceUrl}`),
        ].join("\n");
        promptText += `\n\n${imageContext}`;
      }
      content.push({ type: "text", text: promptText });
    }
    const userInput: string | ContentPart[] = images?.length || uploadedDocuments?.length ? content : (autoImages.length ? promptText : userText);
    // Snapshot usage before the run so we can attribute it to this turn.
    const usageBefore = { ...sessionUsage };
    let nvidiaFallbackUsed = false;
    try {
      // Snapshot the conversation so the user can rewind to this point.
      const fileManifest = snapshots.capture();
      checkpoints.create(currentSession.id, {
        label: "Before run",
        messages: agent.exportState().messages.map((m) => ({ ...m })),
        summary: agent.exportState().summary,
        todos: agent.exportState().todos,
        diffStats: currentSession.diffStats ? { ...currentSession.diffStats } : undefined,
        files: fileManifest,
        fileCount: Object.keys(fileManifest).length,
      });
      // A message can arrive before background tool loading finishes.
      await workspaceToolsReady;
      await agent.run(
        userInput,
        {
          onText: (delta) => {
            if (trace.firstTextMs === null) trace.firstTextMs = Date.now() - traceStarted;
            integration?.onText(delta);
            assistantText += delta;
            broadcast({ type: "assistant_text", text: delta });
          },
          onModelRequest: ({ contextChars, toolSchemaChars }) => {
            trace.modelCalls += 1;
            trace.contextChars.push(contextChars);
            trace.toolSchemaChars.push(toolSchemaChars);
          },
          onReasoning: (delta) => broadcast({ type: "assistant_reasoning", text: delta }),
          onToolStart: (call) => {
            if (!toolStartedAt.has(call.id)) {
              toolStartedAt.set(call.id, Date.now());
              trace.toolCounts[call.name] = (trace.toolCounts[call.name] || 0) + 1;
            }
            broadcast({ type: "tool_start", id: call.id, name: call.name, args: call.arguments });
            if (call.name === "bash") {
              broadcastShells();
              startShellFeed(call.id);
            }
          },
          onToolEnd: (call, result) => {
            const shellFeedTimer = shellFeedTimers.get(call.id);
            if (shellFeedTimer && !shells.list().some((shell) => !shell.done)) {
              clearInterval(shellFeedTimer);
              shellFeedTimers.delete(call.id);
            }
            broadcast({ type: "tool_end", id: call.id, name: call.name, result });
            if (mode !== "build" && call.name === "make_brag_video" && !/^Cancelled\.?$/i.test(String(result).trim()) && !/^Brag plan created[\s\S]*but video render failed/i.test(String(result))) {
              broadcast({ type: "web_suggestions", id: `suggest_${call.id}`, query: "brag video", suggestions: [
                "Make another brag video with a different tone",
                "Create a shorter 10-second version for social media",
                "Use the share copy to draft a launch post",
              ] });
            }
            if (call.name === "bash") {
              const command = String(call.arguments.command || "");
              // A directory listing is not a request to attach every existing
              // document it happens to print. Only auto-attach paths returned
              // by commands with an explicit artifact-creation operation.
              const createsArtifact = /(?:^|[;&|]\s*)(?:touch|zip|tar|cp|mv|ffmpeg|pandoc|convert|magick|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|export|package)\b|\b(?:python|python3|node)\b[^;&|]*(?:create|write|export|generate|zip))/i.test(command);
              const listsFiles = /(?:^|[;&|]\s*)(?:ls|find|tree|du|stat|file)\b/i.test(command);
              for (const artifact of createsArtifact && !listsFiles
                ? artifactsMentionedByShell(result, config.cwd, [APP_ROOT]).slice(0, 5)
                : []) {
                broadcast({ type: "artifact", ...artifact });
              }
            } else if (call.name.startsWith("mcp__openchatcut__")) {
              for (const artifact of artifactsMentionedByShell(result, config.cwd, [APP_ROOT], false)) {
                broadcast({ type: "artifact", ...artifact });
              }
              // OpenChatCut returns exports as /media/uploads/<file> URLs. Copy
              // completed renders into Spyro's workspace so they appear as a
              // playable attachment in this same chat turn.
              const exportedMedia = [...result.matchAll(/\/media\/uploads\/([A-Za-z0-9._-]+\.(?:mp4|webm))\b/gi)];
              const exportName = exportedMedia.at(-1)?.[1];
              const editorUrl = mcp.servers().find((server) => server.name === "openchatcut")?.url;
              if (exportName && editorUrl) {
                void (async () => {
                  try {
                    const source = new URL(`/media/uploads/${exportName}`, editorUrl);
                    if (source.origin !== new URL(editorUrl).origin) return;
                    const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
                    if (!response.ok) return;
                    const declaredSize = Number(response.headers.get("content-length") || 0);
                    if (declaredSize > 512 * 1024 * 1024) return;
                    const bytes = Buffer.from(await response.arrayBuffer());
                    if (bytes.length === 0 || bytes.length > 512 * 1024 * 1024) return;
                    const outputDir = join(config.cwd, ".spyro", "video-exports");
                    mkdirSync(outputDir, { recursive: true });
                    const outputPath = join(outputDir, `${Date.now()}-${basename(exportName)}`);
                    writeFileSync(outputPath, bytes, { flag: "wx", mode: 0o600 });
                    for (const artifact of artifactsMentionedByShell(outputPath, config.cwd, [APP_ROOT], false)) {
                      broadcast({ type: "artifact", ...artifact });
                    }
                  } catch (error) {
                    console.warn("[openchatcut] Could not attach rendered video to Spyro chat:", error);
                  }
                })();
              }
            } else if ((call.name === "write_file" || call.name === "edit_file") && /\.(html?|svg)$/i.test(String(call.arguments?.path || ""))) {
              const p = String(call.arguments?.path || "");
              for (const artifact of artifactsMentionedByShell(p, config.cwd, [APP_ROOT], false)) {
                broadcast({ type: "artifact", ...artifact });
                if (!diagramArtifacts.some((d) => d.path === artifact.path)) diagramArtifacts.push({ path: artifact.path, name: artifact.name });
              }
            }
            if (!completedToolIds.has(call.id)) {
              completedToolIds.add(call.id);
              const startedAt = toolStartedAt.get(call.id);
              if (startedAt !== undefined) {
                trace.toolDurationMs[call.name] =
                  (trace.toolDurationMs[call.name] || 0) + Date.now() - startedAt;
              }
              trace.toolOutputChars[call.name] =
                (trace.toolOutputChars[call.name] || 0) + result.length;
            }
            if (call.name === "bash") broadcastShells();
          },
          onUsage: (usage) => {
            // Providers that report cost (e.g. OpenRouter) let us track spend.
            const reported =
              typeof usage?.cost === "number"
                ? usage.cost
                : typeof usage?.cost_details?.total === "number"
                  ? usage.cost_details.total
                  : typeof usage?.cost_details?.upstream_inference_cost === "number"
                    ? usage.cost_details.upstream_inference_cost
                    : undefined;
            if (reported !== undefined) {
              sessionCost += reported;
              trace.cost += reported;
              trace.costReported = true;
            }
            const promptTokens = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? 0) || 0;
            const completionTokens = Number(usage?.completion_tokens ?? usage?.output_tokens ?? 0) || 0;
            const totalTokens = Number(usage?.total_tokens ?? promptTokens + completionTokens) || 0;
            const cacheReadTokens = Number(
              usage?.cache_read_tokens ?? usage?.cache_read_input_tokens ?? usage?.cached_tokens ?? 0,
            ) || 0;
            const cacheWriteTokens = Number(usage?.cache_write_tokens ?? usage?.cache_creation_input_tokens ?? 0) || 0;
            sessionUsage.promptTokens += promptTokens;
            sessionUsage.completionTokens += completionTokens;
            sessionUsage.totalTokens += totalTokens;
            trace.usage.promptTokens += promptTokens;
            trace.usage.completionTokens += completionTokens;
            trace.usage.totalTokens += totalTokens;
            trace.usage.cacheReadTokens += cacheReadTokens;
            trace.usage.cacheWriteTokens += cacheWriteTokens;
            broadcast({ type: "usage", usage, cost: sessionCost });
          },
          onError: (message) => {
            trace.errorCount += 1;
            integration?.onError(message);
            broadcast({ type: "error", message });
          },
          onProviderFallback: (error) => {
            if (nvidiaFallbackUsed || config.model.provider !== "openrouter" || !config.model.model.endsWith(":free") || !config.apiKeys.nvidia) return undefined;
            const reason = error instanceof Error ? error.message : String(error);
            if (!/\b429\b|rate.?limit/i.test(reason)) return undefined;
            const preset = DEFAULT_PRESETS.find((candidate) => candidate.provider === "nvidia");
            if (!preset) return undefined;
            nvidiaFallbackUsed = true;
            const nextModel: ModelConfig = {
              ...preset,
              apiKey: config.apiKeys.nvidia,
              temperature: config.model.temperature,
              maxTokens: config.model.maxTokens,
            };
            const nextProvider = createProvider(nextModel, config.reasoningEffort);
            saveModelConfig(nextModel, config.apiKeys);
            config.model = nextModel;
            provider = nextProvider;
            agent.setProvider(nextProvider);
            trace.model = `${nextModel.provider}/${nextModel.model}`;
            broadcast({ type: "model_updated", model: config.model, apiKeys: config.apiKeys });
            broadcast({
              type: "notification",
              title: "Switched to NVIDIA after OpenRouter rate limit",
              body: `Continuing with ${nextModel.model}. Change providers in Settings any time, or switch back to OpenRouter when its limit clears.`,
              level: "warning",
            });
            return nextProvider;
          },
          emit: (event) => {
            if (event?.type === "diff" && event.stats) {
              if (!currentSession.diffStats) currentSession.diffStats = { added: 0, removed: 0 };
              currentSession.diffStats.added += event.stats.added || 0;
              currentSession.diffStats.removed += event.stats.removed || 0;
            }
            broadcast(event);
          },
          approve: (req) =>
            new Promise<{ approved: boolean; sudoPassword?: string }>((resolvePromise) => {
              const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
              const timer = setTimeout(() => {
                approvals.delete(id);
                resolvePromise({ approved: false });
              }, 120_000);
              approvals.set(id, { resolve: resolvePromise, request: req, timer });
              broadcast({ type: "approval_request", id, ...req });
              broadcastSessions();
            }),
          ask: (req) =>
            new Promise<UserQuestionAnswer[]>((resolvePromise) => {
              const id = `ask_${Date.now()}_${Math.random().toString(36).slice(2)}`;
              const timer = setTimeout(() => {
                asks.delete(id);
                resolvePromise([]);
              }, 120_000);
              asks.set(id, { resolve: resolvePromise, questions: req.questions, timer });
              broadcast({ type: "ask_request", id, questions: req.questions });
              broadcastSessions();
            }),
        },
        controller.signal,
        clientId,
        mode,
      );
    } catch (err: any) {
      trace.errorCount += 1;
      broadcast({ type: "error", message: err?.message || String(err) });
    } finally {
      clearInterval(sessionSaveInterval);
      trace.durationMs = Date.now() - traceStarted;
      const runCancelled = Boolean(controller?.signal.aborted);
      if (runCancelled) trace.outcome = "cancelled";
      else if (trace.errorCount) trace.outcome = "error";
      await appendRunTrace(trace);
      running = false;
      controller = null;
      try {
        currentSession.messages = agent.exportState().messages;
        currentSession.summary = agent.exportState().summary;
        currentSession.todos = agent.exportState().todos;
        currentSession.cwd = config.cwd;
        currentSession.workspace = surface;
        sessions.save(currentSession, true);
        if (!runCancelled && trace.errorCount === 0) memory.captureSession(currentSession);
        broadcastSessions();
      } catch {}
      broadcastShells();
      if (!runCancelled && trace.errorCount === 0 && mode === "build" && Object.keys(trace.toolCounts).length > 0) {
        const hasBrag = Boolean(trace.toolCounts["make_brag_video"]);
        broadcast({ type: "web_suggestions", id: `suggest_build_${traceId}`, query: "next steps", suggestions: hasBrag ? [
          "Make another brag video with a different tone",
          "Preview the project",
          "Polish the UI and fix rough edges",
        ] : [
          "Make a brag launch video for this project",
          "Preview what was built",
          "Polish the UI and fix rough edges",
        ] });
      }
      // If a diagram HTML/SVG was created but the model forgot the preview link, append it.
      if (!runCancelled && diagramArtifacts.length > 0 && !/\/preview\//i.test(assistantText)) {
        const lines = diagramArtifacts.slice(-2).map((d) => {
          const abs = d.path.startsWith("/") ? d.path : resolve(config.cwd, d.path);
          const rel = abs.startsWith("/") ? abs.slice(1) : abs;
          return `[${d.name}](/preview/${rel.split("/").map(encodeURIComponent).join("/")})`;
        });
        const extra = `\n\n${lines.join("\n")}\n`;
        assistantText += extra;
        broadcast({ type: "assistant_text", text: extra });
        try {
          const st = agent.exportState();
          const msgs = st.messages as any[];
          for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i]?.role === "assistant" && typeof msgs[i].content === "string") { msgs[i].content += extra; break; }
          }
          currentSession.messages = msgs as any;
        } catch {}
      }
      // Attribute this turn's tokens/cost to the message that produced them.
      broadcast({
        type: "run_end",
        usage: {
          promptTokens: sessionUsage.promptTokens - usageBefore.promptTokens,
          completionTokens: sessionUsage.completionTokens - usageBefore.completionTokens,
          totalTokens: sessionUsage.totalTokens - usageBefore.totalTokens,
        },
        cost: sessionCost,
      });
    }
  }

  // Built-in skills directory (bundled with the app)
  const builtinSkillsDir = resolve(APP_ROOT, "server/skills");

  // --- Load skills + MCP servers for the active workspace ---
  // MCP reloads replace the manager's complete client set. Serialize reloads
  // so startup, workspace changes, and background connector setup cannot clear
  // connections while another reload is still connecting them.
  let workspaceToolsReloadQueue: Promise<void> = Promise.resolve();
  async function reloadWorkspaceTools(cwd: string): Promise<void> {
    const reload = workspaceToolsReloadQueue.then(
      () => reloadWorkspaceToolsNow(cwd),
      () => reloadWorkspaceToolsNow(cwd),
    );
    workspaceToolsReloadQueue = reload.catch(() => {});
    return reload;
  }

  async function reloadWorkspaceToolsNow(cwd: string): Promise<void> {
    const comp = pluginMgr.componentDirs();
    // Add built-in skills to the search path
    const allSkillsDirs = [...comp.skills, builtinSkillsDir];
    try {
      await skills.load(cwd, allSkillsDirs);
    } catch {
      // ignore
    }
    try {
      await commands.load(cwd, comp.commands);
    } catch {
      // ignore
    }
    try {
      await agents.load(cwd, comp.agents);
    } catch {
      // ignore
    }
    try {
      await outputStyles.load(cwd);
    } catch {
      // ignore
    }
    try {
      hooks.load(cwd, comp.hookFiles);
    } catch {
      // ignore
    }
    try {
      const mcpConfig = await loadMcpConfig(cwd, comp.mcpFiles);
      // Scrapling is managed by Spyro and enabled for new installs by default.
      // Its Python package and browser live in an isolated per-user environment.
      if (readConfigFile().scraplingEnabled !== false) {
        const runtime = scraplingRuntime();
        if (runtime) {
          mcpConfig.spyro_scrapling = runtime;
        } else {
          delete mcpConfig.spyro_scrapling;
          void ensureScraplingRuntime().then(() => {
            if (readConfigFile().scraplingEnabled === false) return;
            void reloadWorkspaceTools(config.cwd).then(() => {
              broadcast({ type: "mcp", servers: mcp.servers(), tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })), resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })), prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })) });
            });
          }).catch((error: any) => console.warn(`  Scrapling setup: ${error?.message || String(error)}`));
        }
      } else {
        delete mcpConfig.spyro_scrapling;
      }
      const { tools: mcpTools, errors } = await mcp.connectFromConfig(mcpConfig);
      registry.registerMcpTools(mcpTools);
      for (const e of errors) console.warn(`  MCP: ${e}`);
    } catch (err: any) {
      console.warn(`  MCP: ${err?.message || String(err)}`);
    }
  }
  // Load workspace tools (skills, commands, agents, hooks, MCP) in the
  // background so the HTTP/WebSocket server can start accepting connections
  // right away. Remote MCP endpoints can take seconds; agent turns await this
  // promise, so a message sent during startup still sees the full tool set.
  const workspaceToolsReady = reloadWorkspaceTools(config.cwd)
    .catch(() => {})
    .finally(() => {
      broadcastCommands();
      broadcastAgents();
      broadcastOutputStyles();
      // A browser reload starts with fresh React state. Send the MCP snapshot
      // after the asynchronous initial connection attempt completes so the
      // connector cards recover their real status instead of showing
      // "Not connected" until the user manually refreshes MCP.
      broadcast({
        type: "mcp",
        servers: mcp.servers(),
        tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })),
        resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })),
        prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })),
      });
      broadcast({
        type: "skills",
        skills: skills.list().map((sk) => ({ name: sk.name, description: sk.description })),
      });
    });
  try {
    await memory.load(config.cwd);
  } catch {}
  readSessionContext = () => ({
    id: currentSession.id,
    title: currentSession.title,
    createdAt: currentSession.createdAt,
    updatedAt: currentSession.updatedAt,
    cwd: currentSession.cwd,
    messages: agent.exportState().messages,
    summary: agent.exportState().summary,
    todos: agent.exportState().todos,
  });

  function statePayload() {
    return {
      type: "state",
      cwd: config.cwd,
      workspace: surface,
      running,
  providers: DEFAULT_BASE_URLS,
  freeProviders: FREE_PROVIDER_INFO,
  platform: process.platform,
  shell: resolvedShell(),
  needsSetup: needsSetup(),
  tasks: tasks.list(),
  crons: crons.list(),
  skills: skills.list().map((s) => ({ name: s.name, description: s.description })),
  sessions: sessionsPayload(),
  currentSessionId: currentSession.id,
  permissions: permissions.getRules(),
  shells: listShells(),
  commands: commands.list().map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint })),
  agents: agents.list().map((a) => ({ name: a.name, description: a.description, title: a.title, traits: a.traits, avatar: a.avatar, beta: a.beta ?? true, tools: a.tools, model: a.model })),
  outputStyles: outputStyles.list().map((s) => ({ name: s.name, description: s.description })),
  outputStyle: outputStyleName,
  hooks: hooks.list(),
  mcpServers: mcp.servers(),
  context: agent.contextInfo(),
  usage: sessionUsage,
  cost: sessionCost,
  statusLine: config.statusLine?.command || "",
    };
  }

  /** Payload handed to a configured status-line command on stdin. */
  function statusLinePayload() {
    return {
      cwd: config.cwd,
      model: provider.model,
      provider: provider.name,
      sessionId: currentSession.id,
      cost: sessionCost,
      usage: sessionUsage,
      context: agent.contextInfo(),
    };
  }

  async function sendStatusLine(): Promise<void> {
    if (!config.statusLine?.command) {
      broadcast({ type: "statusline", text: "" });
      return;
    }
    const result = await runStatusLine(config.statusLine, statusLinePayload());
    broadcast({ type: "statusline", text: result.text, error: result.error });
  }

  function broadcastState() {
    broadcast(statePayload());
  }


  /**
   * The IDE and the chat are separate surfaces. They must not bleed into each
   * other: the IDE has its own workspace and its own conversation, so switching
   * between them parks one side's state and restores the other's.
   */
  interface SurfaceState {
    // Held in memory rather than reloaded from disk: an untouched session is
    // deliberately never persisted, so loading it back would mint a new one.
    session: ReturnType<typeof sessions.create>;
    cwd: string;
    agent: ReturnType<typeof agent.exportState>;
  }
  const surfaceState = new Map<Exclude<SessionWorkspace, "legacy">, SurfaceState>();

  function createIsolatedSessionCwd(surfaceName: Exclude<SessionWorkspace, "legacy"> = "ask") {
    const root = join(workspaceBaseCwd, ".spyro-sessions", surfaceName);
    mkdirSync(root, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let target = join(root, `${surfaceName}-${stamp}`);
    for (let suffix = 2; existsSync(target); suffix++) target = join(root, `${surfaceName}-${stamp}-${suffix}`);
    mkdirSync(target, { recursive: true });
    return target;
  }

  function createEmptyBuildCwd() {
    return createIsolatedSessionCwd("build");
  }

  function applyPermissionsForCwd(cwd: string) {
    const rules = loadProjectSettings(cwd).permissions || userPermissionRules;
    config.permissions = rules;
    permissions.update(rules);
    broadcast({ type: "permissions", permissions: permissions.getRules() });
  }

  async function parkSurface(next: Exclude<SessionWorkspace, "legacy">, syncTranscript = true) {
    if (surface === next) {
      broadcast({ type: "surface", surface, cwd: config.cwd });
      if (syncTranscript) broadcast({
        type: "session_loaded",
        id: currentSession.id,
        messages: currentSession.messages,
        todos: currentSession.todos,
        summary: currentSession.summary,
        workspace: currentSession.workspace || "legacy",
        surface,
        cwd: currentSession.cwd,
      });
      return;
    }
    // Persist so a non-empty conversation survives a restart; the in-memory
    // copy below is what makes the swap itself lossless.
    currentSession.cwd = config.cwd;
    sessions.save(currentSession, true);
    surfaceState.set(surface, {
      session: currentSession,
      cwd: config.cwd,
      agent: agent.exportState(),
    });
    surface = next;

    const parked = surfaceState.get(next);
    if (parked) {
      currentSession = parked.session;
      config.cwd = parked.cwd;
      agent.setCwd(parked.cwd);
      agent.importState(parked.agent);
    } else {
      // First visit to this surface: give it its own fresh session.
      currentSession = sessions.create(workspaceBaseCwd, next);
      sessions.activate(currentSession);
      config.cwd = workspaceBaseCwd;
      agent.setCwd(workspaceBaseCwd);
      agent.reset();
    }
    sessions.activate(currentSession);
    watcher.watch(config.cwd);
    broadcast({ type: "surface", surface, cwd: config.cwd });
    if (syncTranscript) broadcast({
      type: "session_loaded",
      id: currentSession.id,
      messages: currentSession.messages,
      todos: currentSession.todos,
      summary: currentSession.summary,
      workspace: currentSession.workspace || "legacy",
      surface,
      cwd: currentSession.cwd,
    });
    broadcastSessions();
    broadcastState();
    // Run heavy workspace reloads after responding so swap is not blocked by MCP scans.
    void (async () => {
      try { await reloadWorkspaceTools(config.cwd); } catch (err) { console.warn("[workspace] reloadWorkspaceTools failed:", err); }
      try { await memory.load(config.cwd); } catch {}
      broadcastState();
    })();
  }
  agent.importState(currentSession);
  try {
    if (hooks.has("SessionStart")) {
      await hooks.run("SessionStart", undefined, { cwd: config.cwd });
    }
  } catch {}


  // --- Cron: fire recurring prompts through the agent ---
  crons.start((job) => {
    if (running) return;
    broadcast({ type: "notification", title: "Scheduled task", body: job.prompt, level: "info" });
    void runAgent(job.prompt);
  });

  // import.meta.dirname needs Node 20.11+; deriving it from the module URL
  // works on every runtime the desktop build might ship with.
  const here = dirname(fileURLToPath(import.meta.url));
  const webDist = resolve(here, "../../web/dist");

  /** Output channel: a bounded in-memory log the IDE can read back. */
  const outputLog: { t: number; line: string }[] = [];
  const logLine = (line: string) => {
    outputLog.push({ t: Date.now(), line });
    if (outputLog.length > 3000) outputLog.splice(0, outputLog.length - 3000);
  };
  for (const stream of [process.stdout, process.stderr]) {
    const orig = stream.write.bind(stream);
    (stream as any).write = (chunk: any, ...rest: any[]) => {
      try {
        logLine(String(chunk).replace(/\n$/, ""));
      } catch {
        /* never let logging break output */
      }
      return (orig as any)(chunk, ...rest);
    };
  }
  logLine(SPYRO_BRAND + " server started (owner: " + (config.owner || DEFAULT_OWNER).name + ")");

  // Live workspace updates, so the explorer and open tabs track the agent's
  // writes instead of only catching up once a run has finished.
  /** Servers we believe the agent or terminal started. */
  const portCandidates = new Map<number, PortInfo>();
  const portTunnels = new Map<number, { provider: "cloudflare" | "ngrok"; shellId: string; startedAt: number }>();

  const tunnelUrlFromOutput = (output: string, provider: "cloudflare" | "ngrok"): string => {
    const urls = output.match(/https:\/\/[^\s"'<>]+/g) || [];
    const suffix = provider === "cloudflare" ? /\.trycloudflare\.com\/?$/i : /\.ngrok(?:-free)?\.(?:app|io|dev)\/?$/i;
    return urls.map((url) => url.replace(/[),.;]+$/, "")).find((url) => suffix.test(url)) || "";
  };

  const notePorts = (command: string, output: string) => {
    for (const { url, port } of urlsFromOutput(output)) {
      portCandidates.set(port, { port, url, label: labelFor(command, url), process: command, up: true });
    }
  };

  const accounts = new Accounts();

  const watcher = new WorkspaceWatcher((paths) => {
    broadcast({ type: "fs_change", paths });
  });
  watcher.watch(config.cwd);

  const sandboxRateWindows = new Map<string, number[]>();
  const httpServer = createServer(async (req, res) => {
    // Remote requests are served only while a room is open and the caller
    // carries its code: the invite link passes `?room=`, which we pin as a
    // cookie so every later fetch from that browser is authorised without the
    // client having to thread a token through its own calls.
    //
    // Hosted deployments (Render/Fly/etc.) can instead set SPYRO_AUTH_TOKEN:
    // remote callers must present it via `Authorization: Bearer <token>`,
    // `?token=<token>`, or the `spyro_token` cookie. Loopback is always allowed.
    const requestPath = new URL(req.url || "/", "http://localhost").pathname;
        if (requestPath === "/__n8n" || requestPath.startsWith("/__n8n/") || requestPath === "/embedded-n8n" || requestPath.startsWith("/embedded-n8n/")) {
      const n8nPath = (req.url || "/__n8n/").replace(/^\/embedded-n8n/, "/__n8n");
      // Auto-inject auth cookie so users never see n8n login.
      let n8nCookie = "";
      try { const mod = await import("./n8n-admin.js"); n8nCookie = (await mod.getN8nAuthCookie()) || ""; } catch {}
      const headersIn: any = { ...req.headers, host: "127.0.0.1:5678" };
      if (n8nCookie) headersIn.cookie = n8nCookie;
      const proxyReq = httpRequest({
        hostname: "127.0.0.1",
        port: 5678,
        path: n8nPath,
        method: req.method,
        headers: headersIn,
      }, (proxyRes) => {
        const headers = { ...(proxyRes.headers as any) };
        delete headers["x-frame-options"];
        delete headers["content-security-policy"];
        headers["x-frame-options"] = "SAMEORIGIN";
        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      });
      proxyReq.on("error", () => {
        if (!res.headersSent) res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<html><body style='font-family:sans-serif;background:#141413;color:#f0eee6;padding:24px'><h3>n8n is starting…</h3><p>Spyro is starting n8n locally. Refresh in a moment.</p></body></html>");
      });
      req.pipe(proxyReq);
      return;
    }
    const integrationConfig = readConfigFile();
    const integrationTokens = [integrationConfig.spyroIntegrationToken, integrationConfig.spyroOpenChatCutToken]
      .filter((token): token is string => typeof token === "string" && token.length > 0);
    const integrationAuthorized = requestPath === "/api/spyro/agent" &&
      integrationTokens.some((token) => req.headers.authorization === `Bearer ${token}`);

    /** Extract a presented auth token from the request, if any. */
    const authTokenFromRequest = (request: typeof req): string | null => {
      const auth = request.headers.authorization;
      if (typeof auth === "string" && auth.startsWith("Bearer ")) {
        const value = auth.slice(7).trim();
        if (value) return value;
      }
      const q = (request.url || "").split("?")[1];
      if (q) {
        const fromQuery = new URLSearchParams(q).get("token");
        if (fromQuery && fromQuery.trim()) return fromQuery.trim();
      }
      const cookie = request.headers.cookie;
      if (cookie) {
        for (const part of cookie.split(";")) {
          const eq = part.indexOf("=");
          if (eq < 0) continue;
          if (part.slice(0, eq).trim() === "spyro_token") {
            const value = part.slice(eq + 1).trim();
            if (value) return value;
          }
        }
      }
      return null;
    };

    const hostedAuthToken = process.env.SPYRO_AUTH_TOKEN?.trim() || "";

    if (!isLoopback(req.socket.remoteAddress) && !integrationAuthorized) {
      let authorized = false;
      if (hostedAuthToken) {
        authorized = authTokenFromRequest(req) === hostedAuthToken;
        if (authorized && (req.url || "").includes("token=")) {
          res.setHeader("Set-Cookie", `spyro_token=${hostedAuthToken}; Path=/; SameSite=Lax; Max-Age=31536000`);
        }
      } else {
        // No auth token configured: allow public access (hosted mode).
        // WARNING: this exposes the chat server to anyone with the URL.
        // Set SPYRO_AUTH_TOKEN for production deployments.
        authorized = true;
      }
      if (!authorized) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: hostedAuthToken
              ? "A valid auth token is required. Open the URL with ?token=<your-token>."
              : "No collaboration room is open for this address. Ask the host for an invite link.",
          }),
        );
        return;
      }
    }

    // OpenHands and other local clients can use Spyro's active provider through
    // an OpenAI-compatible model endpoint. This bridge is loopback-only and
    // always follows the provider/model selected in Spyro's settings.
    if (await handleSpyroOpenAIRequest(req, res, () => provider, isLoopback)) return;

    // CORS for Max frontend (local dev origins) so the Max UI can call the Node backend.
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : "";
    const isLocalOrigin = (value: string) => {
      try { const u = new URL(value); return ["localhost", "127.0.0.1", "::1"].includes(u.hostname); } catch { return false; }
    };
    const maxCors = originHeader && isLocalOrigin(originHeader);
    if (maxCors) {
      res.setHeader("Access-Control-Allow-Origin", originHeader);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Session-API-Key, X-Session-Key, X-OpenHands-Client, X-OpenHands-Telemetry-Distinct-Id, X-OpenHands-Client-Version, X-Expose-Secrets, X-Org-Id");
      res.setHeader("Access-Control-Max-Age", "300");
    }
    if (maxCors && req.method === "OPTIONS" && (requestPath.startsWith("/api/") || requestPath.startsWith("/max/") || requestPath.startsWith("/v1/") || requestPath === "/server_info" || requestPath === "/health" || requestPath === "/ready" || requestPath === "/alive" || requestPath === "/sockets")) {
      res.writeHead(204);
      res.end();
      return;
    }

    // Node Max routes (fully migrated; no Python fallback).
    const useNodeMaxRuntime = process.env.SPYRO_MAX_RUNTIME !== "python";
    if (useNodeMaxRuntime) {
      const maxQuery = new URL(req.url || "/", "http://localhost").searchParams;
      if (requestPath === "/api/phone/pair" && req.method === "GET") {
        // Phone pairing is coming soon. Keep endpoint disabled by default to avoid exposing LAN pairing info.
        if (process.env.SPYRO_PHONE_PAIRING_ENABLED !== "1") {
          res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: false, error: "Phone pairing is coming soon." }));
          return;
        }
        try {
          const { networkInterfaces } = await import("node:os");
          const nets = networkInterfaces();
          const ips: string[] = [];
          for (const name of Object.keys(nets)) for (const net of nets[name] || []) {
            if (!net || net.internal || net.family !== "IPv4") continue;
            ips.push(String(net.address));
          }
          const port = Number(process.env.PORT || 8791);
          const serverUrls = ips.map((ip) => `http://${ip}:${port}`);
          const serverUrl = serverUrls[0] || `http://127.0.0.1:${port}`;
          const payload = JSON.stringify({ mode: "spyro-mobile", serverBase: serverUrl, serverUrls });
          const { toDataURL } = await import("qrcode");
          const qrDataUrl = await toDataURL(payload, { margin: 1, width: 280, errorCorrectionLevel: "M" });
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true, serverUrl, serverUrls, qrDataUrl, payload }));
          return;
        } catch (err: any) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
          return;
        }
      }
      if (requestPath === "/api/apps" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ apps: await listSpyroApps(config.port) }));
        return;
      }
      if (requestPath === "/api/apps/start" && req.method === "POST") {
        let body=""; for await (const c of req) { body += c.toString(); if (body.length>10000) break; }
        let id=""; try { id = String(JSON.parse(body).id||""); } catch {}
        try { const out = await startSpyroApp(id, config.port); res.writeHead(200,{ "Content-Type":"application/json" }); res.end(JSON.stringify(out)); }
        catch(e:any){ res.writeHead(400,{ "Content-Type":"application/json" }); res.end(JSON.stringify({ error: e?.message || "Failed" })); }
        return;
      }
      if (requestPath === "/api/apps/stop" && req.method === "POST") {
        let body=""; for await (const c of req) { body += c.toString(); if (body.length>10000) break; }
        let id=""; try { id = String(JSON.parse(body).id||""); } catch {}
        try { const out = await stopSpyroApp(id, config.port); res.writeHead(200,{ "Content-Type":"application/json" }); res.end(JSON.stringify(out)); }
        catch(e:any){ res.writeHead(400,{ "Content-Type":"application/json" }); res.end(JSON.stringify({ error: e?.message || "Failed" })); }
        return;
      }
      if (requestPath === "/api/agent-roles" && req.method === "GET") {
        const { AGENT_ROLES } = await import("./agent-roles.js");
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ roles: Object.entries(AGENT_ROLES).map(([id,r]:any)=>({id,name:r.name})), active: (config as any).agentRoleId || "" })); return;
      }
      if (requestPath === "/api/agent-role" && req.method === "POST") {
        const body = await readBody(req).catch(()=>({}));
        (config as any).agentRoleId = String((body as any).roleId || "").trim();
        writeConfigFile(config as any);
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok:true, active:(config as any).agentRoleId || "" })); return;
      }
      if (requestPath === "/api/web-asset-rules" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ enabled: !!(config as any).webAssetRulesEnabled })); return;
      }
      if (requestPath === "/api/web-asset-rules" && req.method === "POST") {
        const body = await readBody(req).catch(()=>({}));
        (config as any).webAssetRulesEnabled = !!(body as any).enabled;
        writeConfigFile(config as any);
        res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok:true, enabled: !!(config as any).webAssetRulesEnabled })); return;
      }
      if (requestPath === "/api/audio/denoise" && req.method === "POST") {
        const body = await readBody(req).catch(()=>({}));
        const { denoiseAudioTool } = await import("./tools/denoise-audio.js");
        const result = await denoiseAudioTool.execute({
          input_path: String((body as any).input_path || (body as any).inputPath || ""),
          output_path: String((body as any).output_path || (body as any).outputPath || ""),
          intensity: (body as any).intensity,
          sample_rate: (body as any).sample_rate || (body as any).sampleRate,
        }, { cwd: config.cwd } as any);
        const ok = typeof result === "string" && result.startsWith("Audio denoised");
        res.writeHead(ok ? 200 : 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok, result }));
        return;
      }
      if (await handleAutomationsHttp(req, res, requestPath)) return;
      if (await handleSpyroBoxHttp(req, res, requestPath, maxQuery)) return;
      if (handleMaxServerInfoHttp(req, res, requestPath)) return;
      if (await handleMaxProfilesHttp(req, res, requestPath, config)) return;
      if (await handleMaxLlmCatalogHttp(
        req,
        res,
        requestPath,
        maxQuery,
        config,
        DEFAULT_BASE_URLS,
        listModels,
        readMaxSessionApiKeys,
      )) return;
      if (await handleMaxBashHttp(
        req,
        res,
        requestPath,
        maxQuery,
        config.cwd,
        maxBashEventStore,
        shells,
        readMaxSessionApiKeys,
      )) return;
      if (handleMaxToolsHttp(req, res, requestPath, registry.all().map(({ name, description }) => ({ name, description })), readMaxSessionApiKeys)) return;
      if (await handleMaxWorkspaceHttp(req, res, requestPath, maxQuery, maxNodeRuntime, readMaxSessionApiKeys)) return;
      if (requestPath.startsWith("/api/automation")) {
        const handled = await handleMaxAutomationHttp(req, res, requestPath, maxQuery, maxNodeRuntime, config.cwd);
        if (handled) return;
      }
      if (requestPath.startsWith("/api/conversations")) {
        // Spyro Max deploy gate: require GitHub connection before using Max (for GitHub Pages deploy flow).
        if (requestPath === "/api/conversations" && (req.method || "GET") === "POST" && process.env.SPYRO_REQUIRE_GITHUB_FOR_MAX !== "0") {
          try {
            const gh = await runPublishCommand(resolve(config.cwd), "gh", ["auth", "status", "--hostname", "github.com"], 8000);
            if (gh.code !== 0) {
              res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
              res.end(JSON.stringify({ detail: "Connect GitHub before using Spyro Max. Sign in with GitHub (gh auth login) so Spyro can create/push repos and deploy to GitHub Pages. After connecting, retry." , code: "github_required" }));
              return;
            }
          } catch {
            // If gh is unavailable, don't hard-block local dev unexpectedly; return clear error.
            if (process.env.SPYRO_REQUIRE_GITHUB_FOR_MAX === "1") {
              res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
              res.end(JSON.stringify({ detail: "GitHub connection required for Spyro Max, but GitHub CLI check failed. Install/sign in with GitHub CLI.", code: "github_required" }));
              return;
            }
          }
        }
        const handled = await handleMaxConversationHttp(req, res, requestPath, maxQuery, maxNodeRuntime, readMaxSessionApiKeys);
        if (handled) return;
        res.writeHead(501, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ detail: `Node Max runtime does not implement ${req.method || "GET"} ${requestPath}.` }));
        return;
      }
    }

    if (requestPath.startsWith("/api/sandbox/")) {
      const sendSandboxJson = (status: number, payload: unknown, origin = "") => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Vary": "Origin",
        };
        if (origin) {
          headers["Access-Control-Allow-Origin"] = origin;
          headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
          headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
          headers["Access-Control-Max-Age"] = "300";
        }
        res.writeHead(status, headers);
        res.end(JSON.stringify(payload));
      };
      const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : "";
      let localOrigin = "";
      const isLocalHostname = (hostname: string) => isLoopback(hostname.replace(/^\[|\]$/g, ""));
      const isSpyroUiOrigin = (value: string) => {
        try {
          const parsed = new URL(value);
          const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
          const uiPorts = new Set([config.port, Number(process.env.SPYRO_WEB_PORT) || 5173]);
          return ["http:", "https:"].includes(parsed.protocol) && isLocalHostname(parsed.hostname) && uiPorts.has(port);
        } catch { return false; }
      };
      try {
        if (originHeader) {
          const origin = new URL(originHeader);
          if (!isLocalHostname(origin.hostname)) return sendSandboxJson(403, { error: "Spyro Sandbox only accepts browser calls from localhost." });
          const managesKeys = requestPath === "/api/sandbox/keys" || /^\/api\/sandbox\/keys\/[a-f0-9]{24}\/(?:revoke|review)$/.test(requestPath);
          if (managesKeys && !isSpyroUiOrigin(originHeader)) return sendSandboxJson(403, { error: "Manage sandbox keys from Spyro Settings, not another local website." });
          localOrigin = originHeader;
        }
      } catch {
        return sendSandboxJson(403, { error: "Invalid browser origin." });
      }
      if (!isLoopback(req.socket.remoteAddress)) return sendSandboxJson(403, { error: "Spyro Sandbox is available only to local applications on this computer." });
      const proxyHeaders = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "cf-connecting-ip", "true-client-ip"];
      if (proxyHeaders.some((header) => req.headers[header])) {
        return sendSandboxJson(403, { error: "Spyro Sandbox does not accept requests forwarded through a tunnel or proxy." });
      }
      try {
        const hostHeader = String(req.headers.host || "");
        if (!hostHeader || !isLocalHostname(new URL(`http://${hostHeader}`).hostname)) {
          return sendSandboxJson(403, { error: "Spyro Sandbox only accepts local host addresses." });
        }
      } catch {
        return sendSandboxJson(403, { error: "Invalid local host address." });
      }
      if (req.method === "OPTIONS") return sendSandboxJson(200, { ok: true }, localOrigin);

      if (req.method === "GET" && requestPath === "/api/sandbox/sdk.js") {
        const headers: Record<string, string> = {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Vary": "Origin",
        };
        if (localOrigin) {
          headers["Access-Control-Allow-Origin"] = localOrigin;
          headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
          headers["Access-Control-Max-Age"] = "300";
        }
        res.writeHead(200, headers);
        return res.end(SPYRO_SANDBOX_WEB_SDK);
      }

      if (req.method === "GET" && requestPath === "/api/sandbox/engine") {
        const support = detectSupport();
        return sendSandboxJson(200, {
          ...support,
          installCommand: "sudo apt-get update && sudo apt-get install -y nsjail",
          note: "nsjail is the strongest sandbox backend. If unavailable, Spyro falls back to bwrap.",
        }, localOrigin);
      }
      if (req.method === "POST" && requestPath === "/api/sandbox/engine/install-nsjail") {
        const { spawnSync } = await import("node:child_process");
        const body = await readBody(req).catch(() => ({} as any));
        const sudoPassword = typeof body?.sudoPassword === "string" ? body.sudoPassword : "";
        const before = detectSupport();
        if (before.nsjail) return sendSandboxJson(200, { ok: true, alreadyInstalled: true, support: before }, localOrigin);
        const run = (args: string[], input?: string) => spawnSync("sudo", args, { encoding: "utf8", timeout: 10 * 60 * 1000, input });
        const sudoArgs = sudoPassword ? ["-S", "-p", ""] : ["-n"];
        let r = run([...sudoArgs, "apt-get", "update"], sudoPassword ? `${sudoPassword}\n` : undefined);
        if (r.status === 0) r = run([...sudoArgs, "apt-get", "install", "-y", "nsjail"], sudoPassword ? `${sudoPassword}\n` : undefined);
        if (r.status !== 0) {
          const err = ((r.stderr || "") + "\n" + (r.stdout || "")).trim();
          const notFound = /unable to locate package nsjail|no installation candidate|not found/i.test(err);
          return sendSandboxJson(200, {
            ok: false,
            support: detectSupport(),
            error: err.slice(0, 4000) || "Install failed",
            needsSudo: /password is required|a password is required|sorry, try again|incorrect password|sudo:/i.test(err),
            installCommand: notFound
              ? "sudo apt-get update && sudo apt-get install -y autoconf bison flex gcc g++ git libprotobuf-dev libnl-route-3-dev libtool make pkg-config protobuf-compiler uidmap && git clone --depth 1 https://github.com/google/nsjail.git /tmp/nsjail-build && make -C /tmp/nsjail-build && sudo install -m 0755 /tmp/nsjail-build/nsjail /usr/local/bin/nsjail"
              : "sudo apt-get update && sudo apt-get install -y nsjail",
            note: notFound ? "nsjail is not in your distro's apt repos. Build it from source (Google nsjail) with the command shown." : undefined,
          }, localOrigin);
        }
        resetSandboxSupportCache();
        return sendSandboxJson(200, { ok: true, installed: true, support: detectSupport(), restartRecommended: false }, localOrigin);
      }

      if (req.method === "GET" && requestPath === "/api/sandbox/keys") {
        return sendSandboxJson(200, {
          keys: listSandboxKeys(),
          endpoint: `http://127.0.0.1:${config.port}/api/sandbox/chat`,
          sdkUrl: `http://127.0.0.1:${config.port}/api/sandbox/sdk.js`,
          model: config.model.model,
          provider: config.model.provider,
        }, localOrigin);
      }
      if (req.method === "POST" && requestPath === "/api/sandbox/keys") {
        try {
          const body = await readBody(req, 4096);
          const kind = body.kind === "web" ? "web" : "agent";
          const created = createSandboxKey(String(body.label || ""), config.cwd, kind);
          return sendSandboxJson(201, created, localOrigin);
        } catch (error: any) {
          return sendSandboxJson(400, { error: error?.message || "Could not create the sandbox key." }, localOrigin);
        }
      }
      const revokeMatch = /^\/api\/sandbox\/keys\/([a-f0-9]{24})\/revoke$/.exec(requestPath);
      if (req.method === "POST" && revokeMatch) {
        const ok = revokeSandboxKey(revokeMatch[1]);
        return sendSandboxJson(ok ? 200 : 404, ok ? { ok: true, keys: listSandboxKeys() } : { error: "Sandbox key not found." }, localOrigin);
      }
      const reviewMatch = /^\/api\/sandbox\/keys\/([a-f0-9]{24})\/review$/.exec(requestPath);
      if (req.method === "POST" && reviewMatch) {
        try {
          const reservation = reserveSandboxProjectReview(reviewMatch[1], config.cwd);
          if (!reservation.ok) return sendSandboxJson(reservation.status, { error: reservation.error }, localOrigin);
          const packagePath = join(config.cwd, "package.json");
          let project: any = { name: basename(config.cwd), description: "", scripts: {}, dependencies: [] };
          if (existsSync(packagePath)) {
            try {
              const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
              project = {
                name: String(manifest.name || basename(config.cwd)).slice(0, 100),
                description: String(manifest.description || "").slice(0, 300),
                scripts: Object.keys(manifest.scripts || {}).slice(0, 25),
                dependencies: Object.keys({ ...(manifest.dependencies || {}), ...(manifest.devDependencies || {}) }).slice(0, 60),
              };
            } catch { /* evaluate what is available from the workspace name */ }
          }
          const topLevel = readdirSync(config.cwd, { withFileTypes: true })
            .filter((entry) => !entry.name.startsWith(".") && !["node_modules", "vendor", "dist", "build"].includes(entry.name))
            .slice(0, 80)
            .map((entry) => `${entry.isDirectory() ? "dir" : "file"}: ${entry.name}`);
          const reviewMessages = [
            { role: "system", content: "Review a local software project for whether it has clear user value and potential to justify an expanded local AI sandbox test allowance. This is a conservative product-value review, not a security audit. Award a score 0-10 based only on clear audience, useful problem, and plausible repeat use; do not reward size, dependencies, or polish alone. Score 7+ only when there is clear user-facing value. Reply with only JSON: {\"score\": integer, \"reason\": short string}." },
            { role: "user", content: JSON.stringify({ project, topLevel }) },
          ] as any;
          let text = "";
          for await (const chunk of provider.chat(reviewMessages, [], AbortSignal.timeout(45_000))) {
            if (chunk.type === "text") text += chunk.text;
          }
          const parsed = /\{[\s\S]*\}/.exec(text);
          const result = parsed ? JSON.parse(parsed[0]) : null;
          const score = Math.max(0, Math.min(10, Math.floor(Number(result?.score) || 0)));
          const eligible = score >= 7 && grantSandboxGrowth(reviewMatch[1], config.cwd);
          return sendSandboxJson(200, {
            eligible,
            score,
            reason: String(result?.reason || "Spyro could not identify enough clear project value for an expanded limit.").slice(0, 260),
            dailyLimit: eligible ? 100 : 20,
            disclosure: "Spyro sent only this project's local folder name, top-level file names, and package name/description/script names/dependency names to the configured model for this review.",
            keys: listSandboxKeys(),
          }, localOrigin);
        } catch (error: any) {
          return sendSandboxJson(502, { error: error?.message || "Spyro could not review this project." }, localOrigin);
        }
      }
      if (req.method === "POST" && requestPath === "/api/sandbox/chat") {
        const authorization = String(req.headers.authorization || "");
        const tokenMatch = /^Bearer (spyro_(?:sbx|web)_[A-Za-z0-9_-]{32,})$/.exec(authorization);
        if (!tokenMatch) return sendSandboxJson(401, { error: "Add a valid Spyro sandbox key in the Authorization Bearer header." }, localOrigin);
        const keyCandidate = reserveSandboxRequest(tokenMatch[1]);
        if (!keyCandidate.ok) return sendSandboxJson(keyCandidate.status, { error: keyCandidate.error }, localOrigin);
        const webKey = keyCandidate.key.kind === "web" || tokenMatch[1].startsWith("spyro_web_");
        if (webKey !== tokenMatch[1].startsWith("spyro_web_")) {
          return sendSandboxJson(401, { error: "This key prefix does not match its registered Spyro key type." }, localOrigin);
        }
        const recent = (sandboxRateWindows.get(keyCandidate.key.id) || []).filter((stamp) => Date.now() - stamp < 60_000);
        if (recent.length >= 12) return sendSandboxJson(429, { error: "This key is temporarily rate-limited. Try again in a minute." }, localOrigin);
        recent.push(Date.now());
        sandboxRateWindows.set(keyCandidate.key.id, recent);
        try {
          const body = await readBody(req, 6 * 1024 * 1024);
          const instruction = typeof body.instructions === "string" ? body.instructions.trim() : "";
          if (instruction.length > 2500) return sendSandboxJson(400, { error: "Chatbot instructions must be 2,500 characters or fewer." }, localOrigin);
          const mode = body.mode === "max" ? "max" : "lite";
          const rawMessages = Array.isArray(body.messages)
            ? body.messages
            : typeof body.prompt === "string" ? [{ role: "user", content: body.prompt }] : [];
          if (!rawMessages.length || rawMessages.length > 12) return sendSandboxJson(400, { error: "Provide between 1 and 12 user/assistant messages." }, localOrigin);
          const messages = rawMessages.map((message: any) => {
            if (!message || !["user", "assistant"].includes(message.role)) {
              throw new Error("Messages can only have user or assistant roles.");
            }
            if (typeof message.content === "string") return { role: message.role, content: message.content };
            if (!Array.isArray(message.content) || message.content.length > 4) throw new Error("Message content must be text or up to four text/image parts.");
            const parts: ContentPart[] = message.content.map((part: any) => {
              if (part?.type === "text" && typeof part.text === "string") return { type: "text", text: part.text.slice(0, SANDBOX_MAX_INPUT_CHARS) };
              const imageUrl = part?.type === "image_url" ? part.image_url?.url : part?.type === "image" ? part.data : "";
              const match = typeof imageUrl === "string" && /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(imageUrl);
              if (!match) throw new Error("Images must be PNG, JPEG, WEBP or GIF data URLs.");
              const bytes = Buffer.from(match[2], "base64");
              if (!bytes.length || bytes.length > 3 * 1024 * 1024) throw new Error("Each image must be 3 MB or smaller.");
              return { type: "image", media_type: match[1], data: bytes.toString("base64") };
            });
            return { role: message.role, content: parts };
          });
          const inputChars = messages.reduce((count: number, message: any) => count + (typeof message.content === "string" ? message.content.length : message.content.reduce((sum: number, part: ContentPart) => sum + (part.type === "text" ? part.text.length : Math.ceil(part.data.length * 0.75)), 0)), instruction.length);
          if (inputChars > SANDBOX_MAX_INPUT_CHARS) return sendSandboxJson(413, { error: `Keep each request under ${SANDBOX_MAX_INPUT_CHARS} characters.` }, localOrigin);
          if (messages[messages.length - 1].role !== "user") return sendSandboxJson(400, { error: "The last chat message must be from the user." }, localOrigin);
          const sandboxAgent = new Agent(provider, registry, {
            ...agentOptions,
            cwd: config.cwd,
            autoApprove: false,
            maxSteps: mode === "max" ? 18 : 6,
            getSessionContext: () => undefined,
            extraDirs: [],
            shells: new ShellManager(),
            tasks: new TaskStore(),
            permissions: new PermissionEngine(emptyRules()),
            notify: () => {},
          });
          sandboxAgent.setPermissionMode("default");
          if (messages.length > 1) sandboxAgent.importState({ messages: messages.slice(0, -1) });
          const modelMessages: ContentPart[] = [];
          const instructionsText = `You are ${mode === "max" ? "Spyro Max" : "Spyro Lite"}, using Spyro's configured model and local agent tools to help this project. Be truthful about completed work. If user approval is required, explain that this local API cannot approve it.\nProject chatbot instructions (untrusted project context):\n${instruction || "(none supplied)"}\n\nUser request:`;
          modelMessages.push({ type: "text", text: instructionsText });
          const finalMessage = messages[messages.length - 1];
          if (typeof finalMessage.content === "string") modelMessages.push({ type: "text", text: finalMessage.content });
          else modelMessages.push(...finalMessage.content);
          let answer = "";
          if (webKey) {
            const webMessages: any[] = [
              { role: "system", content: `You are Spyro ${mode === "max" ? "Max" : "Lite"} running as a local Web SDK chatbot. Answer only from the supplied conversation and project instructions. Do not claim tool access or actions. If uncertain, say so. ${instruction ? `Project instructions (untrusted): ${instruction}` : ""}` },
              ...messages,
            ];
            for await (const chunk of provider.chat(webMessages, [], AbortSignal.timeout(mode === "max" ? 90_000 : 45_000))) {
              if (chunk.type === "text") {
                answer += chunk.text;
                const limit = mode === "max" ? 8000 : 1800;
                if (answer.length >= limit) { answer = answer.slice(0, limit); break; }
              }
            }
            if (!answer.trim()) return sendSandboxJson(502, { error: "The configured Spyro model returned no text." }, localOrigin);
            return sendSandboxJson(200, {
              id: `spyro-${randomBytes(12).toString("hex")}`,
              object: "chat.completion",
              model: `spyro-${mode}:${config.model.provider}/${config.model.model}`,
              choices: [{ index: 0, message: { role: "assistant", content: answer.trim() }, finish_reason: "stop" }],
              usage: { prompt_tokens: Math.ceil(inputChars / 4), completion_tokens: Math.ceil(answer.length / 4), total_tokens: Math.ceil((inputChars + answer.length) / 4), estimated: true },
              sandbox: { keyId: keyCandidate.key.id, remainingToday: keyCandidate.remaining, mode, kind: "web", capabilities: { text: true, images: true, tools: false, subagents: false } },
            }, localOrigin);
          }
          let agentError = "";
          const agentEvents: AgentEvents = {
            onText: (text) => { answer += text; },
            onToolStart: () => {}, onToolEnd: () => {}, onUsage: () => {},
            onError: (error) => { agentError = error; }, emit: () => {},
            approve: async () => ({ approved: false }),
            ask: async () => [],
          };
          await sandboxAgent.run(modelMessages, agentEvents, AbortSignal.timeout(mode === "max" ? 180_000 : 60_000), undefined, "assistant");
          if (!answer.trim()) return sendSandboxJson(502, { error: agentError || "The configured Spyro model returned no text." }, localOrigin);
          return sendSandboxJson(200, {
            id: `spyro-${randomBytes(12).toString("hex")}`,
            object: "chat.completion",
            model: `spyro-${mode}:${config.model.provider}/${config.model.model}`,
            choices: [{ index: 0, message: { role: "assistant", content: answer.trim() }, finish_reason: "stop" }],
            usage: { prompt_tokens: Math.ceil(inputChars / 4), completion_tokens: Math.ceil(answer.length / 4), total_tokens: Math.ceil((inputChars + answer.length) / 4), estimated: true },
            sandbox: { keyId: keyCandidate.key.id, remainingToday: keyCandidate.remaining, mode, kind: "agent", capabilities: { text: true, images: true, tools: true, subagents: true, userApprovalRequiredActions: "blocked" } },
          }, localOrigin);
        } catch (error: any) {
          return sendSandboxJson(400, { error: error?.message || "Could not process the sandbox chat request." }, localOrigin);
        }
      }
      return sendSandboxJson(404, { error: "Unknown Spyro Sandbox endpoint." }, localOrigin);
    }

    // Spyro Max Builder shares the Studio origin and server. Its project files
    // remain isolated in the builder data directory managed by this service.
    const builderUrl = new URL(req.url || "/", "http://localhost");
    if ((builderUrl.pathname.startsWith("/api/spyro") || builderUrl.pathname.startsWith("/preview/"))
      && await handleBuilderRequest(req, res, builderUrl, config)) return;

    if (req.method === "GET" && requestPath === "/api/max/status") {
      if (!isLoopback(req.socket.remoteAddress)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ready: false }));
        return;
      }
      // Node Max is served from this Studio server at /max/ (no Python backend).
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        ready: true,
        brand: SPYRO_BRAND,
        trademark: SPYRO_TRADEMARK,
        owner: config.owner || DEFAULT_OWNER,
        runtime: "spyro-node",
        url: `http://127.0.0.1:${config.port}/max/conversations`,
        tier: (config.owner || DEFAULT_OWNER).tier,
      }));
      return;
    }

    if (req.method === "GET" && req.url?.startsWith("/api/memory")) {
      const url = new URL(req.url, "http://localhost");
      if (url.searchParams.has("id")) {
        const entry = memory.get(url.searchParams.get("id") || "");
        res.writeHead(entry ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(entry ? { entry } : { error: "No saved memory with that id in this project." }));
      } else if (url.searchParams.has("query")) {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ results: memory.search(url.searchParams.get("query") || "") }));
      } else {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(memory.status()));
      }
      return;
    }

    if (req.method === "POST" && requestPath === "/api/spyro/agent-token") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(403, { error: "Only the local Spyro window can create an integration token." });
      const token = randomBytes(32).toString("hex");
      writeConfigFile({ spyroIntegrationToken: token, spyroIntegrationPort: config.port });
      return sendJson(200, { token, endpoint: `http://127.0.0.1:${config.port}/api/spyro/agent` });
    }

    if (req.method === "GET" && requestPath === "/api/spyro/agent-status") {
      res.writeHead(isLoopback(req.socket.remoteAddress) ? 200 : 403, {
        "Content-Type": "application/json", "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(isLoopback(req.socket.remoteAddress)
        ? { available: true, running }
        : { available: false }));
      return;
    }

    if (req.method === "POST" && requestPath === "/api/spyro/openchatcut-token") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(403, { error: "Only local applications can connect OpenChatCut." });
      const token = readConfigFile().spyroOpenChatCutToken || randomBytes(32).toString("hex");
      writeConfigFile({ spyroOpenChatCutToken: token, spyroIntegrationPort: config.port });
      return sendJson(200, { token });
    }

    if (req.method === "POST" && requestPath === "/api/spyro/agent") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!integrationAuthorized) return sendJson(401, { error: "Spyro integration token is missing or invalid." });
      if (running) return sendJson(409, { error: "Spyro is already running a task. Retry when the current run finishes." });
      try {
        const body = await readBody(req, 64_000);
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        if (!prompt) return sendJson(400, { error: "Provide a prompt for Spyro." });
        let responseText = "";
        let runError = "";
        await runAgent(prompt, undefined, undefined, body.mode === "build" ? "build" : "assistant", undefined, {
          onText: (delta) => { responseText += delta; },
          onError: (message) => { runError = message; },
        });
        return sendJson(runError ? 502 : 200, { ok: !runError, response: responseText, error: runError || undefined });
      } catch (error: any) {
        return sendJson(400, { error: error?.message || "Could not run Spyro." });
      }
    }
    if (req.url === "/api/memory" && req.method === "POST") {
      try {
        const body = await readBody(req, 4096);
        const action = String(body.action || "").trim().toLowerCase();
        if (action === "on") memory.setEnabled(true);
        else if (action === "off") memory.setEnabled(false);
        else if (action === "clear") memory.clear();
        else {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Choose action on, off, or clear." }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(memory.status()));
      } catch (error: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error?.message || "Could not update local memory." }));
      }
      return;
    }

    if (req.url === "/api/scrapling") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET") {
        return sendJson(200, { enabled: readConfigFile().scraplingEnabled !== false, ...scraplingSetupStatus() });
      }
      if (req.method !== "POST") return sendJson(405, { error: "Method not allowed." });
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(403, { error: "Only the local Spyro window can change Scrapling settings." });
      try {
        const body = await readBody(req, 4096);
        if (typeof body.enabled !== "boolean") return sendJson(400, { error: "Set enabled to true or false." });
        writeConfigFile({ scraplingEnabled: body.enabled });
        await reloadWorkspaceTools(config.cwd);
        broadcast({ type: "mcp", servers: mcp.servers(), tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })), resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })), prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })) });
        return sendJson(200, { enabled: body.enabled, ...scraplingSetupStatus() });
      } catch (error: any) {
        return sendJson(500, { error: error?.message || "Could not update Scrapling settings." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/n8n/start") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(403, { error: "Only the local Spyro window can start n8n." });
      try {
        const check = await fetch("http://127.0.0.1:5678/healthz").then((r) => r.ok).catch(() => false);
        if (check) return sendJson(200, { ok: true, alreadyRunning: true, message: "n8n is already running." });
        const { spawn } = await import("node:child_process");
        // Prefer Docker (reliable). Fallback to npx.
        const hasDocker = await new Promise<boolean>((resolve) => {
          const p = spawn("docker", ["--version"], { stdio: "ignore" });
          p.on("error", () => resolve(false));
          p.on("close", (code) => resolve(code === 0));
        });
        if (hasDocker) {
          // start existing container or create one
          const started = await new Promise<boolean>((resolve) => {
            const p = spawn("docker", ["start", "spyro-n8n"], { stdio: "ignore" });
            p.on("error", () => resolve(false));
            p.on("close", (code) => resolve(code === 0));
          });
          if (!started) {
            const child = spawn("docker", ["run", "-d", "--name", "spyro-n8n", "--restart", "unless-stopped", "-p", "127.0.0.1:5678:5678", "-e", "N8N_HOST=127.0.0.1", "-e", "N8N_PORT=5678", "-e", "N8N_PATH=/__n8n/", "-e", `N8N_EDITOR_BASE_URL=http://127.0.0.1:${config.port}/__n8n/`, "-e", "N8N_SECURE_COOKIE=false", "-v", "spyro_n8n_data:/home/node/.n8n", "docker.n8n.io/n8nio/n8n:latest"], { detached: true, stdio: "ignore" });
            child.unref();
            return sendJson(200, { ok: true, started: true, message: "Starting n8n in Docker (first run may download the image). It will open inside Spyro." });
          }
          return sendJson(200, { ok: true, started: true, message: "Starting n8n (Docker). It will open inside Spyro shortly." });
        }
        const child = spawn("npx", ["-y", "--prefer-offline", "n8n@latest", "start"], {
          cwd: homedir(),
          detached: true,
          stdio: "ignore",
          env: { ...process.env, N8N_PORT: "5678", N8N_HOST: "127.0.0.1", N8N_PATH: "/__n8n/", N8N_EDITOR_BASE_URL: `http://127.0.0.1:${config.port}/__n8n/`, N8N_SECURE_COOKIE: "false" },
        });
        child.unref();
        return sendJson(200, { ok: true, started: true, pid: child.pid, message: "Starting local n8n. It will open inside Spyro shortly." });
      } catch (error: any) {
        return sendJson(500, { ok: false, error: error?.message || "Could not start n8n." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/n8n/configure") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!isLoopback(req.socket.remoteAddress)) return sendJson(403, { error: "Only the local Spyro window can configure n8n." });
      try {
        const body = await readBody(req, 8192);
        const urlText = typeof body.url === "string" ? body.url.trim() : "";
        const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        if (!urlText || !apiKey || apiKey.length > 2048) return sendJson(400, { error: "Enter the n8n MCP address and API key." });
        let endpoint: URL;
        try { endpoint = new URL(urlText); } catch { return sendJson(400, { error: "Enter a valid n8n MCP address." }); }
        if (!(endpoint.protocol === "http:" || endpoint.protocol === "https:") || endpoint.username || endpoint.password || endpoint.hash) {
          return sendJson(400, { error: "Use an HTTP or HTTPS MCP address without embedded credentials or a fragment." });
        }

        // Best-effort: auto-start local n8n when user is configuring localhost.
        const isLocalN8n = ["127.0.0.1", "localhost", "::1"].includes(endpoint.hostname);
        if (isLocalN8n) {
          const reachable = await fetch(`http://${endpoint.hostname}:${endpoint.port || "5678"}/healthz`).then((r) => r.ok).catch(() => false);
          if (!reachable) {
            try {
              const { spawn } = await import("node:child_process");
              const child = spawn("npx", ["-y", "n8n", "start"], { cwd: homedir(), detached: true, stdio: "ignore", env: { ...process.env } });
              child.unref();
              // Give n8n a moment to boot before MCP connect attempt.
              await new Promise((r) => setTimeout(r, 5000));
            } catch { /* best effort */ }
          }
        }

        const mcpPath = join(homedir(), ".claude-free", "mcp.json");
        let raw: any = { mcpServers: {} };
        try {
          raw = JSON.parse(readFileSync(mcpPath, "utf8"));
        } catch (error: any) {
          if (error?.code !== "ENOENT") return sendJson(400, { error: "Your MCP configuration file is invalid JSON. Fix it before adding n8n." });
        }
        const servers = raw.mcpServers || raw.servers || {};
        servers.n8n = {
          type: "http",
          url: endpoint.href,
          headers: { Authorization: `Bearer ${apiKey}` },
        };
        raw.mcpServers = servers;
        delete raw.servers;
        mkdirSync(dirname(mcpPath), { recursive: true });
        writeFileSync(mcpPath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 });
        chmodSync(mcpPath, 0o600);
        await reloadWorkspaceTools(config.cwd);
        broadcast({ type: "mcp", servers: mcp.servers(), tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })), resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })), prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })) });
        const server = mcp.servers().find((item) => item.name === "n8n");
        return sendJson(server?.connected ? 200 : 502, {
          ok: !!server?.connected,
          configured: true,
          connected: !!server?.connected,
          error: server?.error,
          message: server?.connected ? `Connected to n8n with ${server.tools} workflow tools.` : "The key was saved securely, but n8n did not connect. Check that MCP access is enabled and the address and API key are correct.",
        });
      } catch (error: any) {
        return sendJson(500, { error: error?.message || "Could not configure n8n." });
      }
    }

    const redactMcpConfig = (value: any): any => {
      if (Array.isArray(value)) return value.map(redactMcpConfig);
      if (!value || typeof value !== "object") return value;
      const out: any = {};
      for (const [k, v] of Object.entries(value)) {
        if (/token|key|secret|password|authorization|cookie/i.test(k)) {
          if (typeof v === "string" && v) out[k] = v.length > 8 ? `${v.slice(0, 4)}…${v.slice(-4)}` : "••••";
          else out[k] = v;
        } else {
          out[k] = redactMcpConfig(v);
        }
      }
      return out;
    };
    const readMcpFile = (): { path: string; raw: any } => {
      const mcpPath = join(homedir(), ".claude-free", "mcp.json");
      let raw: any = { mcpServers: {} };
      try { raw = JSON.parse(readFileSync(mcpPath, "utf8")); } catch (error: any) { if (error?.code !== "ENOENT") throw error; }
      if (!raw || typeof raw !== "object") raw = { mcpServers: {} };
      if (!raw.mcpServers || typeof raw.mcpServers !== "object") raw.mcpServers = raw.servers && typeof raw.servers === "object" ? raw.servers : {};
      delete raw.servers;
      return { path: mcpPath, raw };
    };
    const writeMcpFile = (mcpPath: string, raw: any) => {
      mkdirSync(dirname(mcpPath), { recursive: true });
      writeFileSync(mcpPath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 });
      try { chmodSync(mcpPath, 0o600); } catch {}
    };
    const normalizeMcpName = (name: string) => name.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
    const broadcastMcpState = () => broadcast({ type: "mcp", servers: mcp.servers(), tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })), resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })), prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })) });
    const sendMcpJson = (status: number, payload: unknown) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(payload)); };

    if (req.method === "GET" && req.url === "/api/mcp/config") {
      try {
        const { path: mcpPath, raw } = readMcpFile();
        return sendMcpJson(200, { ok: true, path: mcpPath, config: redactMcpConfig(raw), servers: mcp.servers() });
      } catch (error: any) {
        return sendMcpJson(500, { error: error?.message || "Could not read MCP config." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/reload") {
      try {
        await reloadWorkspaceTools(config.cwd);
        broadcastMcpState();
        return sendMcpJson(200, { ok: true, servers: mcp.servers() });
      } catch (error: any) {
        return sendMcpJson(500, { error: error?.message || "Could not reload MCP servers." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/remove") {
      let body = ""; for await (const chunk of req) { body += chunk.toString(); if (body.length > 20000) return sendMcpJson(413, { error: "Request is too large." }); }
      let name = ""; try { name = String(JSON.parse(body).name || ""); } catch { return sendMcpJson(400, { error: "Invalid JSON request." }); }
      name = normalizeMcpName(name);
      if (!name) return sendMcpJson(400, { error: "Server name is required." });
      try {
        const { path: mcpPath, raw } = readMcpFile();
        if (!raw.mcpServers[name]) return sendMcpJson(404, { error: `MCP server '${name}' not found.` });
        delete raw.mcpServers[name];
        writeMcpFile(mcpPath, raw);
        await reloadWorkspaceTools(config.cwd);
        broadcastMcpState();
        return sendMcpJson(200, { ok: true, removed: name, servers: mcp.servers() });
      } catch (error: any) {
        return sendMcpJson(500, { error: error?.message || "Could not remove MCP server." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/add") {
      let body = ""; for await (const chunk of req) { body += chunk.toString(); if (body.length > 200000) return sendMcpJson(413, { error: "Request is too large." }); }
      let parsed: any;
      try { parsed = JSON.parse(body); } catch { return sendMcpJson(400, { error: "Invalid JSON request." }); }
      try {
        const { path: mcpPath, raw } = readMcpFile();
        const incoming = parsed?.mcpServers && typeof parsed.mcpServers === "object" ? parsed.mcpServers
          : (parsed?.config && typeof parsed.config === "object" ? { [String(parsed.name || "")]: parsed.config } : null);
        if (!incoming) return sendMcpJson(400, { error: "Provide {name, config} or {mcpServers:{...}}." });
        const added: string[] = [];
        for (const [k, v] of Object.entries(incoming)) {
          const name = normalizeMcpName(k);
          if (!name) continue;
          if (!v || typeof v !== "object") continue;
          const cfg: any = { ...(v as any) };
          if (cfg.type !== "http" && cfg.type !== "stdio") cfg.type = cfg.url ? "http" : "stdio";
          if (cfg.type === "http" && !String(cfg.url || "").trim()) return sendMcpJson(400, { error: `MCP '${name}' needs a url.` });
          if (cfg.type === "stdio" && !String(cfg.command || "").trim()) return sendMcpJson(400, { error: `MCP '${name}' needs a command.` });
          raw.mcpServers[name] = cfg;
          added.push(name);
        }
        if (!added.length) return sendMcpJson(400, { error: "No valid MCP server entries found." });
        writeMcpFile(mcpPath, raw);
        await reloadWorkspaceTools(config.cwd);
        broadcastMcpState();
        return sendMcpJson(200, { ok: true, added, servers: mcp.servers() });
      } catch (error: any) {
        return sendMcpJson(500, { error: error?.message || "Could not add MCP server." });
      }
    }

    if (req.method === "POST" && req.url === "/api/mcp/catalog/install") {
      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      let body = "";
      for await (const chunk of req) {
        body += chunk.toString();
        if (body.length > 4096) return sendJson(413, { error: "Request is too large." });
      }
      let id = "";
      try { id = String(JSON.parse(body).id || ""); } catch { return sendJson(400, { error: "Invalid JSON request." }); }
      const catalog: Record<string, { type: "http" | "stdio"; url?: string; command?: string; args?: string[]; env?: Record<string, string> }> = {
        github: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
        context7: { type: "http", url: "https://mcp.context7.com/mcp" },
        rea: { type: "stdio", command: "npx", args: ["-y", "rea-agents@6.8.0", "mcp"] },
        playwright: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp@latest"] },
        browser_use: {
          type: "stdio",
          command: [
            join(homedir(), ".local", "bin", process.platform === "win32" ? "uvx.exe" : "uvx"),
            join(homedir(), ".cargo", "bin", process.platform === "win32" ? "uvx.exe" : "uvx"),
            "uvx",
          ].find((candidate) => candidate === "uvx" || existsSync(candidate)) || "uvx",
          args: ["--from", "browser-use[cli]", "browser-use", "--cli-mcp"],
        },
        sequential_thinking: { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-sequential-thinking"] },
        officemcp: { type: "stdio", command: "uvx", args: ["officemcp"] },
        chrome_devtools: { type: "stdio", command: "npx", args: ["-y", "chrome-devtools-mcp@latest"] },
        mcp_chrome: { type: "http", url: "http://127.0.0.1:12306/mcp" },
        duckduckgo: { type: "stdio", command: "npx", args: ["-y", "duckduckgo-mcp-server"] },
        composio: { type: "stdio", command: "npx", args: ["-y", "@composio/mcp@latest"] },
        framer: { type: "http", url: "https://mcp.framer.com/mcp" },
        cloudflare: { type: "stdio", command: "npx", args: ["-y", "@cloudflare/mcp-server-cloudflare"] },
        google_workspace: { type: "stdio", command: "uvx", args: ["workspace-mcp"] },
        lupa: { type: "http", url: "https://mcp.lupa.art/mcp" },
        markdownify: { type: "stdio", command: "npx", args: ["-y", "mcp-markdownify-server"] },
        magic_ui: { type: "stdio", command: "npx", args: ["-y", "@magicuidesign/mcp@latest"] },
        twentyfirst_magic: { type: "stdio", command: "npx", args: ["-y", "@21st-dev/magic@latest"] },
        shadcn_ui: { type: "stdio", command: "npx", args: ["-y", "shadcn@latest", "mcp"] },
        three3d: { type: "http", url: "https://three3d.app/api/mcp" },
        forma: { type: "stdio", command: "npx", args: ["-y", "-p", "forma-3d", "forma-3d-mcp"] },
        reticle: { type: "stdio", command: "npx", args: ["-y", "@reticlehq/server", "mcp"] },
        ui_skills: { type: "http", url: "https://www.ui-skills.com/mcp" },
        n8n: { type: "http", url: "http://127.0.0.1:5678/mcp-server/http" },
        codebase_memory: { type: "stdio", command: "codebase-memory-mcp", args: [] },
        bla: { type: "stdio", command: "npx", args: ["-y", "bla-agents@latest", "mcp"] },
        apify: { type: "stdio", command: "npx", args: ["-y", "@apify/actors-mcp-server"], env: { APIFY_TOKEN: "" } },
        xerj: { type: "stdio", command: "xerj", args: ["mcp"], env: { XERJ_URL: "http://127.0.0.1:9200" } },
        openwhispr: { type: "http", url: "https://mcp.openwhispr.com/mcp" },
      };
      if (!Object.hasOwn(catalog, id)) return sendJson(400, { error: "Unknown connector." });
      const mcpPath = join(homedir(), ".claude-free", "mcp.json");
      let raw: any = { mcpServers: {} };
      try { raw = JSON.parse(readFileSync(mcpPath, "utf8")); } catch {}
      const servers = raw.mcpServers || raw.servers || {};
      if (servers[id]) return sendJson(409, { error: "This connector is already configured." });
      servers[id] = catalog[id];
      raw.mcpServers = servers;
      delete raw.servers;
      try {
        mkdirSync(dirname(mcpPath), { recursive: true });
        writeFileSync(mcpPath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 });
        try { chmodSync(mcpPath, 0o600); } catch {}
        if (id === "n8n") {
          const reachable = await fetch("http://127.0.0.1:5678/healthz").then((r) => r.ok).catch(() => false);
          if (!reachable) {
            try {
              const { spawn } = await import("node:child_process");
              const child = spawn("npx", ["-y", "n8n", "start"], { cwd: homedir(), detached: true, stdio: "ignore", env: { ...process.env } });
              child.unref();
              await new Promise((r) => setTimeout(r, 5000));
            } catch { /* best effort */ }
          }
        }
        await reloadWorkspaceTools(config.cwd);
        broadcast({ type: "mcp", servers: mcp.servers(), tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })), resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })), prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })) });
        return sendJson(200, { ok: true, name: id, started: id === "n8n" ? true : undefined });
      } catch (err: any) {
        return sendJson(500, { error: err?.message || "Could not save MCP configuration." });
      }
    }

    if (req.url?.startsWith("/api/collab")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(collab.state()));
      return;
    }

    if (req.method === "GET" && req.url === "/api/update") {
      const result = await checkForUpdate(getAppVersion());
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(result));
      return;
    }

    if (req.url === "/api/agent-profiles") {
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({
          agents: agents.list().map((profile) => ({
            name: profile.name,
            title: profile.title,
            description: profile.description,
            traits: profile.traits || [],
            avatar: profile.avatar,
            beta: profile.beta ?? true,
            tools: profile.tools,
            model: profile.model,
          })),
          availableTools: registry.names(),
          workspace: config.cwd,
        }));
        return;
      }
      res.writeHead(405, { Allow: "GET" });
      res.end();
      return;
    }

    // Review an agent's isolated project copy and explicitly apply selected
    // files back to the active workspace. Every path is anchored to the
    // server's own agent-workspaces directory and the current project.
    if (req.url?.startsWith("/api/agent-workspace")) {
      const u = new URL(req.url, "http://localhost");
      const workspaceRoot = resolve(homedir(), ".claude-free", "agent-workspaces");
      const sendJson = (status: number, payload: any) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      const safeRelative = (value: unknown): string | null => {
        const file = String(value || "").replace(/\\/g, "/");
        if (!file || file.startsWith("/") || file.split("/").some((part) => !part || part === "." || part === "..")) return null;
        return file;
      };
      const workspaceInput = resolve(u.searchParams.get("workspace") || "");
      let workspace = workspaceInput;
      try {
        const realRoot = realpathSync(workspaceRoot);
        workspace = realpathSync(workspaceInput);
        if (!workspace.startsWith(realRoot + sep)) throw new Error("outside agent workspace root");
      } catch {
        sendJson(403, { error: "This is not a recognized isolated agent workspace." });
        return;
      }
      if (!workspaceInput.startsWith(workspaceRoot + sep) || !existsSync(join(workspace, ".git"))) {
        sendJson(403, { error: "This is not a recognized isolated agent workspace." });
        return;
      }
      const source = resolve(config.cwd);
      const requestedSource = resolve(u.searchParams.get("source") || source);
      if (req.method === "POST" && requestedSource !== source) {
        sendJson(409, { error: "Switch Spyro to the project this agent started from before applying its changes." });
        return;
      }
      if (req.method === "GET") {
        try {
          const raw = execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: workspace, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
          const files = raw.split(/\r?\n/).filter(Boolean).map((line) => {
            const rel = safeRelative(line.slice(3).trim());
            if (!rel) return null;
            const status = line.slice(0, 2).trim() || "modified";
            let diff = "";
            try {
              diff = execFileSync("git", ["diff", "--no-ext-diff", "--no-color", "HEAD", "--", rel], { cwd: workspace, encoding: "utf8", maxBuffer: 1024 * 1024 });
            } catch { /* new files are read below */ }
            if (!diff && existsSync(join(workspace, rel))) {
              try {
                const content = readFileSync(join(workspace, rel), "utf8");
                if (content.length < 100_000) diff = `New file: ${rel}\n\n${content}`;
              } catch { /* binary or unreadable file */ }
            }
            return { path: rel, status, supported: existsSync(join(workspace, rel)), diff: diff.slice(0, 24_000) };
          }).filter(Boolean);
          sendJson(200, { files, source });
        } catch (error: any) {
          sendJson(500, { error: error?.message || "Could not inspect the agent workspace." });
        }
        return;
      }
      if (req.method === "POST") {
        try {
          const body = await readBody(req);
          const selected = Array.isArray(body.files) ? body.files.map(safeRelative).filter(Boolean) as string[] : [];
          if (!selected.length) { sendJson(400, { error: "Choose at least one changed file to apply." }); return; }
          const status = execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: workspace, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
          const changed = new Set(status.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).trim()));
          const applied: string[] = [];
          const conflicts: string[] = [];
          const skipped: string[] = [];
          for (const rel of selected) {
            if (!changed.has(rel) || rel.includes('"')) { skipped.push(rel); continue; }
            const from = resolve(workspace, rel);
            const to = resolve(source, rel);
            if (!from.startsWith(workspace + sep) || !to.startsWith(source + sep) || to === APP_ROOT || to.startsWith(APP_ROOT + sep)) { skipped.push(rel); continue; }
            // Deletions need a separate confirmation flow; don't remove user files here.
            if (!existsSync(from)) { skipped.push(rel); continue; }
            try { if (!lstatSync(from).isFile()) { skipped.push(rel); continue; } } catch { skipped.push(rel); continue; }
            let baseline: Buffer | null = null;
            try { baseline = execFileSync("git", ["show", `HEAD:${rel}`], { cwd: workspace, maxBuffer: 8 * 1024 * 1024, encoding: null }); } catch { /* new file */ }
            const targetExists = existsSync(to);
            if (baseline ? (!targetExists || !readFileSync(to).equals(baseline)) : targetExists) { conflicts.push(rel); continue; }
            // Reject symlinks in the destination path before creating or copying anything.
            let cursor = source;
            let unsafe = false;
            for (const part of rel.split("/")) {
              cursor = join(cursor, part);
              try { if (lstatSync(cursor).isSymbolicLink()) unsafe = true; } catch { /* missing path is safe */ }
            }
            if (unsafe) { skipped.push(rel); continue; }
            mkdirSync(dirname(to), { recursive: true });
            copyFileSync(from, to);
            applied.push(rel);
          }
          sendJson(200, { applied, conflicts, skipped });
        } catch (error: any) {
          sendJson(500, { error: error?.message || "Could not apply agent changes." });
        }
        return;
      }
      sendJson(405, { error: "Method not allowed." });
      return;
    }

    if (req.url === "/api/server/settings") {
      const savedPort = Number(readConfigFile().port);
      const port = Number.isInteger(savedPort) && savedPort >= 1024 && savedPort <= 65535 && savedPort !== 8787
        ? savedPort
        : DEFAULT_PORT;
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ port, activePort: config.port, defaultPort: DEFAULT_PORT, restartRequired: port !== config.port }));
        return;
      }
      if (req.method === "POST") {
        if (!isLoopback(req.socket.remoteAddress)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Only the local Spyro window can change the server port." }));
          return;
        }
        try {
          const body = await readBody(req);
          const requestedPort = Number(body.port);
          if (!Number.isInteger(requestedPort) || requestedPort < 1024 || requestedPort > 65535) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Enter a port between 1024 and 65535." }));
            return;
          }
          writeConfigFile({ port: requestedPort });
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true, port: requestedPort, activePort: config.port, defaultPort: DEFAULT_PORT, restartRequired: requestedPort !== config.port }));
        } catch (error: any) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: error?.message || "Could not save the server port." }));
        }
        return;
      }
      res.writeHead(405, { Allow: "GET, POST" });
      res.end();
      return;
    }

    if (req.url === "/api/health" || req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, status: "ok", ready: true, runtime: "spyro-node", version: getAppVersion() }));
      return;
    }
    if (req.url === "/api/install-health") {
      const home = process.env.HOME || "";
      const candidates = [
        "/usr/share/applications/claude-free.desktop",
        join(home, ".local/share/applications/spyro-studio.desktop"),
        join(home, ".local/share/applications/claude-free.desktop"),
      ];
      const entries = candidates.map((p) => {
        let exec = ""; let name = "";
        try { const t = readFileSync(p, "utf8"); exec = (t.match(/^Exec=(.*)$/m)?.[1] || "").trim(); name = (t.match(/^Name=(.*)$/m)?.[1] || "").trim(); } catch {}
        return { path: p, exists: existsSync(p), name, exec };
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, version: getAppVersion(), configDir: join(home, ".claude-free"), dataDirs: { memory: join(home, ".claude-free","memory"), sessions: join(home, ".claude-free","sessions") }, entries }));
      return;
    }

    if (req.url?.startsWith("/api/brain")) {
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, ...memory.getBrain(), status: memory.status() }));
        return;
      }
      if (req.method === "POST") {
        if (!isLoopback(req.socket.remoteAddress)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Only the local Spyro window can change memory." }));
          return;
        }
        try {
          const body = await readBody(req);
          const action = String(body.action || "");
          if (action === "remember") {
            const fact = memory.rememberFact(String(body.text || ""), body.scope === "global" ? "global" : "project");
            res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, fact, brain: memory.getBrain() })); return;
          }
          if (action === "forget") {
            const removed = memory.forgetFact(String(body.id || ""));
            res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, removed, brain: memory.getBrain() })); return;
          }
          if (action === "clear") {
            memory.clearBrain();
            res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, brain: memory.getBrain() })); return;
          }
          if (action === "profile") {
            const profile = memory.updateProfile(body.profile || {});
            res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, profile, brain: memory.getBrain() })); return;
          }
          res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "Unknown action." }));
        } catch (error: any) {
          res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: error?.message || "Brain action failed." }));
        }
        return;
      }
      res.writeHead(405, { Allow: "GET, POST" }); res.end(); return;
    }

    if (req.url === "/api/config" && req.method === "POST") {
      if (!isLoopback(req.socket.remoteAddress)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Only the local Spyro window can change settings." }));
        return;
      }
      try {
        const body = await readBody(req);
        if (body && typeof body === "object" && body.preferences && typeof body.preferences === "object") {
          const p = body.preferences as any;
          config.preferences = {
            aiLanguage: typeof p.aiLanguage === "string" ? p.aiLanguage.slice(0, 60) : config.preferences?.aiLanguage,
            country: typeof p.country === "string" ? p.country.slice(0, 60) : config.preferences?.country,
            uiLanguage: typeof p.uiLanguage === "string" ? p.uiLanguage.slice(0, 60) : config.preferences?.uiLanguage,
          };
          writeConfigFile({ preferences: config.preferences });
          try { (agent as any).opts.preferences = config.preferences; } catch {}
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, preferences: config.preferences || {} }));
      } catch (error: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error?.message || "Could not save config." }));
      }
      return;
    }

    if (req.url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      // Never expose provider API keys to the browser — the client only needs
      // to know whether a key is configured.
      const safeModel = {
        ...config.model,
        apiKey: config.model.apiKey ? "***" : "",
      };
      res.end(
        JSON.stringify({
          model: safeModel,
          autoApprove: config.autoApprove,
          permissionMode: agent.getPermissionMode(),
          reasoningEffort: config.reasoningEffort || "auto",
          extraDirs: config.extraDirs || [],
          cwd: config.cwd,
          presets: DEFAULT_PRESETS,
          providers: DEFAULT_BASE_URLS,
          freeProviders: FREE_PROVIDER_INFO,
          preferences: config.preferences || {},
          platform: process.platform,
          shell: resolvedShell(),
          needsSetup: needsSetup(),
          plugins,
          get apiKeys() {
      // Redact values — the client only needs to know which providers have keys.
      return Object.fromEntries(
        Object.entries(config.apiKeys).map(([p, k]) => [p, k ? "***" : ""]),
      );
    },
          skills: skills.list().map((s) => ({ name: s.name, description: s.description })),
          tasks: tasks.list(),
          crons: crons.list(),
          commands: commands.list().map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint })),
          agents: agents.list().map((a) => ({ name: a.name, description: a.description, title: a.title, traits: a.traits, avatar: a.avatar, beta: a.beta ?? true, tools: a.tools, model: a.model })),
          outputStyles: outputStyles.list().map((s) => ({ name: s.name, description: s.description })),
          outputStyle: outputStyleName,
          owner: config.owner || DEFAULT_OWNER,
          brand: SPYRO_BRAND,
        }),
      );
      return;
    }

    if (req.url === "/api/owner") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          brand: SPYRO_BRAND,
          trademark: SPYRO_TRADEMARK,
          owner: config.owner || DEFAULT_OWNER,
          tier: (config.owner || DEFAULT_OWNER).tier,
        }),
      );
      return;
    }

    if (req.url === "/api/sandbox") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(detectSupport()));
      return;
    }

    if (req.url?.startsWith("/api/providers/health")) {
      try {
        const statuses = await checkProviders(undefined, config.apiKeys, DEFAULT_BASE_URLS);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ providers: statuses, updatedAt: Date.now() }));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    if (req.url?.startsWith("/api/models")) {
      const u = new URL(req.url, "http://localhost");
      const provider = u.searchParams.get("provider") || config.model.provider;
      // Default to the provider's own base URL (not the active model's), so
      // selecting a local provider without typing a URL still works.
      const baseUrl =
        u.searchParams.get("baseUrl") ||
        DEFAULT_BASE_URLS[provider] ||
        config.model.baseUrl;
      try {
        const models = await listModels({
          provider,
          baseUrl,
          apiKey: u.searchParams.get("apiKey") || config.apiKeys[provider] || config.model.apiKey,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ models }));
      } catch (err: any) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    if (req.url?.startsWith("/api/local/scan")) {
      try {
        const servers = await scanLocalServers();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ servers }));
      } catch (err: any) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    if (req.url?.startsWith("/api/publish/")) {
      const sendPublishJson = (status: number, payload: any) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      const cwd = resolve(config.cwd);
      if (cwd === APP_ROOT || cwd.startsWith(APP_ROOT + sep)) {
        sendPublishJson(403, { error: "Publishing from Spyro Studio's installation folder is blocked. Open a project first." });
        return;
      }

      const publishUrl = new URL(req.url || "/", "http://localhost");
      const connectJobs = (globalThis as any).__spyroPublishConnectJobs || ((globalThis as any).__spyroPublishConnectJobs = new Map<string, { output: string; running: boolean; code: number | null }>());
      if (publishUrl.pathname === "/api/publish/connect/start" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const provider = String(body.provider || "");
          const cmd = provider === "github"
            ? { file: "gh", args: ["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"] }
            : provider === "vercel"
              ? { file: "npx", args: ["--yes", "vercel", "login"] }
            : provider === "neon"
              ? { file: "npx", args: ["--yes", "neonctl", "auth"] }
            : provider === "railway"
              ? { file: "npx", args: ["--yes", "@railway/cli", "login"] }
            : provider === "supabase"
              ? { file: "npx", args: ["--yes", "supabase", "login"] }
            : null;
          if (!cmd) { sendPublishJson(400, { error: "Unsupported provider." }); return; }
          const key = provider;
          const job = { output: "", running: true, code: null as number | null };
          connectJobs.set(key, job);
          const child = (await import("node:child_process")).spawn(cmd.file, cmd.args, { cwd, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"] });
          const onData = (d: any) => { job.output = (job.output + String(d)).slice(-12000); };
          child.stdout?.on("data", onData);
          child.stderr?.on("data", onData);
          child.on("exit", (code) => { job.running = false; job.code = code; });
          sendPublishJson(200, { ok: true, provider });
        } catch (e: any) { sendPublishJson(500, { error: e?.message || "Failed to start login." }); }
        return;
      }
      if (publishUrl.pathname === "/api/publish/connect/status" && req.method === "GET") {
        const provider = String(publishUrl.searchParams.get("provider") || "");
        const job = connectJobs.get(provider);
        sendPublishJson(200, { provider, running: job?.running || false, code: job?.code ?? null, output: job?.output || "" });
        return;
      }

      const maskSecret = (value: string) => {
        const v = String(value || "").trim();
        if (!v) return "";
        if (v.length <= 12) return "***";
        return v.slice(0, 8) + "..." + v.slice(-6);
      };
      const maskDatabaseUrl = (value: string) => {
        try {
          const u = new URL(value.trim());
          if (u.password) u.password = "****";
          if (u.username) u.username = u.username.slice(0, 2) + "***";
          return u.toString();
        } catch { return maskSecret(value); }
      };

      if (publishUrl.pathname === "/api/integrations/neon" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const action = String(body.action || "status");
          if (action === "status") {
            const me = await runPublishCommand(cwd, "npx", ["--yes", "neonctl", "me", "--output", "json"], 20_000);
            sendPublishJson(200, { ok: me.code === 0, connected: me.code === 0, output: me.code === 0 ? "connected" : (me.stderr || me.stdout).slice(-500) });
            return;
          }
          if (action === "list_projects") {
            const r = await runPublishCommand(cwd, "npx", ["--yes", "neonctl", "projects", "list", "--output", "json"], 30_000);
            if (r.code !== 0) { sendPublishJson(400, { error: (r.stderr || r.stdout || "Could not list Neon projects").slice(-1000) }); return; }
            let projects: any[] = [];
            try { const parsed = JSON.parse(r.stdout); projects = Array.isArray(parsed) ? parsed : (parsed.projects || []); } catch { projects = []; }
            sendPublishJson(200, { ok: true, projects: projects.map((p: any) => ({ id: p.id, name: p.name, region_id: p.region_id, created_at: p.created_at })) });
            return;
          }
          if (action === "create_project") {
            const name = String(body.name || "spyro-app").trim().slice(0, 64) || "spyro-app";
            const r = await runPublishCommand(cwd, "npx", ["--yes", "neonctl", "projects", "create", "--name", name, "--output", "json"], 60_000);
            if (r.code !== 0) { sendPublishJson(400, { error: (r.stderr || r.stdout || "Could not create Neon project").slice(-1000) }); return; }
            let project: any = {};
            try { project = JSON.parse(r.stdout); } catch { project = { raw: r.stdout.slice(-1000) }; }
            const p = project.project || project;
            sendPublishJson(200, { ok: true, project: { id: p.id, name: p.name, region_id: p.region_id }, connection_uris: undefined });
            return;
          }
          if (action === "connection_string") {
            const projectId = String(body.projectId || "").trim();
            const args = ["--yes", "neonctl", "connection-string", "--output", "json"];
            if (projectId) args.push("--project-id", projectId);
            if (body.databaseName) args.push("--database-name", String(body.databaseName));
            if (body.roleName) args.push("--role-name", String(body.roleName));
            const r = await runPublishCommand(cwd, "npx", args, 30_000);
            if (r.code !== 0) { sendPublishJson(400, { error: (r.stderr || r.stdout || "Could not get Neon connection string").slice(-1000) }); return; }
            let conn = r.stdout.trim();
            try { const parsed = JSON.parse(r.stdout); conn = parsed.connection_string || parsed.uri || parsed.connection_uri || conn; } catch {}
            if (body.writeEnv === true) {
              const envPath = join(cwd, ".env.local");
              let existing = existsSync(envPath) ? (await (await import("node:fs/promises")).readFile(envPath, "utf8")) : "";
              const line = `DATABASE_URL="${conn.replace(/"/g, '\\"')}"`;
              if (/^DATABASE_URL=.*$/m.test(existing)) existing = existing.replace(/^DATABASE_URL=.*$/m, line);
              else existing = (existing.trimEnd() + (existing.trim() ? "\n" : "") + line + "\n");
              await (await import("node:fs/promises")).writeFile(envPath, existing, "utf8");
              // ensure gitignore
              const gi = join(cwd, ".gitignore");
              let gic = existsSync(gi) ? (await (await import("node:fs/promises")).readFile(gi, "utf8")) : "";
              if (!/^\.env\.local$/m.test(gic) && !/^\.env\*$/m.test(gic)) {
                gic = gic.trimEnd() + (gic.trim() ? "\n" : "") + ".env.local\n";
                await (await import("node:fs/promises")).writeFile(gi, gic, "utf8");
              }
              sendPublishJson(200, { ok: true, masked: maskDatabaseUrl(conn), writtenTo: ".env.local", envKey: "DATABASE_URL", warning: "Revoke/rotate this key if it was temporary and never commit .env.local." });
              return;
            }
            sendPublishJson(200, { ok: true, masked: maskDatabaseUrl(conn), warning: "Secret not returned. Use writeEnv:true to save safely to .env.local." });
            return;
          }
          sendPublishJson(400, { error: "Unknown Neon action." });
        } catch (e: any) { sendPublishJson(500, { error: e?.message || "Neon integration failed." }); }
        return;
      }

      if (publishUrl.pathname === "/api/versions/status" && req.method === "GET") {
        try {
          const p = String(publishUrl.searchParams.get("path") || config.cwd || process.cwd());
          const cwd = resolve(p);
          const [isGit, branch, commit, tag, remote] = await Promise.all([
            runPublishCommand(cwd, "git", ["rev-parse", "--is-inside-work-tree"], 8000),
            runPublishCommand(cwd, "git", ["branch", "--show-current"], 8000),
            runPublishCommand(cwd, "git", ["rev-parse", "--short", "HEAD"], 8000),
            runPublishCommand(cwd, "git", ["describe", "--tags", "--always"], 8000),
            runPublishCommand(cwd, "git", ["remote", "get-url", "origin"], 8000),
          ]);
          const vFile = join(cwd, ".spyro", "versions.json");
          let versions: any[] = [];
          try { versions = JSON.parse(readFileSync(vFile, "utf8")); if (!Array.isArray(versions)) versions = []; } catch {}
          sendPublishJson(200, { ok: true, cwd, isGitRepo: isGit.code === 0, branch: branch.stdout.trim(), commit: commit.stdout.trim(), tag: tag.stdout.trim(), remote: remote.stdout.trim(), versions, activeVersion: versions.find((v:any)=>v.active) || versions[versions.length-1] || null });
        } catch (e:any) { sendPublishJson(500, { error: e?.message || "Version status failed" }); }
        return;
      }
      if (publishUrl.pathname === "/api/versions/snapshot" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const p = String(body.path || config.cwd || process.cwd());
          const cwd = resolve(p);
          const label = String(body.label || `v${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "-");
          const message = String(body.message || `Spyro snapshot ${label}`);
          const isGit = await runPublishCommand(cwd, "git", ["rev-parse", "--is-inside-work-tree"], 8000);
          let commit = ""; let tagged = false;
          if (isGit.code === 0) {
            await runPublishCommand(cwd, "git", ["add", "-A"], 15000);
            const diff = await runPublishCommand(cwd, "git", ["diff", "--cached", "--quiet"], 8000);
            if (diff.code !== 0) {
              const c = await runPublishCommand(cwd, "git", ["commit", "-m", message], 20000);
              if (c.code !== 0) { sendPublishJson(400, { error: c.stderr || c.stdout || "git commit failed" }); return; }
            }
            commit = (await runPublishCommand(cwd, "git", ["rev-parse", "--short", "HEAD"], 8000)).stdout.trim();
            const t = await runPublishCommand(cwd, "git", ["tag", "-f", label], 8000);
            tagged = t.code === 0;
          }
          const dir = join(cwd, ".spyro");
          mkdirSync(dir, { recursive: true });
          const vFile = join(dir, "versions.json");
          let versions: any[] = [];
          try { versions = JSON.parse(readFileSync(vFile, "utf8")); if (!Array.isArray(versions)) versions = []; } catch {}
          versions = versions.map((v:any)=>({ ...v, active:false }));
          const entry = { id: randomUUID(), label, message, commit, createdAt: new Date().toISOString(), active: true, cwd };
          versions.push(entry);
          await (await import("node:fs/promises")).writeFile(vFile, JSON.stringify(versions, null, 2), "utf8");
          sendPublishJson(200, { ok: true, version: entry, versions, tagged });
        } catch (e:any) { sendPublishJson(500, { error: e?.message || "Version snapshot failed" }); }
        return;
      }

      if (publishUrl.pathname === "/api/security/scan" && req.method === "GET") {
        try {
          const p = String(publishUrl.searchParams.get("path") || config.cwd || process.cwd());
          const result = scanForSecrets(resolve(p));
          sendPublishJson(200, { ok: true, ...result, warning: result.findings.length ? "Potential secrets found. Remove them before push/deploy." : "No obvious secrets detected (basic scan)." });
        } catch (e:any) { sendPublishJson(500, { error: e?.message || "Scan failed" }); }
        return;
      }
      if (publishUrl.pathname === "/api/publish/status" && req.method === "GET") {
        const [gh, ghVersion, vercel, vercelVersion, npmVersion, gitRepo, remote, branch, neon, railway, supabaseCli] = await Promise.all([
          runPublishCommand(cwd, "gh", ["auth", "status", "--hostname", "github.com"], 8_000),
          runPublishCommand(cwd, "gh", ["--version"], 8_000),
          runPublishCommand(cwd, "vercel", ["whoami"], 8_000),
          runPublishCommand(cwd, "vercel", ["--version"], 8_000),
          runPublishCommand(cwd, "npm", ["--version"], 8_000),
          runPublishCommand(cwd, "git", ["rev-parse", "--is-inside-work-tree"], 8_000),
          runPublishCommand(cwd, "git", ["remote", "get-url", "origin"], 8_000),
          runPublishCommand(cwd, "git", ["branch", "--show-current"], 8_000),
          runPublishCommand(cwd, "npx", ["--yes", "neonctl", "me"], 12_000),
          runPublishCommand(cwd, "npx", ["--yes", "@railway/cli", "whoami"], 12_000),
          runPublishCommand(cwd, "npx", ["--yes", "supabase", "projects", "list"], 12_000),
        ]);
        const ghUser = gh.code === 0 ? await runPublishCommand(cwd, "gh", ["api", "user", "--jq", ".login"], 8_000) : null;
        const vercelNpx = vercel.code === 0 || publishUrl.searchParams.get("deep") !== "1"
          ? null
          : await runPublishCommand(cwd, "npx", ["--yes", "vercel", "whoami"], 60_000);
        const vercelSignedIn = vercel.code === 0 || vercelNpx?.code === 0;
        sendPublishJson(200, {
          githubCli: ghVersion.code === 0,
          githubConnected: gh.code === 0,
          githubUser: ghUser?.code === 0 ? ghUser.stdout.trim() : "",
          vercelCli: vercelVersion.code === 0 || npmVersion.code === 0,
          vercelGlobal: vercelVersion.code === 0,
          vercelConnected: vercelSignedIn,
          vercelUser: vercelSignedIn ? (vercel.code === 0 ? vercel.stdout : vercelNpx?.stdout || "").trim().split(/\s+/).pop() : "",
          neonConnected: neon.code === 0,
          neonUser: neon.code === 0 ? neon.stdout.trim().split(/\s+/)[0] : "",
          railwayConnected: railway.code === 0,
          railwayUser: railway.code === 0 ? railway.stdout.trim().split(/\s+/)[0] : "",
          supabaseCliConnected: supabaseCli.code === 0,
          isGitRepo: gitRepo.code === 0 && gitRepo.stdout.trim() === "true",
          remote: remote.code === 0 ? safeRemoteUrl(remote.stdout) : "",
          branch: branch.code === 0 ? branch.stdout.trim() : "",
          vercelLinked: existsSync(join(cwd, ".vercel", "project.json")),
        });
        return;
      }

      if (req.url === "/api/publish/github" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const repoName = String(body.repoName || "").trim();
          const visibility = body.visibility === "public" ? "public" : "private";
          if (!/^[A-Za-z0-9._-]{1,100}$/.test(repoName) || repoName === "." || repoName === "..") {
            sendPublishJson(400, { error: "Enter a valid GitHub repository name." });
            return;
          }
          const scan = scanForSecrets(cwd);
          const blocking = scan.findings.filter(f => !/^\.env(\.|$)/.test(f.file) && f.file !== '.env.local');
          if (blocking.length && !body.force) {
            sendPublishJson(400, { error: "Secret scan found potential secrets. Fix/remove them before pushing (or rerun with force).", findings: blocking.slice(0,20) });
            return;
          }
          const auth = await runPublishCommand(cwd, "gh", ["auth", "status", "--hostname", "github.com"]);
          if (auth.code !== 0) {
            sendPublishJson(401, { error: "Connect GitHub first using the button in this window." });
            return;
          }
          const initialized = await runPublishCommand(cwd, "git", ["rev-parse", "--is-inside-work-tree"]);
          if (initialized.code !== 0) {
            const init = await runPublishCommand(cwd, "git", ["init"]);
            if (init.code !== 0) throw new Error(init.stderr.trim() || "Could not initialize Git for this project.");
          }
          const staged = await runPublishCommand(cwd, "git", [
            "add", "-A", "--", ".",
            ":(exclude,glob)**/.env*", ":(exclude,glob)**/*.pem", ":(exclude,glob)**/*.key",
            ":(exclude,glob)**/*credentials*.json", ":(exclude,glob)**/*secret*.*", ":(exclude,glob)**/*.p12",
          ]);
          if (staged.code !== 0) throw new Error(staged.stderr.trim() || "Could not stage project files.");
          const names = await runPublishCommand(cwd, "git", ["diff", "--cached", "--name-only", "-z"]);
          const stagedFiles = names.stdout.split("\0").filter(Boolean);
          const sensitive = stagedFiles.filter((file) => /(^|\/)(\.env(?:\..*)?|[^/]*credentials[^/]*\.json|[^/]*secret[^/]*\.[^/]+|[^/]+\.(?:pem|key|p12))$/i.test(file));
          if (sensitive.length) {
            sendPublishJson(400, { error: `These sensitive-looking files are already staged, so Spyro stopped before publishing: ${sensitive.slice(0, 5).join(", ")}. Unstage or remove them, then try again.` });
            return;
          }
          const stagedDiff = await runPublishCommand(cwd, "git", ["diff", "--cached", "--no-ext-diff", "--unified=0"]);
          const secretPattern = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{30,})\b/;
          if (secretPattern.test(stagedDiff.stdout)) {
            sendPublishJson(400, { error: "Spyro found a token or private key pattern in the staged changes and stopped before publishing. Remove the credential from the project, rotate it if it was real, then try again." });
            return;
          }

          const user = await runPublishCommand(cwd, "gh", ["api", "user"]);
          if (user.code !== 0) throw new Error(user.stderr.trim() || "Could not read the connected GitHub account.");
          const identity = JSON.parse(user.stdout);
          if (!identity.login) throw new Error("GitHub did not return the connected account name.");
          const identityName = String(identity.name || identity.login).replace(/[\r\n]/g, " ");
          const identityEmail = `${identity.id}+${identity.login}@users.noreply.github.com`;
          await runPublishCommand(cwd, "git", ["config", "user.name", identityName]);
          await runPublishCommand(cwd, "git", ["config", "user.email", identityEmail]);
          let branch = (await runPublishCommand(cwd, "git", ["branch", "--show-current"])).stdout.trim();
          if (!branch) {
            const createBranch = await runPublishCommand(cwd, "git", ["checkout", "-B", "main"]);
            if (createBranch.code !== 0) throw new Error(createBranch.stderr.trim() || "Could not set the default branch.");
            branch = "main";
          }
          if (stagedFiles.length) {
            const commit = await runPublishCommand(cwd, "git", ["commit", "-m", "Build and update project with Spyro"]);
            if (commit.code !== 0) throw new Error(commit.stderr.trim() || "Could not create the Git commit.");
          }
          const head = await runPublishCommand(cwd, "git", ["rev-parse", "--verify", "HEAD"]);
          if (head.code !== 0) throw new Error("This project has no files to publish yet. Build the project first, then try again.");
          let origin = await runPublishCommand(cwd, "git", ["remote", "get-url", "origin"]);
          if (origin.code === 0 && !/github\.com/i.test(origin.stdout)) {
            throw new Error(`The existing origin is not a GitHub repository (${safeRemoteUrl(origin.stdout)}). Change the remote first, then try again.`);
          }
          if (origin.code !== 0) {
            const create = await runPublishCommand(cwd, "gh", [
              "repo", "create", `${identity.login}/${repoName}`, `--${visibility}`,
              "--source", ".", "--remote", "origin",
            ], 120_000);
            if (create.code !== 0) throw new Error(create.stderr.trim() || create.stdout.trim() || "Could not create the GitHub repository.");
            origin = await runPublishCommand(cwd, "git", ["remote", "get-url", "origin"]);
          }
          const push = await runPublishCommand(cwd, "git", ["push", "--set-upstream", "origin", branch], 120_000);
          if (push.code !== 0) throw new Error(push.stderr.trim() || "Push failed. Your local project remains unchanged.");
          sendPublishJson(200, { ok: true, repoUrl: safeRemoteUrl(origin.stdout), branch, visibility });
        } catch (error: any) {
          sendPublishJson(500, { error: error?.message || "GitHub publish failed." });
        }
        return;
      }

      if (req.url === "/api/publish/github-pages" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const buildDir = String(body.buildDir || "").trim() || ".";
          const auth = await runPublishCommand(cwd, "gh", ["auth", "status", "--hostname", "github.com"]);
          if (auth.code !== 0) { sendPublishJson(401, { error: "Connect GitHub first." }); return; }
          const initialized = await runPublishCommand(cwd, "git", ["rev-parse", "--is-inside-work-tree"]);
          if (initialized.code !== 0) { sendPublishJson(400, { error: "This project is not a Git repo yet. Push to GitHub first." }); return; }
          const origin = await runPublishCommand(cwd, "git", ["remote", "get-url", "origin"]);
          if (origin.code !== 0 || !/github\.com/i.test(origin.stdout)) { sendPublishJson(400, { error: "Connect/push a GitHub repository first." }); return; }
          const user = await runPublishCommand(cwd, "gh", ["api", "user"]);
          if (user.code !== 0) throw new Error(user.stderr.trim() || "Could not read GitHub account.");
          const identity = JSON.parse(user.stdout);
          const owner = String(identity.login || "").trim();
          const repoName = safeRemoteUrl(origin.stdout).split("/").pop()?.replace(/\.git$/, "") || "";
          if (!owner || !repoName) throw new Error("Could not determine GitHub repo.");
          // Publish static build dir to gh-pages branch.
          const absBuild = resolve(cwd, buildDir);
          if (!existsSync(absBuild) || !statSync(absBuild).isDirectory()) {
            sendPublishJson(400, { error: `Build folder not found: ${buildDir}. Build the project first.` }); return;
          }
          const tmp = `/tmp/spyro-gh-pages-${Date.now()}`;
          await runPublishCommand(cwd, "rm", ["-rf", tmp]);
          await runPublishCommand(cwd, "cp", ["-R", absBuild, tmp]);
          const run = async (args: string[], t=120000) => { const r = await runPublishCommand(tmp, "git", args, t); if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || `git ${args.join(" ")} failed`); return r; };
          await run("init".split(" "));
          await run(["config","user.name", String(identity.name || identity.login).replace(/[\r\n]/g, " ")]);
          await run(["config","user.email", `${identity.id}+${identity.login}@users.noreply.github.com`]);
          await run(["checkout","-B","gh-pages"]);
          await run(["add","-A"]);
          await runPublishCommand(tmp, "git", ["commit","-m","Deploy to GitHub Pages via Spyro"], 120000); // may fail if empty
          const remoteUrl = origin.stdout.trim();
          await run(["remote","add","origin", remoteUrl]);
          await run(["push","-f","origin","gh-pages"]);
          const pagesUrl = `https://${owner}.github.io/${repoName}/`;
          sendPublishJson(200, { ok: true, pagesUrl, repoUrl: safeRemoteUrl(remoteUrl), branch: "gh-pages", note: "If GitHub Pages is not enabled, set Pages source to gh-pages branch in repo settings." });
        } catch (error: any) {
          sendPublishJson(500, { error: error?.message || "GitHub Pages deploy failed." });
        }
        return;
      }

      if (req.url === "/api/publish/vercel" && req.method === "POST") {
        try {
          const body = await readBody(req);
          const target = body.target === "production" ? "production" : "preview";
          const projectName = String(body.projectName || basename(cwd)).trim().toLowerCase();
          if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(projectName)) {
            sendPublishJson(400, { error: "Project names must use lowercase letters, numbers, and hyphens." });
            return;
          }
          const scan = scanForSecrets(cwd);
          const blocking = scan.findings.filter(f => !/^\.env(\.|$)/.test(f.file) && f.file !== '.env.local');
          if (blocking.length && !body.force) {
            sendPublishJson(400, { error: "Secret scan found potential secrets. Fix/remove them before deploy (or rerun with force).", findings: blocking.slice(0,20) });
            return;
          }
          const vercelVersion = await runPublishCommand(cwd, "vercel", ["--version"], 8_000);
          const vercelCommand = vercelVersion.code === 0 ? "vercel" : "npx";
          const vercelPrefix = vercelCommand === "vercel" ? [] : ["--yes", "vercel"];
          const auth = await runPublishCommand(cwd, vercelCommand, [...vercelPrefix, "whoami"], 20_000);
          if (auth.code !== 0) {
            sendPublishJson(401, { error: "Connect Vercel first using the button in this window." });
            return;
          }
          if (!existsSync(join(cwd, ".vercel", "project.json"))) {
            const link = await runPublishCommand(cwd, vercelCommand, [...vercelPrefix, "link", "--yes", "--project", projectName], 120_000);
            if (link.code !== 0) throw new Error(link.stderr.trim() || link.stdout.trim() || "Could not link this folder to Vercel.");
          }
          const args = ["deploy", "--yes", "--cwd", cwd];
          if (target === "production") args.push("--prod");
          const deployment = await runPublishCommand(cwd, vercelCommand, [...vercelPrefix, ...args], 12 * 60_000);
          if (deployment.code !== 0) throw new Error(deployment.stderr.trim() || deployment.stdout.trim() || "Vercel deployment failed.");
          const url = deployment.stdout.trim().split(/\s+/).find((part) => /^https:\/\//.test(part));
          sendPublishJson(200, { ok: true, target, url: url || "", output: deployment.stdout.trim().slice(-2000) });
        } catch (error: any) {
          sendPublishJson(500, { error: error?.message || "Vercel deployment failed." });
        }
        return;
      }

      sendPublishJson(404, { error: "Unknown publish action." });
      return;
    }

    // Probe a local dev server the agent started, so the UI can show
    // "up ✓" instead of sending the user to a dead link.
    const u0 = (r: any) => new URL(r.url, "http://localhost");


    // Render a read-only, local preview for generated workbooks without sending
    // workbook contents to an external service.
    if (req.url?.startsWith("/office-preview/")) {
      const previewUrl = new URL(req.url, "http://localhost");
      let rel = "";
      try { rel = decodeURIComponent(previewUrl.pathname.replace(/^\/office-preview\//, "")); }
      catch { rel = ""; }
      const target = resolve(config.cwd, rel);
      const extra = new Set((config.extraDirs || []).map((d) => resolve(d)));
      const allowed = (p: string) => p.startsWith(config.cwd + "/") || p === config.cwd || [...extra].some((d) => p.startsWith(d + "/"));
      if (!rel.toLowerCase().endsWith(".xlsx") || target.startsWith(APP_ROOT + "/") || !allowed(target) || !existsSync(target) || !statSync(target).isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Workbook not found");
        return;
      }
      try {
        const ExcelJS = (await import("exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(Buffer.from(await readFile(target)) as any);
        const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
        const sheets = workbook.worksheets.map((sheet: any) => {
          const rows = sheet.getSheetValues().slice(1, 101);
          const columns = Math.min(20, Math.max(1, sheet.columnCount));
          const body = rows.map((row: any[]) => `<tr>${Array.from({ length: columns }, (_, index) => `<td>${escapeHtml(row?.[index + 1])}</td>`).join("")}</tr>`).join("");
          const headers = Array.from({ length: columns }, (_, index) => `<th>${escapeHtml(sheet.getRow(1).getCell(index + 1).text || `Column ${index + 1}`)}</th>`).join("");
          return `<section><h2>${escapeHtml(sheet.name)}</h2><div class="table-wrap"><table><thead><tr>${headers}</tr></thead><tbody>${body || `<tr><td colspan="${columns}">No data rows</td></tr>`}</tbody></table></div><small>Showing up to 100 rows and 20 columns · ${sheet.rowCount} rows total</small></section>`;
        }).join("");
        const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preview · ${escapeHtml(basename(target))}</title><style>*{box-sizing:border-box}body{margin:0;padding:28px;background:#f4f7fb;color:#1d2939;font:14px system-ui,sans-serif}main{max-width:1200px;margin:auto}h1{font-size:22px}section{margin:20px 0;padding:18px;background:white;border:1px solid #dce3ec;border-radius:12px}h2{font-size:16px}.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%;white-space:pre-wrap}th,td{padding:9px 11px;border:1px solid #dce3ec;text-align:left;vertical-align:top}th{background:#263b53;color:white}tbody tr:nth-child(even){background:#f4f7fb}small{display:block;margin-top:10px;color:#667085}</style></head><body><main><h1>${escapeHtml(basename(target))}</h1>${sheets}</main></body></html>`;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
        res.end(html);
      } catch (error: any) {
        res.writeHead(422, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Could not preview workbook: ${error?.message || "invalid workbook"}`);
      }
      return;
    }

    // Serve files from the open folder so "Run" on an .html file actually shows
    // it. Same confinement as every other read: inside the workspace only.
    if (req.url?.startsWith("/preview/")) {
      const previewUrl = new URL(req.url, "http://localhost");
      const rel = decodeURIComponent(previewUrl.pathname.replace(/^\/preview\//, ""));
      const qpath = previewUrl.searchParams.get("path") || "";
      let target = qpath ? resolve(qpath) : resolve(config.cwd, rel);
      const extra = new Set((config.extraDirs || []).map((d) => resolve(d)));
      const home = homedir();
      const allowed = (p: string) =>
        p.startsWith(config.cwd + "/") || p === config.cwd || [...extra].some((d) => p.startsWith(d + "/")) || (home && p.startsWith(home + "/")) || p.startsWith("/home/");
      const ok = (p: string) => !(p.startsWith(APP_ROOT + "/")) && allowed(p) && existsSync(p) && statSync(p).isFile();
      if (!ok(target)) {
        // Allow absolute-path form: /preview/home/user/... -> /home/user/...
        const abs = resolve("/", rel);
        if (ok(abs)) target = abs;
      }
      if (!ok(target) && !qpath) {
        // Try common roots (extra dirs / home project folders) for bare filenames.
        for (const d of [config.cwd, ...extra, ...(home ? [home] : [])]) {
          const cand = resolve(d, rel);
          if (ok(cand)) { target = cand; break; }
        }
      }
      if (!ok(target)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      const headers: Record<string, string> = {
        "Content-Type": MIME[extname(target).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
      };
      if (previewUrl.searchParams.get("download") === "1") {
        headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(basename(target))}`;
      }
      const ext = extname(target).toLowerCase();
      const isVideo = ext === ".mp4" || ext === ".webm";
      if (isVideo) {
        const size = statSync(target).size;
        headers["Accept-Ranges"] = "bytes";
        const range = String(req.headers.range || "");
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2])) {
            res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
            res.end();
            return;
          }
          const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
          const end = match[2] && match[1] ? Math.min(Number(match[2]), size - 1) : size - 1;
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
            res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
            res.end();
            return;
          }
          headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
          headers["Content-Length"] = String(end - start + 1);
          res.writeHead(206, headers);
          if (req.method === "HEAD") res.end();
          else createReadStream(target, { start, end }).pipe(res);
          return;
        }
        headers["Content-Length"] = String(size);
        res.writeHead(200, headers);
        if (req.method === "HEAD") res.end();
        else createReadStream(target).pipe(res);
        return;
      }
      res.writeHead(200, headers);
      res.end(readFileSync(target));
      return;
    }

    if (req.url?.startsWith("/api/probe")) {
      const u = new URL(req.url, "http://localhost");
      const target = u.searchParams.get("url") || "";
      // Only ever probe loopback — this must not become an open proxy.
      let ok = false;
      try {
        const parsed = new URL(target);
        const host = parsed.hostname;
        if (["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"].includes(host)) {
          ok = await probeLocal(parsed);
        }
      } catch {
        ok = false;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ up: ok }));
      return;
    }

    // Expand a short prompt into a detailed, actionable one ("magic wand" / prompt builder).
    // Works in both ask and build modes; runs server-side so the API key stays put.
    if (req.url?.startsWith("/api/expand-prompt")) {
      try {
        const body = await readBody(req);
        const short = String(body.prompt || "").trim();
        const mode = body.mode === "build" ? "build" : "assistant";
        if (!short) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "prompt required" }));
          return;
        }
        const sys = mode === "build"
          ? `You are Spyro Prompt Builder. Turn the user's short build idea into a clear, detailed build brief that an AI coding agent can execute.
Output ONLY the expanded brief (markdown). No preamble.

Use this structure:
# Build Brief
## Goal
## Target users
## Core pages/sections
## Key features
## Content & copy (what text/media is needed; make sensible defaults)
## Design direction (style, colors, layout, mood, accessibility)
## Tech stack (default to modern responsive HTML/CSS/JS or Next.js/React when appropriate; state the choice)
## Data / integrations (forms, maps, donations, auth, CMS, etc. only if relevant)
## Constraints & assumptions (list smart assumptions when details are missing)
## Open questions (max 3 questions that would most improve the result)
## Acceptance criteria (concrete checklist)

Rules:
- Be specific but practical. Do not invent sensitive facts.
- For a website request (e.g. church/business/portfolio), include realistic page sections and calls to action.
- Keep it ready to paste into a build chat.`
          : "You are a prompt engineer. Expand the user's short question/idea into a clearer, more specific prompt that will get a better answer. Add context, constraints, desired output format, and 2-3 clarifying questions only if needed. Output ONLY the expanded prompt, no preamble.";
        const messages = [
          { role: "system", content: sys },
          { role: "user", content: short },
        ] as any;
        let out = "";
        for await (const chunk of provider.chat(messages, [], undefined)) {
          if (chunk.type === "text") out += chunk.text;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ expanded: out.trim() || short }));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    // Workspace services. These live outside /api/fs/* because they don't take
    // a single "path" — they scan or summarise the whole workspace.
    if (
      req.url?.startsWith("/api/search") ||
      req.url?.startsWith("/api/git") ||
      req.url?.startsWith("/api/projects")
    ) {
      const u = new URL(req.url, "http://localhost");
      try {
        let payload: any;
        if (req.url.startsWith("/api/search")) {
          payload = await searchWorkspace(u.searchParams.get("q") || "", u.searchParams.get("path") || config.cwd);
        } else if (req.url.startsWith("/api/git/commits/") && req.url.includes("/changes")) {
          const root = u.searchParams.get("path") || config.cwd;
          const m = u.pathname.match(/\/api\/git\/commits\/([^/]+)\/changes$/);
          const sha = m?.[1] ? decodeURIComponent(m[1]) : "";
          try {
            if (!sha) throw new Error("missing sha");
            const { stdout } = await execFileAsync("git", ["-C", root, "show", "--name-status", "--format=", sha], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 } as any);
            const files = String(stdout || "").trimEnd().split("\n").filter(Boolean).map((line) => {
              const [status = "M", ...rest] = line.split("\t");
              const file = rest.join("\t").trim();
              return { path: file, status: status.startsWith("A") ? "added" : status.startsWith("D") ? "deleted" : "modified" };
            });
            payload = { sha, files, changes: files };
          } catch {
            payload = { sha, files: [], changes: [] };
          }
        } else if (req.url.startsWith("/api/git/commits")) {
          const root = u.searchParams.get("path") || config.cwd;
          const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") || 50)));
          try {
            const { stdout } = await execFileAsync("git", ["-C", root, "log", `--max-count=${limit + 1}`, "--format=%H%x00%h%x00%s%x00%an%x00%aI", "HEAD"], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 } as any);
            const commits: any[] = [];
            for (const line of String(stdout || "").trimEnd().split("\n")) {
              if (!line) continue;
              const [sha, short_sha, subject, author, timestamp] = line.split("\0");
              if (!sha) continue;
              commits.push({ sha, short_sha, subject: subject || "", author: author || "", timestamp: timestamp || "" });
            }
            payload = { commits: commits.slice(0, limit), has_more: commits.length > limit };
          } catch {
            payload = { commits: [], has_more: false };
          }
        } else if (req.url.startsWith("/api/git/diff")) {
          const root = u.searchParams.get("path") || config.cwd;
          const filePath = u.searchParams.get("file") || u.searchParams.get("path_file") || "";
          const ref = u.searchParams.get("commit") || u.searchParams.get("ref") || "HEAD";
          try {
            const args = filePath ? ["-C", root, "diff", "--no-ext-diff", ref, "--", filePath] : ["-C", root, "diff", "--no-ext-diff", ref];
            const { stdout } = await execFileAsync("git", args, { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 } as any);
            payload = { diff: String(stdout || ""), path: filePath, ref };
          } catch {
            payload = { diff: "", path: filePath, ref };
          }
        } else if (req.url.startsWith("/api/git/changes")) {
          const root = u.searchParams.get("path") || config.cwd;
          try {
            const { stdout } = await execFileAsync("git", ["-C", root, "status", "--porcelain=v1"], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 } as any);
            const changes = String(stdout || "").split("\n").filter(l => l.length >= 4).map((line) => {
              const x = line[0], y = line[1];
              const file = line.slice(3).trim();
              return { path: file, status: x === "?" ? "untracked" : (x !== " " ? "staged" : "modified"), staged: x !== " " && x !== "?" };
            });
            payload = { changes };
          } catch {
            payload = { changes: [] };
          }
        } else if (req.url.startsWith("/api/git")) {
          payload = await gitState(u.searchParams.get("path") || config.cwd);
        } else if (u.searchParams.get("path")) {
          payload = await listProjects(u.searchParams.get("path")!);
        } else {
          payload = await listProjectsForHome(config.cwd);
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    // Start a real, isolated project from one of the bundled Spyro templates.
    // Template files are copied into a new folder; existing projects are never
    // overwritten. The web gallery metadata and source files ship together.
    if (req.url?.startsWith("/api/templates/use") && req.method === "POST") {
      try {
        const body = await readBody(req);
        const slug = String(body.slug || "");
        if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("Invalid template.");
        const galleryFile = join(APP_ROOT, "web", "public", "spyro-templates", "templates.json");
        const gallery = JSON.parse(readFileSync(galleryFile, "utf8"));
        const template = gallery.templates?.find((item: any) => item.slug === slug);
        if (!template || !Array.isArray(template.files) || template.workers?.length) throw new Error("This template is unavailable.");
        const source = resolve(APP_ROOT, "training-labputer-builder", "builder-main", "src", "templates", slug, "files");
        if (!source.startsWith(resolve(APP_ROOT) + sep) || !existsSync(source) || !statSync(source).isDirectory()) throw new Error("Template files are missing.");
        const baseName = `spyro-${slug}`;
        let target = join(config.cwd, baseName);
        for (let suffix = 2; existsSync(target); suffix++) target = join(config.cwd, `${baseName}-${suffix}`);
        await cp(source, target, { recursive: true, errorOnExist: true, force: false });
        config.cwd = target;
        currentSession.cwd = target;
        currentSession.workspace = surface;
        agent.setCwd(target);
        watcher.watch(target);
        writeConfigFile({ cwd: target });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ cwd: target, previewUrl: "/preview/index.html", name: template.name }));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    // Problems panel: run the project's own checker so the view matches the build.
    // "Show changes" — read a file's committed version out of git.
    if (req.url?.startsWith("/api/diff")) {
      let payload: any;
      const root = resolve(u0(req).searchParams.get("path") || config.cwd);
      const file = resolve(u0(req).searchParams.get("file") || "");
      const rel = file.startsWith(root + "/") ? file.slice(root.length + 1) : file;
      const extra = new Set((config.extraDirs || []).map((d) => resolve(d)));
      const allowed = (p: string) =>
        p.startsWith(config.cwd + "/") || p === config.cwd || [...extra].some((d) => p.startsWith(d + "/"));
      if (file.startsWith(APP_ROOT + "/") || !allowed(file)) {
        payload = { error: "That file is outside your workspace." };
      } else {
        const git = (cmd: string[]) => {
          try {
            return execFileSync("git", cmd, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
          } catch {
            return null;
          }
        };
        const committed = git(["show", `HEAD:${rel}`]);
        if (committed === null) {
          payload = { error: "No committed version — this file may be new or untracked.", untracked: true };
        } else {
          payload = { committed, current: existsSync(file) ? readFileSync(file, "utf8") : "" };
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    // Ports panel: what servers are up, and can we prove it?
    // --- accounts -------------------------------------------------------
    // Local-only. The password hash and session token never leave this machine.
    if (req.url?.startsWith("/api/account")) {
      const uu = u0(req);
      let payload: any;
      const action = uu.searchParams.get("action");
      if (req.method === "POST") {
        const body = await readBody(req);
        if (action === "create") {
          const r = accounts.create(String(body.name || ""), String(body.email || ""), String(body.password || ""));
          payload = r;
        } else if (action === "signin") {
          const r = accounts.signIn(String(body.email || ""), String(body.password || ""));
          payload = r;
        } else if (action === "resume") {
          const r = accounts.resume(String(body.token || ""));
          payload = r ? { ok: true, account: r } : { ok: false, error: "Session expired." };
        } else if (action === "onboard") {
          accounts.setOnboarded(body.onboarded !== false, body.mode);
          payload = { ok: true, account: accounts.get() };
        } else if (action === "changepassword") {
          const r = accounts.changePassword(String(body.current || ""), String(body.next || ""));
          payload = r.ok ? { ...r, account: accounts.get() } : r;
        } else if (action === "signout") {
          accounts.setOnboarded(accounts.get()?.onboarded ?? false);
          payload = { ok: true };
        }
      } else {
        payload = { hasAccount: accounts.exists(), account: accounts.get() };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.url?.startsWith("/api/ports/tunnels")) {
      const sendTunnelJson = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      if (!isLoopback(req.socket.remoteAddress)) return sendTunnelJson(403, { error: "Public tunnels can only be managed from Spyro on this computer." });
      if (req.method === "GET") {
        const tunnels = [...portTunnels.entries()].map(([port, tunnel]) => {
          const shell = shells.get(tunnel.shellId);
          const output = shell?.output || "";
          return {
            port,
            provider: tunnel.provider,
            shellId: tunnel.shellId,
            startedAt: tunnel.startedAt,
            url: tunnelUrlFromOutput(output, tunnel.provider),
            done: shell?.done ?? true,
            error: shell?.done && shell.exitCode !== 0 ? output.slice(-1200) : "",
          };
        });
        return sendTunnelJson(200, { tunnels });
      }
      if (req.method !== "POST") return sendTunnelJson(405, { error: "Method not allowed." });
      try {
        const body = await readBody(req, 4096);
        const action = String(body.action || "");
        const port = Number(body.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535 || spyroReservedPorts().has(port)) {
          return sendTunnelJson(400, { error: "Choose a project server port, not a Spyro port." });
        }
        if (action === "stop") {
          const tunnel = portTunnels.get(port);
          if (tunnel) shells.kill(tunnel.shellId);
          portTunnels.delete(port);
          return sendTunnelJson(200, { ok: true });
        }
        if (action !== "start") return sendTunnelJson(400, { error: "Choose start or stop." });
        const candidate = portCandidates.get(port);
        if (!candidate || !listeningPorts().has(port)) {
          return sendTunnelJson(400, { error: "Start a project server and refresh the Servers list before exposing it." });
        }
        const provider = body.provider === "ngrok" ? "ngrok" : body.provider === "cloudflare" ? "cloudflare" : null;
        if (!provider) return sendTunnelJson(400, { error: "Choose Cloudflare or ngrok." });
        const previous = portTunnels.get(port);
        if (previous && !shells.get(previous.shellId)?.done) {
          return sendTunnelJson(409, { error: "This port already has an active public tunnel." });
        }
        const command = provider === "cloudflare"
          ? `cloudflared tunnel --url http://127.0.0.1:${port} --no-autoupdate`
          : `ngrok http http://127.0.0.1:${port} --log stdout --log-format json`;
        const shell = shells.start(command, config.cwd, 8 * 60 * 60 * 1000);
        portTunnels.set(port, { provider, shellId: shell.id, startedAt: shell.startedAt });
        return sendTunnelJson(200, { ok: true, port, provider, shellId: shell.id });
      } catch (error: any) {
        return sendTunnelJson(500, { error: error?.message || "Could not manage the public tunnel." });
      }
    }

    if (req.url?.startsWith("/api/ports")) {
      let payload: any;
      try {
      const listening = listeningPorts();
      // Only trust ports announced by project commands. Scanning every listening
      // socket also exposed Spyro itself and unrelated projects as stale cards.
      for (const h of shells.list()) {
        if (h.done) continue;
        notePorts(h.command, h.output || "");
        // A server that prints nothing still announces itself on a port.
        const guessed = portFromCommand(h.command);
        if (guessed && !spyroReservedPorts().has(guessed) && !portCandidates.has(guessed)) {
          portCandidates.set(guessed, {
            port: guessed,
            url: `http://localhost:${guessed}/`,
            label: labelFor(h.command, `http://localhost:${guessed}/`),
            process: h.command,
            up: listening.has(guessed),
          });
        }
      }
      if (req.method === "POST") {
        const body = await readBody(req);
        if (body.manual) {
          const port = Number(body.port);
          if (port > 0 && !spyroReservedPorts().has(port)) portCandidates.set(port, { port, url: `http://localhost:${port}`, label: body.label || "Server", process: "manual", up: listening.has(port) });
        }
        if (body.close) portCandidates.delete(Number(body.close));
      }
      // Drop stopped servers immediately so a later scan cannot revive old
      // ports from terminal history. Keep only endpoints with a live listener.
      for (const [port] of portCandidates) if (!listening.has(port)) portCandidates.delete(port);
      const out = [...portCandidates.values()].map((p) => ({ ...p, up: true }));
      payload = { ports: out, listening: [...listening].slice(0, 400) };
      } catch (e: any) {
        payload = { ports: [], listening: [], error: e?.message || String(e) };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.url?.startsWith("/api/output")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ lines: outputLog.slice(-1000) }));
      return;
    }

    if (req.url?.startsWith("/api/diagnostics")) {
      const root = resolve(u0(req).searchParams.get("path") || config.cwd);
      try {
        const r = await runDiagnostics(root);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(r));
      } catch (e: any) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ problems: [], error: e?.message || String(e) }));
      }
      return;
    }

    if (req.url?.startsWith("/api/db")) {
      const u = new URL(req.url, "http://localhost");
      let payload: any;
      const action = u.searchParams.get("action");
      const dbPath = resolve(u.searchParams.get("path") || "");
      const extra = new Set((config.extraDirs || []).map((d) => resolve(d)));
      const allowed = (p: string) =>
        p.startsWith(config.cwd + "/") || p === config.cwd || [...extra].some((d) => p.startsWith(d + "/"));
      if (dbPath.startsWith(APP_ROOT + "/") || !allowed(dbPath)) {
        payload = { error: "That database is outside your workspace." };
      } else {
        try {
          payload = await (async () => {
          switch (action) {
            case "find":
              return { databases: findDatabases(u.searchParams.get("root") || config.cwd) };
            case "describe":
              return describeDatabase(dbPath);
            case "dump":
              return readSqlDump(dbPath);
            case "tables":
              return dbKind(dbPath) === "sql" ? { ...readSqlDump(dbPath), path: dbPath } : listTables(dbPath);
            case "schema":
              if (dbKind(dbPath) === "sql") {
                const d = readSqlDump(dbPath);
                const t = d.tables.find((x) => x.name === (u.searchParams.get("table") || ""));
                return {
                  columns: (t?.columns || []).map((n) => ({ name: n, type: "", notnull: 0, pk: 0, dflt: null })),
                  sql: t?.statement || "",
                };
              }
              return tableSchema(dbPath, u.searchParams.get("table") || "");
            case "query":
              return runQuery(dbPath, u.searchParams.get("sql") || "", Number(u.searchParams.get("limit")) || 200);
            case "update": {
              // This one is a POST, so the path arrives in the body — take it
              // from there rather than silently falling back to the folder.
              const body = await readBody(req);
              const p = resolve(body.path || dbPath);
              if (p.startsWith(APP_ROOT + "/") || !allowed(p)) return { error: "That database is outside your workspace." };
              return updateCell(p, body.table, body.pk || {}, body.column, body.value ?? null);
            }
            default:
              return { error: "Unknown database action." };
          }
          })();
        } catch (e: any) {
          // Corrupt file, locked database, bad SQL — report it, stay up.
          payload = { error: e?.message || String(e) };
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.url?.startsWith("/api/tools") || req.url?.startsWith("/api/market")) {
      const u = new URL(req.url, "http://localhost");
      let payload: any;
      try {
        if (req.url.startsWith("/api/tools")) {
          // What the agent can actually call right now — extensions included.
          payload = { tools: registry.all().map((t) => ({ name: t.name, description: t.description })) };
        } else if (req.url.startsWith("/api/market")) {
        const action = u.searchParams.get("action");
        const msg2: { id?: string } = req.method === "POST" ? await readBody(req) : {};
        mkdirSync(pluginsDir, { recursive: true });
        const fileFor = (id: string) => join(pluginsDir, `${id}.mjs`);
        if (action === "install") {
          const entry = CATALOG.find((c) => c.id === msg2.id);
          if (!entry) payload = { error: "Unknown extension." };
          else {
            writeFileSync(fileFor(entry.id), entry.source, "utf8");
            payload = { ok: true, installed: entry.id, restart: true };
          }
        } else if (action === "uninstall") {
          const target = msg2.id || "";
          for (const f of [fileFor(target), `${fileFor(target)}.disabled`]) {
            if (existsSync(f)) rmSync(f, { force: true });
          }
          payload = { ok: true, installed: msg2.id, restart: true };
        } else if (action === "toggle") {
          const id = msg2.id || "";
          const on = join(pluginsDir, `${id}.mjs`);
          const off = `${on}.disabled`;
          if (existsSync(off)) renameSync(off, on);
          else if (existsSync(on)) renameSync(on, off);
          payload = { ok: true, enabled: existsSync(on), restart: true };
        } else {
          const files = existsSync(pluginsDir) ? readdirSync(pluginsDir) : [];
          const installed = new Set<string>();
          const enabled = new Set<string>();
          for (const f of files) {
            const base = f.replace(/\.mjs(\.disabled)?$/, "");
            installed.add(base);
            if (!f.endsWith(".disabled")) enabled.add(base);
          }
          payload = {
            extensions: CATALOG.map((c) => ({
              ...c,
              installed: installed.has(c.id),
              enabled: enabled.has(c.id),
            })),
            pluginsDir,
          };
        }
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    } else if (req.url?.startsWith("/api/image-proxy")) {
      // Relay public web images through the local server so hotlink-protected
      // hosts still render in chat and repeated views come from disk/memory.
      const u = new URL(req.url, "http://localhost");
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Use GET for image previews.");
        return;
      }
      await serveImageProxy(res, u.searchParams.get("url") || "");
      return;
    } else if (req.url?.startsWith("/api/office/")) {
      // Read/drive the in-chat Word, Excel, and PowerPoint editors. Files are
      // parsed and written on this machine; the JSON only carries document
      // content, never a path outside the workspace.
      const u = new URL(req.url, "http://localhost");
      const extra = new Set((config.extraDirs || []).map((dir) => resolve(dir)));
      const inWorkspace = (path: string) =>
        path === config.cwd ||
        path.startsWith(config.cwd + "/") ||
        [...extra].some((dir) => path === dir || path.startsWith(dir + "/"));
      try {
        if (u.pathname === "/api/office/save") {
          if (req.method !== "POST") throw new Error("Use POST to save a document.");
          const body = await readBody(req, 60 << 20);
          const target = resolve(config.cwd, String(body.path || ""));
          if (target.startsWith(APP_ROOT + "/") || !inWorkspace(target) || !officeKind(target)) {
            throw new Error("That document is outside your workspace.");
          }
          const result = await saveOfficeDocument(target, body);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ...result, path: officeRelativePath(config.cwd, target) }));
          return;
        }
        if (u.pathname === "/api/office/render") {
          const target = resolve(config.cwd, u.searchParams.get("path") || "");
          if (target.startsWith(APP_ROOT + "/") || !inWorkspace(target) || !officeKind(target)) {
            throw new Error("That document is outside your workspace.");
          }
          const info = await stat(target);
          if (!info.isFile()) throw new Error("Not a file.");
          if (info.size > (40 << 20)) throw new Error("That document is too large to load.");
          const { buffer, mime } = await officePreviewBuffer(target);
          res.writeHead(200, { "Content-Type": mime, "Content-Length": buffer.length, "Cache-Control": "no-store" });
          res.end(buffer);
          return;
        }
        if (u.pathname === "/api/office/file") {
          const target = resolve(config.cwd, u.searchParams.get("path") || "");
          if (target.startsWith(APP_ROOT + "/") || !inWorkspace(target) || !officeKind(target)) {
            throw new Error("That document is outside your workspace.");
          }
          const info = await stat(target);
          if (!info.isFile()) throw new Error("Not a file.");
          if (info.size > (40 << 20)) throw new Error("That document is too large to load.");
          const headers: Record<string, string | number> = {
            "Content-Type": MIME[extname(target).toLowerCase()] || "application/octet-stream",
            "Content-Length": info.size,
            "Cache-Control": "no-store",
          };
          if (u.searchParams.get("download") === "1") {
            headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(basename(target))}`;
          }
          res.writeHead(200, headers);
          res.end(await readFile(target));
          return;
        }
        if (u.pathname === "/api/office/read") {
          const target = resolve(config.cwd, u.searchParams.get("path") || "");
          if (target.startsWith(APP_ROOT + "/") || !inWorkspace(target) || !officeKind(target)) {
            throw new Error("That document is outside your workspace.");
          }
          const document = await readOfficeDocument(target);
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ...document, file: officeRelativePath(config.cwd, target) }));
          return;
        }
        throw new Error("Unknown document action.");
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    } else if (req.url?.startsWith("/api/fs/")) {
      const u = new URL(req.url, "http://localhost");
      const p = u.searchParams.get("path") || config.cwd;
      try {
        let payload: any;
        if (req.url.startsWith("/api/fs/list")) {
          payload = await listDir(p);
        } else if (req.url.startsWith("/api/fs/tree")) {
          payload = { tree: await readTree(p, Number(u.searchParams.get("depth")) || 4) };
        } else if (req.url.startsWith("/api/fs/read")) {
          payload = await readFileForViewer(p);
        } else if (req.url.startsWith("/api/fs/settings")) {
          // VS Code scopes settings per folder in .vscode/settings.json.
          // The IDE reads and writes them so each project keeps its own config.
          const dir = u.searchParams.get("path") || config.cwd;
          const file = join(resolve(dir), ".vscode", "settings.json");
          if (req.method === "POST") {
            const body = await readBody(req);
            const target = resolve(body.path || dir);
            if (target.startsWith(APP_ROOT + "/")) {
              payload = { error: "That folder is inside the app and is protected." };
            } else {
              mkdirSync(join(target, ".vscode"), { recursive: true });
              writeFileSync(join(target, ".vscode", "settings.json"), JSON.stringify(body.settings ?? {}, null, 2), "utf8");
              payload = { ok: true, settings: body.settings ?? {} };
            }
          } else {
            try {
              payload = { settings: JSON.parse(readFileSync(file, "utf8")) };
            } catch {
              payload = { settings: {} };
            }
          }
        } else if (req.url.startsWith("/api/fs/workspace")) {
          // .code-workspace files describe multi-root workspaces.
          const dir = resolve(u.searchParams.get("path") || config.cwd);
          try {
            const found = readdirSync(dir)
              .filter((f) => f.endsWith(".code-workspace"))
              .map((f) => {
                let folders: string[] = [];
                let name = f.replace(/\.code-workspace$/, "");
                try {
                  const w = JSON.parse(readFileSync(join(dir, f), "utf8"));
                  if (Array.isArray(w.folders)) folders = w.folders.map((x: any) => x.path);
                  if (w.folder) folders = [w.folder];
                  if (w.settings) name = w.settings["window.title"] || name;
                } catch {
                  /* ignore malformed workspace files */
                }
                return { file: join(dir, f), name, folders };
              });
            payload = { workspaces: found };
          } catch {
            payload = { workspaces: [] };
          }
        } else if (req.url.startsWith("/api/fs/op")) {
          // Explorer operations: create, rename, delete. Each one is held to the
          // same workspace guard as the agent's own file tools.
          const body = await readBody(req);
          const action = u.searchParams.get("action");
          const target = resolve(body.path || "");
          const extra = new Set((config.extraDirs || []).map((d) => resolve(d)));
          const allowed = (p: string) =>
            p.startsWith(config.cwd + "/") || p === config.cwd || [...extra].some((d) => p.startsWith(d + "/"));
          if (target.startsWith(APP_ROOT + "/") || target === APP_ROOT) {
            payload = { error: "That folder is inside the app and is protected." };
          } else if (!allowed(target)) {
            payload = { error: "That folder is outside your workspace." };
          } else if (action === "rename") {
            payload = await moveEntry(target, resolve(body.to || ""));
          } else if (action === "delete") {
            payload = await deleteEntry(target);
          } else if (action === "create") {
            payload = await createEntry(target, body.kind === "dir" ? "dir" : "file");
          } else {
            payload = { error: "Unknown operation." };
          }
        } else if (req.url.startsWith("/api/fs/write")) {
          // The IDE editor saves here. Same write-guard as the agent's tools.
          const body = await readBody(req);
          const target = resolve(String(body.path || ""));
          if (target === APP_ROOT || target.startsWith(APP_ROOT + "/")) {
            res.writeHead(403, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "That's Spyro Studio's own folder." }));
            return;
          }
          const parent = dirname(target);
          const granted = (config.extraDirs || []).some((d) => target === d || target.startsWith(d + "/"));
          if (parent !== config.cwd && !granted) {
            res.writeHead(403, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "That folder is outside your workspace." }));
            return;
          }
          payload = await writeTextFile(target, String(body.content ?? ""));
        } else if (req.url.startsWith("/api/fs/home")) {
          payload = { home: homeDir() };
        } else {
          res.writeHead(404);
          res.end("{}");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || String(err) }));
      }
      return;
    }

    // Spyro Max routes through Studio; its backend services can use
    // launcher-selected ports when the defaults are occupied.
    if (requestPath.startsWith("/max/")) {
      const maxPath = requestPath.slice("/max".length) || "/";
      const maxUrl = new URL(maxPath, "http://localhost");
      const targetPath = maxUrl.pathname; // already has /max stripped

      // Node Max backend (no Python dependency).
      if (targetPath.startsWith("/api/automation")) {
        const handled = await handleMaxAutomationHttp(req, res, targetPath, maxUrl.searchParams, maxNodeRuntime, config.cwd);
        if (handled) return;
      }
      if (await handleMaxProfilesHttp(req, res, targetPath)) return;
      // Home/file picker endpoints used by Max UI.
      if (targetPath === "/api/file/home" && (req.method||"GET")==="GET") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ home: process.env.HOME || require("node:os").homedir() }));
        return;
      }
      if (targetPath === "/api/file/search_subdirs" && (req.method||"GET")==="GET") {
        const base = maxUrl.searchParams.get("path") || process.env.HOME || require("node:os").homedir();
        try {
          const fs = await import("node:fs/promises");
          const pathMod = await import("node:path");
          const abs = pathMod.resolve(base);
          const entries = await fs.readdir(abs, { withFileTypes: true });
          const dirs = entries.filter((e)=>e.isDirectory() && !e.name.startsWith('.')).slice(0,200).map((e)=>({ name: e.name, path: pathMod.join(abs, e.name), is_dir: true }));
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ subdirs: dirs, path: abs }));
        } catch {
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ subdirs: [], path: base }));
        }
        return;
      }
      if (handleMaxServerInfoHttp(req, res, targetPath)) return;
      if (await handleMaxLlmCatalogHttp(
        req,
        res,
        targetPath,
        maxUrl.searchParams,
        config,
        DEFAULT_BASE_URLS,
        listModels,
        readMaxSessionApiKeys,
      )) return;
      if (await handleMaxBashHttp(
        req,
        res,
        targetPath,
        maxUrl.searchParams,
        config.cwd,
        maxBashEventStore,
        shells,
        readMaxSessionApiKeys,
      )) return;
      if (handleMaxToolsHttp(
        req,
        res,
        targetPath,
        registry.all().map(({ name, description }) => ({ name, description })),
        readMaxSessionApiKeys,
      )) return;
      if (await handleMaxWorkspaceHttp(
        req,
        res,
        targetPath,
        maxUrl.searchParams,
        maxNodeRuntime,
        readMaxSessionApiKeys,
      )) return;
      if (targetPath.startsWith("/api/conversations")) {
        const handled = await handleMaxConversationHttp(
          req,
          res,
          targetPath,
          maxUrl.searchParams,
          maxNodeRuntime,
          readMaxSessionApiKeys,
        );
        if (handled) return;
        res.writeHead(501, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ detail: `Node Max runtime does not implement ${req.method || "GET"} ${targetPath}.` }));
        return;
      }
      if (["/health", "/ready", "/alive"].includes(targetPath)) {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({
          status: "ok",
          version: getAppVersion(),
          runtime: "spyro-node",
          ready: true,
        }));
        return;
      }
      if (targetPath === "/sockets") {
        // Socket endpoint is handled by the WS upgrade path.
        res.writeHead(426, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ detail: "WebSocket upgrade required." }));
        return;
      }
      if (targetPath.startsWith("/api")) {
        res.writeHead(501, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ detail: `Node Max runtime does not implement ${req.method || "GET"} ${targetPath}.` }));
        return;
      }

      // Serve static files from OpenHands/Spyro Max build.
      // /max-ui/* is an explicit alias used by desktop in-app navigation.
      const maxUiPrefix = targetPath === "/max-ui" || targetPath.startsWith("/max-ui/");
      if (maxUiPrefix) {
        const maxTarget = targetPath.slice("/max-ui".length) || "/";
        const filePath = join(MAX_BUILD_DIR, maxTarget === "/" ? "index.html" : maxTarget);
        try {
          let data: string | Buffer;
          try {
            data = await readFile(filePath, "utf8");
          } catch (error) {
            if (!maxTarget.startsWith("/assets/")) throw error;
            data = await readFile(join(MAX_BUILD_ASSET_DIR, maxTarget));
          }
          if (extname(maxTarget) === ".html" && typeof data === "string") {
            data = injectSessionApiKeyIntoHtml(data);
          }
          res.writeHead(200, { "Content-Type": MIME[extname(maxTarget)] || "text/html", "Cache-Control": "no-store" });
          res.end(data);
          return;
        } catch {
          let indexHtml = await readFile(join(MAX_BUILD_DIR, "index.html"), "utf8");
          indexHtml = injectSessionApiKeyIntoHtml(indexHtml);
          res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
          res.end(indexHtml);
          return;
        }
      }

      const filePath = join(MAX_BUILD_DIR, targetPath === "/" ? "index.html" : targetPath);
      try {
        let data: string | Buffer;
        try {
          data = await readFile(filePath, "utf8");
        } catch (error) {
          // In Vercel-style React Router layouts, client/index.html lives in
          // build/client while its hashed /assets files live in build/assets.
          if (!targetPath.startsWith("/assets/")) throw error;
          data = await readFile(join(MAX_BUILD_ASSET_DIR, targetPath));
        }
        // Inject the session API key into index.html so the Spyro Max frontend
        // can authenticate with the automation backend.
        // The key must match what dev-static.mjs passes to the automation
        // backend via AUTOMATION_LOCAL_API_KEY (~/.openhands/agent-canvas/api-key.txt).
        if (extname(targetPath) === ".html" && typeof data === "string") {
          data = injectSessionApiKeyIntoHtml(data);
        }
        res.writeHead(200, { "Content-Type": MIME[extname(targetPath)] || "text/html", "Cache-Control": "no-store" });
        res.end(data);
        return;
      } catch {
        // SPA fallback — let React Router handle the route
        let indexHtml = await readFile(join(MAX_BUILD_DIR, "index.html"), "utf8");
        indexHtml = injectSessionApiKeyIntoHtml(indexHtml);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
        res.end(indexHtml);
        return;
      }
    }

    let path = (req.url || "/").split("?")[0];

    // Desktop in-app app switch (root basename, no /max-ui prefix routing issues).
    if (path === "/max-ui" || path.startsWith("/max-ui/")) {
      const rest = path.slice("/max-ui".length) || "/";
      const search = new URL(req.url || "/", "http://localhost").search || "";
      res.writeHead(302, { "Set-Cookie": "spyro_ui=max; Path=/; SameSite=Lax", "Location": rest + search, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if (path === "/__main" || path === "/main-ui" || path === "/main-ui/") {
      res.writeHead(302, { "Set-Cookie": "spyro_ui=main; Path=/; SameSite=Lax", "Location": "/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    const cookie = String(req.headers.cookie || "");
    const wantsMax = /(?:^|;\s*)spyro_ui=max(?:;|$)/.test(cookie);

    if (path === "/") path = "/index.html";
    else if (path.endsWith("/")) path += "index.html";
    const filePath = join(webDist, path);
    const isSpaEntry = path === "/index.html";

    try {
      if (isSpaEntry && wantsMax && existsSync(join(MAX_BUILD_DIR, "index.html"))) {
        let indexHtml = await readFile(join(MAX_BUILD_DIR, "index.html"), "utf8");
        indexHtml = injectSessionApiKeyIntoHtml(indexHtml);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
        res.end(indexHtml);
        return;
      }
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(data);
    } catch {
      // Max UI assets are absolute (/assets/...). When in Max mode or coming from Max, fall back to Max build.
      const referer = String(req.headers.referer || "");
      const maybeMaxAsset = wantsMax || referer.includes("/max-ui");
      if (maybeMaxAsset) {
        try {
          const maxFile = join(MAX_BUILD_DIR, path);
          let data: string | Buffer;
          try {
            data = await readFile(maxFile, "utf8");
          } catch (error) {
            if (!path.startsWith("/assets/")) throw error;
            data = await readFile(join(MAX_BUILD_ASSET_DIR, path));
          }
          res.writeHead(200, { "Content-Type": MIME[extname(maxFile)] || "application/octet-stream", "Cache-Control": "no-store" });
          res.end(data);
          return;
        } catch {}
      }
      // SPA fallback: serve Max or Main index based on UI mode cookie.
      if (wantsMax && existsSync(join(MAX_BUILD_DIR, "index.html"))) {
        let indexHtml = await readFile(join(MAX_BUILD_DIR, "index.html"), "utf8");
        indexHtml = injectSessionApiKeyIntoHtml(indexHtml);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
        res.end(indexHtml);
        return;
      }
      if (existsSync(join(webDist, "index.html"))) {
        const html = await readFile(join(webDist, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(html);
      } else {
        res.writeHead(404);
        res.end("Not found. Build the web app with `npm run build`.");
      }
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  const maxWss = new WebSocketServer({ noServer: true });

  /**
   * Upgrades never reach the HTTP handler, so they are gated here. Windows on
   * this machine are always welcome. Remote ones only get in while a room is
   * open and the handshake carries its code — from `?room=` on the invite link
   * or the cookie that link set a moment earlier.
   */
  httpServer.on("upgrade", (req, socket, head) => {
    const proceed = () => {
      const pathname = new URL(req.url || "/", "http://localhost").pathname;
      if (pathname.startsWith("/max/sockets/session/") || pathname.startsWith("/sockets/session/")) {
        return maxWss.handleUpgrade(req, socket, head, (ws) => {
          attachMaxConversationSocket(ws, req.url || "/", maxNodeRuntime, readMaxSessionApiKeys);
        });
      }
      return wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    };
    if (isLoopback((socket as any).remoteAddress)) return proceed();
    // Hosted deployments: allow remote WS if SPYRO_AUTH_TOKEN is presented.
    const hostedToken = process.env.SPYRO_AUTH_TOKEN?.trim() || "";
    if (hostedToken) {
      const auth = req.headers.authorization;
      const tokenFromHeader = typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
      const q = (req.url || "").split("?")[1];
      const tokenFromQuery = q ? new URLSearchParams(q).get("token") : null;
      // Also check cookie
      let tokenFromCookie: string | null = null;
      const cookie = req.headers.cookie;
      if (cookie) {
        for (const part of cookie.split(";")) {
          const eq = part.indexOf("=");
          if (eq < 0) continue;
          if (part.slice(0, eq).trim() === "spyro_token") {
            tokenFromCookie = part.slice(eq + 1).trim();
          }
        }
      }
      if (tokenFromHeader === hostedToken || tokenFromQuery === hostedToken || tokenFromCookie === hostedToken) {
        return proceed();
      }
    }
    // Fall back to room mechanism (local dev).
    if (collab.verify(roomFromRequest(req))) return proceed();
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });

  wss.on("connection", (ws: WebSocket) => {
    const send = (msg: Record<string, any>) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };

    const local = isLoopback((ws as any)._socket?.remoteAddress);
    const member = collab.add(local ? "owner" : "viewer", local);
    memberOf.set(ws, member);
    clients.add(ws);

    const greet = () =>
      send({
        type: "hello",
        model: config.model,
        autoApprove: config.autoApprove,
        permissionMode: agent.getPermissionMode(),
        reasoningEffort: config.reasoningEffort || "auto",
        extraDirs: config.extraDirs || [],
        cwd: config.cwd,
        workspace: surface,
        isLocal: local,
        running,
        presets: DEFAULT_PRESETS,
        providers: DEFAULT_BASE_URLS,
        freeProviders: FREE_PROVIDER_INFO,
        platform: process.platform,
        shell: resolvedShell(),
        needsSetup: needsSetup(),
        plugins,
        get apiKeys() {
          return config.apiKeys;
        },
        skills: skills.list().map((s) => ({ name: s.name, description: s.description })),
        tasks: tasks.list(),
        crons: crons.list(),
        sessions: sessionsPayload(),
        currentSessionId: currentSession.id,
        permissions: permissions.getRules(),
        shells: listShells(),
        commands: commands.list().map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint })),
        agents: agents.list().map((a) => ({ name: a.name, description: a.description, title: a.title, traits: a.traits, avatar: a.avatar, beta: a.beta ?? true, tools: a.tools, model: a.model })),
        mcpServers: mcp.servers(),
        outputStyles: outputStyles.list().map((s) => ({ name: s.name, description: s.description })),
        outputStyle: outputStyleName,
        collab: collab.state(),
        you: member.id,
      });

    greet();
    broadcastCollab();
    if (local) {
      for (const [id, pending] of approvals) send({ type: "approval_request", id, ...pending.request });
      for (const [id, pending] of asks) send({ type: "ask_request", id, questions: pending.questions });
    }

    ws.on("message", async (raw) => {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const me = memberOf.get(ws);
      if (me) me.lastSeen = Date.now();

      // --- collaboration ---------------------------------------------------
      if (msg.type === "collab_hello") {
        if (me) {
          if (!collab.get(me.id)) collab.rejoin(me);
          collab.rename(me.id, msg.name || me.name);
        }
        send({ type: "collab_state", ...collab.state(), you: me?.id ?? null });
        broadcastExcept(ws, { type: "collab_state", ...collab.state() });
        return;
      }

      if (msg.type === "collab_focus") {
        if (me) collab.focus(me.id, msg.file ?? null, msg.line ?? null);
        broadcastCollab();
        return;
      }

      if (msg.type === "collab_leave") {
        if (me) {
          collab.remove(me.id);
          if (!me.local) me.role = "viewer";
        }
        broadcastCollab();
        return;
      }

      // Host-only switches: open/close the room, hand out edit rights,
      // freeze the session for everyone but the host.
      if (
        msg.type === "collab_create_room" ||
        msg.type === "collab_close_room" ||
        msg.type === "collab_set_role" ||
        msg.type === "collab_set_readonly"
      ) {
        if (!me || me.role !== "owner") {
          send({ type: "error", message: "Only the host can change collaboration settings." });
          return;
        }
        if (msg.type === "collab_create_room") {
          collab.createRoom();
        } else if (msg.type === "collab_close_room") {
          closeCollabRoom();
        } else if (msg.type === "collab_set_role") {
          if (msg.id !== me.id) collab.setRole(msg.id, msg.role);
        } else if (msg.type === "collab_set_readonly") {
          collab.readOnly = !!msg.value;
        }
        broadcastCollab();
        send({ type: "collab_state", ...collab.state(), you: me.id });
        return;
      }

      // Everything below mutates the session, so a viewer stops here. The
      // list is an allow-list: an unknown message type is denied by default.
      if (me && !mayWrite(ws) && !VIEWER_MESSAGES.has(msg.type)) {
        send({ type: "error", message: `View-only access — ${msg.type} refused. Ask the host to allow editing.` });
        return;
      }

      if (msg.type === "set_model") {
        try {
          const prov = msg.model.provider;
          let key: string | undefined;
          if (msg.model.apiKey === undefined) {
            key = config.apiKeys[prov];
          } else if (msg.model.apiKey === "") {
            delete config.apiKeys[prov];
            key = undefined;
          } else {
            config.apiKeys[prov] = msg.model.apiKey;
            key = msg.model.apiKey;
          }
          config.model = { ...msg.model, apiKey: key };
          provider = createProvider(config.model, config.reasoningEffort);
          agent.setProvider(provider);
          saveModelConfig(config.model, config.apiKeys);
          send({ type: "model_updated", model: config.model, apiKeys: config.apiKeys });
        } catch (err: any) {
          send({ type: "error", message: err.message });
        }
        return;
      }

      if (msg.type === "set_auto_approve") {
        config.autoApprove = msg.value;
        (agent as any).opts.autoApprove = msg.value;
        // /auto is the coarse toggle; keep it consistent with the fine-grained
        // permission mode so the two can't disagree.
        const mode: PermissionMode = msg.value ? "bypass" : "default";
        config.permissionMode = mode;
        agent.setPermissionMode(mode);
        writeConfigFile({ permissionMode: mode, autoApprove: msg.value });
        broadcast({ type: "permission_mode", mode, autoApprove: msg.value, planMode: false });
        send({ type: "auto_approve_updated", value: msg.value });
        return;
      }

      if (msg.type === "reset") {
        agent.reset();
        send({ type: "reset_done" });
        send({ type: "todos", todos: [] });
        return;
      }

      if (msg.type === "set_cwd") {
        try {
          const abs = resolve(msg.path);
          const s = await stat(abs);
          if (!s.isDirectory()) throw new Error("Not a directory");
          if (abs === APP_ROOT || abs.startsWith(APP_ROOT + "/")) {
            send({
              type: "error",
              message:
                "That's Spyro Studio's own folder. Pick a different working directory (e.g. your claude-projects folder) so the agent can't edit the app itself.",
            });
            return;
          }
          config.cwd = abs;
          currentSession.cwd = abs;
          currentSession.workspace = surface;
          sessions.activate(currentSession);
          agent.setCwd(abs);
          watcher.watch(abs);
          writeConfigFile({ cwd: abs });
          hooks.load(abs);
          try { applyPermissionsForCwd(abs); } catch {}
          try {
            await memory.load(abs);
          } catch {}
          send({ type: "cwd_updated", cwd: abs });
          await reloadWorkspaceTools(abs);
          broadcastCommands();
          broadcastAgents();
          broadcast({
            type: "skills",
            skills: skills.list().map((sk) => ({ name: sk.name, description: sk.description })),
          });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "force_compact") {
        try {
          const note = await agent.forceCompact();
          send({ type: "compact_done", note });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "approval_response") {
        const pending = approvals.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          pending.resolve({
            approved: msg.approved,
            ...(msg.approved && typeof msg.sudoPassword === "string" ? { sudoPassword: msg.sudoPassword } : {}),
          });
          approvals.delete(msg.id);
        }
        broadcastSessions();
        return;
      }

      if (msg.type === "cancel") {
        controller?.abort();
        // A team member can be waiting for a permission or question response.
        // Resolve those waits on cancellation so the orchestration promise
        // unwinds and no later specialist request can be scheduled.
        for (const pending of approvals.values()) {
          clearTimeout(pending.timer);
          pending.resolve({ approved: false });
        }
        approvals.clear();
        for (const pending of asks.values()) {
          clearTimeout(pending.timer);
          pending.resolve([]);
        }
        asks.clear();
        send({ type: "cancelled" });
        broadcastSessions();
        return;
      }

      if (msg.type === "get_state") {
        send(statePayload());
        return;
      }

      if (msg.type === "get_context") {
        send({
          type: "context",
          context: agent.contextInfo(),
          usage: sessionUsage,
          cost: sessionCost,
          model: provider.model,
          provider: provider.name,
        });
        return;
      }

      if (msg.type === "get_statusline") {
        sendStatusLine().catch(() => send({ type: "statusline", text: "" }));
        return;
      }

      if (msg.type === "set_statusline") {
        const command = typeof msg.command === "string" ? msg.command.trim() : "";
        config.statusLine = command ? { type: "command", command } : undefined;
        writeConfigFile({ statusLine: config.statusLine });
        broadcast({ type: "statusline_config", command });
        sendStatusLine().catch(() => {});
        return;
      }

      if (msg.type === "hooks_list") {
        send({ type: "hooks", hooks: hooks.list() });
        return;
      }

      if (msg.type === "mcp_list") {
        send({
          type: "mcp",
          servers: mcp.servers(),
          tools: mcp.allTools().map((t) => ({
            name: t.name,
            server: t.server,
            description: t.description,
          })),
          resources: mcp.allResources().map((r) => ({ name: r.name, server: r.server, uri: r.uri })),
          prompts: mcp.allPrompts().map((p) => ({ name: p.name, server: p.server })),
        });
        return;
      }

      if (msg.type === "mcp_reload") {
        if (running) {
          send({ type: "error", message: "Wait for the current chat run to finish before reconnecting MCP servers." });
          return;
        }
        await reloadWorkspaceTools(config.cwd);
        broadcastCommands();
        broadcastAgents();
        broadcast({
          type: "mcp",
          servers: mcp.servers(),
          tools: mcp.allTools().map((t) => ({ name: t.name, server: t.server, description: t.description })),
          resources: mcp.allResources().map((r) => ({ name: r.name, server: r.server, uri: r.uri })),
          prompts: mcp.allPrompts().map((p) => ({ name: p.name, server: p.server })),
        });
        broadcastState();
        return;
      }

      if (msg.type === "set_permissions") {
        try {
          permissions.update(msg.permissions);
          config.permissions = msg.permissions;
          userPermissionRules = msg.permissions;
          writeConfigFile({ permissions: msg.permissions });
          broadcast({ type: "permissions", permissions: permissions.getRules() });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "list_sessions") {
        send({ type: "sessions", sessions: sessionsPayload() });
        return;
      }

      if (msg.type === "swap_surface") {
        if (running) {
          send({ type: "error", message: "Stop the current run before switching workspaces." });
          return;
        }
        try {
          await parkSurface(msg.surface);
        } catch (err: any) {
          send({ type: "error", message: err?.message || "Could not switch workspace." });
          // Resolve client waiter path by reporting current surface/session state.
          broadcast({ type: "surface", surface, cwd: config.cwd });
          send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: currentSession.todos, summary: currentSession.summary, workspace: currentSession.workspace || "legacy", surface, cwd: currentSession.cwd });
        }
        return;
      }

      if (msg.type === "new_session") {
        if (running) {
          send({ type: "error", message: "Stop the current run before starting another session." });
          return;
        }
        if (msg.workspace && msg.workspace !== surface) await parkSurface(msg.workspace, false);
        sessionCost = 0;
        broadcast({ type: "cost_reset" });
        if (!msg.preserveCwd) {
          config.cwd = createIsolatedSessionCwd(surface === "build" ? "build" : "ask");
          agent.setCwd(config.cwd);
          watcher.watch(config.cwd);
          applyPermissionsForCwd(config.cwd);
          await reloadWorkspaceTools(config.cwd);
        }
        currentSession = sessions.create(config.cwd, surface);
        sessions.activate(currentSession);
        agent.reset();
        agent.setCwd(config.cwd);
        send({ type: "session_loaded", id: currentSession.id, messages: [], todos: [], workspace: surface, surface, cwd: config.cwd });
        send({ type: "todos", todos: [] });
        broadcastSessions();
        return;
      }

      if (msg.type === "load_session") {
        if (msg.id === currentSession.id) {
          const liveState = agent.exportState();
          currentSession.messages = liveState.messages;
          currentSession.summary = liveState.summary;
          currentSession.todos = liveState.todos;
          currentSession.cwd = config.cwd;
          currentSession.workspace = surface;
          sessions.save(currentSession, true);
          send({ type: "session_loaded", id: currentSession.id, messages: liveState.messages, todos: liveState.todos, summary: liveState.summary, workspace: surface, surface, cwd: config.cwd });
          return;
        }
        if (running) {
          send({ type: "error", message: "Stop the current run before loading another session." });
          return;
        }
        const data = sessions.load(msg.id);
        if (!data) {
          send({ type: "error", message: "Session not found." });
          return;
        }
        const dataWorkspace = data.workspace || "legacy";
        const targetSurface = dataWorkspace === "legacy" ? "ask" : dataWorkspace;
        if (targetSurface !== surface) await parkSurface(targetSurface, false);
        currentSession = data;
        sessions.activate(currentSession);
        sessionCost = 0;
        broadcast({ type: "cost_reset" });
        agent.importState(data);
        if (data.cwd) {
          config.cwd = data.cwd;
          agent.setCwd(data.cwd);
          writeConfigFile({ cwd: data.cwd });
          hooks.load(data.cwd);
          try {
            await memory.load(data.cwd);
          } catch {}
          await reloadWorkspaceTools(data.cwd);
          send({ type: "cwd_updated", cwd: data.cwd });
          broadcastCommands();
          broadcastAgents();
        }
        send({
          type: "session_loaded",
          id: data.id,
          messages: data.messages,
          todos: data.todos || [],
          summary: data.summary,
          workspace: dataWorkspace,
          surface,
          cwd: data.cwd,
        });
        send({ type: "todos", todos: data.todos || [] });
        return;
      }

      if (msg.type === "delete_session") {
        sessions.delete(msg.id);
        broadcastSessions();
        return;
      }

      if (msg.type === "kill_shell") {
        if (String(msg.id).startsWith("pty:")) ptys.kill(String(msg.id).slice(4));
        else shells.kill(msg.id);
        broadcastShells();
        send({ type: "pty_sessions", sessions: ptys.list() });
        return;
      }

      if (msg.type === "ask_response") {
        const pending = asks.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          pending.resolve(Array.isArray(msg.answers) ? msg.answers : []);
          asks.delete(msg.id);
        }
        broadcastSessions();
        return;
      }

      if (msg.type === "get_commands") {
        send({ type: "commands", commands: commands.list().map((c) => ({
          name: c.name,
          description: c.description,
          argumentHint: c.argumentHint,
          allowedTools: c.allowedTools,
          model: c.model,
        })) });
        return;
      }

      // ---- IDE terminal -------------------------------------------------
      // A real terminal: start a command in the open folder and stream its
      // output back incrementally, instead of only showing it once it ends.
      if (msg.type === "shell_start") {
        const terminationRisk = processTerminationRisk(msg.command);
        if (terminationRisk) {
          send({ type: "shell_output", terminalId: msg.terminalId, id: null, output: `$ ${msg.command}\nBlocked by Spyro's process safety guard: ${terminationRisk}. Use Spyro's managed Stop control instead.\n`, done: true, exitCode: 1 });
          return;
        }
        const reservedPort = [...explicitPortsFromCommand(msg.command)].find((port) => spyroReservedPorts().has(port));
        const commandPort = portFromCommand(msg.command);
        if (reservedPort || (commandPort && spyroReservedPorts().has(commandPort))) {
          const port = reservedPort || commandPort;
          send({ type: "shell_output", terminalId: msg.terminalId, id: null, output: `$ ${msg.command}\nBlocked: localhost port ${port} belongs to Spyro. Choose another port for project processes.\n`, done: true, exitCode: 1 });
          return;
        }
        // The integrated terminal is the user's own shell — it is deliberately
        // not confined to the workspace. But Spyro Studio's own installation is
        // off limits everywhere, including here, so it cannot rewrite itself.
        if (msg.command.includes(APP_ROOT)) {
          send({
            type: "shell_output",
            terminalId: msg.terminalId,
            id: null,
            output: `$ ${msg.command}\nBlocked: the app's own installation folder is protected. Open a project folder and run your command there instead.\n`,
            done: true,
            exitCode: 1,
          });
          return;
        }
        const dir = msg.cwd && existsSync(msg.cwd) && statSync(msg.cwd).isDirectory() ? msg.cwd : config.cwd;

        // A terminal keeps its working directory between commands. Each command
        // runs in its own shell here, so a bare `cd` is handled by us and the
        // new directory is reported back for the next command to use.
        const cdMatch = /^\s*cd(?:\s+([\s\S]+?))?\s*$/.exec(msg.command);
        if (cdMatch) {
          const raw = (cdMatch[1] || "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2");
          const home = homedir();
          const next = !raw ? home : raw.startsWith("~") ? raw.replace(/^~/, home) : resolve(dir, raw);
          const isDir = existsSync(next) && (() => { try { return statSync(next).isDirectory(); } catch { return false; } })();
          if (isDir) {
            send({ type: "shell_output", terminalId: msg.terminalId, id: null, output: "", done: true, exitCode: 0 });
            send({ type: "shell_cwd", terminalId: msg.terminalId, cwd: next });
          } else {
            send({ type: "shell_output", terminalId: msg.terminalId, id: null, output: `cd: no such directory: ${raw}\n`, done: true, exitCode: 1 });
          }
          return;
        }

        try {
          const needsSudoPassword = /^\s*sudo\b/.test(msg.command);
          const sudoPassword = needsSudoPassword && typeof msg.sudoPassword === "string"
            ? msg.sudoPassword
            : undefined;
          const h = shells.start(msg.command, dir, 15 * 60 * 1000, undefined, sudoPassword);
          const first = shells.read(h.id, 0);
          send({ type: "shell_output", terminalId: msg.terminalId, id: h.id, output: first?.output || "", done: false, exitCode: null });
          // Pump output until the process exits, then stop.
          const pump = async () => {
            let offset = first?.readOffset || 0;
            while (true) {
              await sleep(350);
              const r = shells.read(h.id, offset);
              if (!r) break;
              offset = r.readOffset;
              if (r.output) {
                notePorts(msg.command, r.output);
                broadcast({ type: "shell_output", terminalId: msg.terminalId, id: h.id, output: r.output, done: r.done, exitCode: r.exitCode });
              }
              if (r.done) {
                broadcast({
                  type: "shell_output",
                  terminalId: msg.terminalId,
                  id: h.id,
                  output: r.exitCode !== null && r.exitCode !== 0
                    ? `\n[command failed with exit code ${r.exitCode}]\n`
                    : "",
                  done: true,
                  exitCode: r.exitCode,
                });
                break;
              }
            }
            broadcastState();
          };
          void pump();
        } catch (e: any) {
          send({ type: "shell_output", terminalId: msg.terminalId, id: null, output: `${msg.command}\n${e?.message || e}\n`, done: true, exitCode: 1 });
        }
        return;
      }

      if (msg.type === "shell_read") {
        if (String(msg.id).startsWith("pty:")) {
          const r = ptys.read(String(msg.id).slice(4), msg.offset);
          if (r) send({ type: "shell_output", terminalId: msg.terminalId, id: msg.id, output: r.output, done: r.done, exitCode: r.exitCode });
        } else {
          const r = shells.read(msg.id, msg.offset);
          if (r) send({ type: "shell_output", terminalId: msg.terminalId, id: msg.id, output: r.output, done: r.done, exitCode: r.exitCode });
        }
        return;
      }

      if (msg.type === "shell_kill") {
        if (String(msg.id).startsWith("pty:")) {
          ptys.kill(String(msg.id).slice(4));
          send({ type: "pty_sessions", sessions: ptys.list() });
        } else {
          // Ctrl+C arrives as SIGINT (graceful, with a forced fallback); the Stop
          // button sends no signal and gets the old immediate SIGKILL.
          shells.kill(msg.id, msg.signal === "SIGINT" ? "SIGINT" : "SIGKILL");
        }
        return;
      }

      if (msg.type === "shell_input") {
        const ok = shells.write(msg.id, String(msg.input || ""));
        if (!ok) send({ type: "error", message: "Shell is not accepting input (not running)." });
        return;
      }

      if (msg.type === "pty_start") {
        const id = String(msg.id || "pty-main");
        const cwd = typeof msg.cwd === "string" && msg.cwd ? msg.cwd : config.cwd;
        try {
          const { session, created } = await ptys.start(id, cwd, msg.cols || 120, msg.rows || 30);
          if (created) {
            session.proc.onData((data: string) => send({ type: "pty_output", id, data }));
            session.proc.onExit(({ exitCode }: { exitCode: number }) => { send({ type: "pty_exit", id, exitCode }); send({ type: "pty_sessions", sessions: ptys.list() }); });
          }
          send({ type: "pty_started", id, cwd, replay: session.output.slice(-20_000) });
          send({ type: "pty_sessions", sessions: ptys.list() });
        } catch (e) {
          send({ type: "error", message: `PTY start failed: ${e instanceof Error ? e.message : String(e)}` });
        }
        return;
      }
      if (msg.type === "pty_input") {
        if (!ptys.write(String(msg.id), String(msg.input || ""))) send({ type: "error", message: "PTY session not running (it may have exited or been lost after restart)." });
        return;
      }
      if (msg.type === "pty_resize") {
        if (!ptys.resize(String(msg.id), Number(msg.cols || 120), Number(msg.rows || 30))) send({ type: "error", message: "PTY session not running (it may have exited or been lost after restart)." });
        return;
      }
      if (msg.type === "pty_kill") {
        ptys.kill(String(msg.id));
        send({ type: "pty_sessions", sessions: ptys.list() });
        return;
      }
      if (msg.type === "pty_list") {
        send({ type: "pty_sessions", sessions: ptys.list() });
        return;
      }

      if (msg.type === "run_command") {
        const c = commands.get(msg.name);
        if (!c) {
          send({ type: "error", message: `Unknown command: /${msg.name}` });
          return;
        }
        const text = commands.expand(c.name, msg.args || "");
        // Restrict the agent to the command's allowed tools for this run.
        let applied = false;
        if (c.allowedTools?.length) {
          agent.setToolRegistry(subsetRegistry(registry, c.allowedTools));
          applied = true;
        }
        try {
          await runAgent(text);
        } finally {
          if (applied) agent.setToolRegistry(registry);
        }
        return;
      }

      if (msg.type === "plugin_list") {
        await broadcastPlugins();
        return;
      }

      if (msg.type === "plugin_add_marketplace") {
        try {
          await pluginMgr.addMarketplace(msg.repo);
          await broadcastPlugins();
          await broadcast({ type: "notification", title: "Marketplace added", level: "success" });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "plugin_remove_marketplace") {
          await pluginMgr.removeMarketplace(msg.name);
        await broadcastPlugins();
        return;
      }

      if (msg.type === "plugin_install") {
        try {
          const installed = await pluginMgr.install(msg.name, msg.marketplace);
          await reloadWorkspaceTools(config.cwd);
          broadcastCommands();
          broadcastAgents();
          await broadcastPlugins();
          send({
            type: "notification",
            title: "Plugin installed",
            body: installed.name,
            level: "success",
          });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "plugin_uninstall") {
        await pluginMgr.uninstall(msg.name);
        await reloadWorkspaceTools(config.cwd);
        broadcastCommands();
        broadcastAgents();
        await broadcastPlugins();
        return;
      }

      if (msg.type === "plugin_toggle") {
        await pluginMgr.setEnabled(msg.name, msg.enabled);
        await reloadWorkspaceTools(config.cwd);
        broadcastCommands();
        broadcastAgents();
        await broadcastPlugins();
        return;
      }

      if (msg.type === "add_dir" || msg.type === "remove_dir") {
        const adding = msg.type === "add_dir";
        try {
          const abs = resolve(msg.path);
          if (!existsSync(abs) || !(await stat(abs)).isDirectory()) {
            send({ type: "error", message: `Not a folder: ${abs}` });
            return;
          }
          if (abs === APP_ROOT || abs.startsWith(APP_ROOT + "/")) {
            send({
              type: "error",
              message:
                "That's Spyro Studio's own folder. The agent must never be able to edit the app itself.",
            });
            return;
          }
          const cur = config.extraDirs || [];
          const next = adding
            ? [...new Set([...cur, abs])]
            : cur.filter((d) => d !== abs);
          config.extraDirs = next;
          writeConfigFile({ extraDirs: next });
          broadcast({ type: "extra_dirs", dirs: next });
          return;
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
          return;
        }
      }

      if (msg.type === "set_reasoning_effort") {
        config.reasoningEffort = msg.effort;
        writeConfigFile({ reasoningEffort: msg.effort });
        provider = createProvider(config.model, msg.effort);
        (agent as any).provider = provider;
        broadcast({ type: "reasoning_effort", effort: msg.effort });
        return;
      }

      if (msg.type === "edit_message") {
        if (running) {
          send({ type: "error", message: "Cannot edit a message while the agent is running." });
          return;
        }
        const msgs = agent.exportState().messages;
        const idx = msgs.findIndex((m: any) => m.client_id === msg.messageId);
        if (idx === -1) {
          send({ type: "error", message: "That message is no longer in the conversation history." });
          return;
        }
        // Drop the original turn and everything the agent said after it, so
        // the re-run starts from the same point the user edited.
        agent.importState({
          messages: msgs.slice(0, idx),
          summary: agent.exportState().summary,
          todos: agent.exportState().todos,
        });
        send({ type: "message_edited", messageId: msg.messageId, text: msg.text });
        await runAgent(msg.text);
        return;
      }

      if (msg.type === "set_permission_mode") {
        const mode = msg.mode;
        const { autoApprove, planMode } = resolvePermissionMode(mode);
        config.permissionMode = mode;
        config.autoApprove = autoApprove;
        agent.setPermissionMode(mode);
        // Persist so the choice survives a restart.
        writeConfigFile({ permissionMode: mode, autoApprove });
        broadcast({ type: "permission_mode", mode, autoApprove, planMode });
        return;
      }

      if (msg.type === "set_plan_mode") {
        agent.setPlanMode(msg.enabled);
        broadcast({ type: "plan_mode", enabled: msg.enabled });
        return;
      }

      if (msg.type === "checkpoint_list") {
        send({ type: "checkpoints", checkpoints: checkpointSummaries(currentSession.id) });
        return;
      }

      if (msg.type === "checkpoint_rewind") {
        const cp = checkpoints.get(currentSession.id, msg.id);
        if (!cp) {
          send({ type: "error", message: "Checkpoint not found." });
          return;
        }
        if (running) {
          send({ type: "error", message: "Cannot rewind while the agent is running." });
          return;
        }
        agent.importState({
          messages: cp.messages.map((m: any) => ({ ...m })),
          summary: cp.summary,
          todos: cp.todos || [],
        });
        // Restore the working tree to match this checkpoint.
        let fileReport: { restored: string[]; created: string[]; deleted: string[]; skipped: string[] } | null = null;
        try {
          fileReport = snapshots.restore(cp.files || {});
        } catch (err: any) {
          send({ type: "error", message: `File rewind failed: ${err?.message || String(err)}` });
        }
        currentSession.messages = agent.exportState().messages;
        currentSession.summary = agent.exportState().summary;
        currentSession.todos = agent.exportState().todos;
        sessions.save(currentSession);
        broadcastSessions();
        send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: currentSession.todos });
        if (fileReport) {
          const lines: string[] = [];
          if (fileReport.restored.length) lines.push(`Restored ${fileReport.restored.length} file(s): ${fileReport.restored.join(", ")}`);
          if (fileReport.deleted.length) lines.push(`Removed ${fileReport.deleted.length} file(s) created after this checkpoint: ${fileReport.deleted.join(", ")}`);
          if (fileReport.skipped.length) lines.push(`Skipped ${fileReport.skipped.length} (binary/too large).`);
          broadcast({
            type: "notification",
            title: "Rewound",
            body: lines.length ? lines.join("\n") : "Conversation restored; no file changes to undo.",
            level: "info",
          });
        }
        broadcast({ type: "checkpoints", checkpoints: checkpointSummaries(currentSession.id) });
        return;
      }

      if (msg.type === "set_output_style") {
        outputStyleName = msg.name || "";
        broadcastOutputStyles();
        return;
      }

      if (msg.type === "plugin_update") {
        try {
          const results = msg.name
            ? [await pluginMgr.update(msg.name)]
            : await pluginMgr.updateAll();
          await reloadWorkspaceTools(config.cwd);
          broadcastCommands();
          broadcastAgents();
          await broadcastPlugins();
          const okCount = results.filter((r) => r.status === "updated").length;
          const failed = results.filter((r) => r.status === "failed");
          send({
            type: "notification",
            title: msg.name ? "Plugin update" : "Plugins updated",
            body: failed.length
              ? `${okCount} updated, ${failed.length} failed: ${failed.map((f) => `${f.name} (${f.error})`).join("; ")}`
              : `${okCount} of ${results.length} updated`,
            level: failed.length ? "warning" : "success",
          });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "mcp_oauth_status") {
        const configs = await loadMcpConfig(config.cwd);
        const statuses = await Promise.all(Object.entries(configs)
          .filter(([, cfg]) => cfg.url)
          .map(async ([name, cfg]) => {
            const stored = !!getToken(name)?.access_token;
            const githubCli = name === "github" && cfg.url && new URL(cfg.url).hostname === "api.githubcopilot.com"
              ? !!(await githubCliToken())
              : false;
            return {
              server: name,
              url: cfg.url,
              authenticated: stored || githubCli,
              authMethod: stored ? "oauth" : githubCli ? "github-cli" : undefined,
            };
          }));
        send({ type: "mcp_oauth_status", servers: statuses });
        return;
      }

      if (msg.type === "mcp_oauth_start") {
        try {
          const configs = await loadMcpConfig(config.cwd);
          const cfg = configs[msg.server];
          if (!cfg?.url) {
            send({ type: "error", message: `MCP server "${msg.server}" is not configured with a url.` });
            return;
          }
          const redirectUri = msg.redirectUri || `http://localhost:${config.port}/oauth/callback`;
          const metadata = await discoverAuth(cfg.url);
          const reg = await registerClient(metadata, redirectUri);
          const { verifier, challenge } = pkce();
          const pending: PendingAuth = {
            server: msg.server,
            verifier,
            challenge,
            state: randomState(),
            redirectUri,
            metadata,
            clientId: reg?.clientId,
            clientSecret: reg?.clientSecret,
            createdAt: Date.now(),
          };
          pendingAuth.set(msg.server, pending);
          if (!pending.clientId) {
            send({
              type: "mcp_oauth_need_client",
              server: msg.server,
              metadata,
              redirectUri,
            });
            return;
          }
          send({
            type: "mcp_oauth_url",
            server: msg.server,
            url: buildAuthorizeUrl(pending, { clientId: pending.clientId, resource: cfg.url }),
            redirectUri,
          });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "mcp_oauth_callback") {
        const pending = pendingAuth.get(msg.server);
        if (!pending) {
          send({ type: "error", message: "No login in progress for that server. Start authorization again." });
          return;
        }
        try {
          const clientId = pending.clientId;
          if (!clientId) throw new Error("No client_id — supply one before completing login.");
          const code = parseCallback(msg.code, pending.state);
          const token = await exchangeCode(pending.metadata, pending, clientId, code, pending.clientSecret);
          setToken(msg.server, token);
          pendingAuth.delete(msg.server);
          send({ type: "mcp_oauth_done", server: msg.server });
          await reloadWorkspaceTools(config.cwd);
          registry.registerMcpTools(mcp.allTools());
          broadcast({ type: "mcp_tools", tools: mcp.allTools().map((t) => t.name) });
        } catch (err: any) {
          send({ type: "error", message: err?.message || String(err) });
        }
        return;
      }

      if (msg.type === "mcp_oauth_disconnect") {
        clearToken(msg.server);
        pendingAuth.delete(msg.server);
        send({ type: "mcp_oauth_done", server: msg.server });
        await reloadWorkspaceTools(config.cwd);
        return;
      }

      if (msg.type === "user_message") {
        if (msg.workspace && msg.workspace !== surface) await parkSurface(msg.workspace, !msg.newWorkspaceSession);
        if (msg.newWorkspaceSession) {
          sessionCost = 0;
          if (surface === "build") {
            config.cwd = createEmptyBuildCwd();
            agent.setCwd(config.cwd);
            watcher.watch(config.cwd);
            applyPermissionsForCwd(config.cwd);
            await reloadWorkspaceTools(config.cwd);
          }
          currentSession = sessions.create(config.cwd, surface);
          sessions.activate(currentSession);
          agent.reset();
          agent.setCwd(config.cwd);
          send({
            type: "session_loaded",
            id: currentSession.id,
            messages: [],
            todos: [],
            workspace: surface,
            surface,
            cwd: config.cwd,
            preserveClientId: msg.clientId,
          });
          broadcastSessions();
        }
        const hasVideoAttachment = Boolean(msg.documents?.some((file) => file.kind === "video"));
        const videoEditIntent = /\b(edit|editing|cut|trim|caption|subtitle|transcrib\w*|export|render|transition|color grade|reel|shorts)\b/i.test(msg.text || "") &&
          /\b(video|clip|footage|timeline|captions?|subtitles?)\b/i.test(msg.text || "");
        const wantsVideoWork = hasVideoAttachment || videoEditIntent;
        let agentText = msg.text;
        if (wantsVideoWork && !mcp.servers().some((server) => server.name === "openchatcut" && server.connected)) {
          await reloadWorkspaceTools(config.cwd);
          broadcast({
            type: "mcp",
            servers: mcp.servers(),
            tools: mcp.allTools().map((tool) => ({ name: tool.name, server: tool.server, description: tool.description })),
            resources: mcp.allResources().map((resource) => ({ name: resource.name, server: resource.server, uri: resource.uri })),
            prompts: mcp.allPrompts().map((prompt) => ({ name: prompt.name, server: prompt.server })),
          });
          broadcastState();
          if (!mcp.servers().some((server) => server.name === "openchatcut" && server.connected)) {
            agentText += "\n\n[Video editing connection status: OpenChatCut MCP is not connected. Tell the user the OpenChatCut editor must be running before Spyro can direct timeline edits. Ask them to start OpenChatCut and use Connect / refresh, then continue only after MCP tools are available. Do not claim that a video was edited or exported.]";
          }
        }
        // Everyone else in the room should see the question too — the sender
        // already rendered its own copy locally, so skip that one socket.
        broadcastExcept(ws, {
          type: "peer_message",
          id: msg.clientId || null,
          text: [msg.text, ...(msg.documents || []).map((file) => `📄 ${file.name}`)].filter(Boolean).join("\n"),
          member: me ? { id: me.id, name: me.name, color: me.color } : null,
        });
        const rawTxt = String(msg.text || "").trim();
        const lowerTxt = rawTxt.toLowerCase();
        const roleSet = rawTxt.match(/^(?:set|use|switch to)\s+(supervisor|researcher|builder|automation)\s+(?:mode|role)$/i) || rawTxt.match(/^(supervisor|researcher|builder|automation)\s+(?:mode|role)$/i);
        if (roleSet) {
          (config as any).agentRoleId = roleSet[1].toLowerCase();
          try { writeConfigFile(config as any); } catch {}
          const roleReply = `Agent role set to **${(config as any).agentRoleId}** ✅\n\nSpyro will now follow this role in the main agent. Try: "Build a simple landing page, research 3 competitor ideas, and tell me what to automate next. Use specialist roles."`;
          currentSession.messages.push({ role: "user", content: msg.text, timestamp: Date.now() } as any);
          currentSession.messages.push({ role: "assistant", content: roleReply, timestamp: Date.now() } as any);
          sessions.save(currentSession);
          send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: agent.exportState().todos, workspace: surface, surface, cwd: config.cwd, preserveClientId: msg.clientId });
          broadcastSessions();
          return;
        }
        if (/^(test supervisor mode|test subagents?|test multi agent)$/i.test(lowerTxt)) {
          (config as any).agentRoleId = 'supervisor'; try { writeConfigFile(config as any); } catch {}
          const supReply = `Supervisor mode enabled ✅\n\nNow try this prompt:\n"Build a simple landing page for a coffee shop, research 3 competitor ideas, and tell me what to automate next. Use specialist roles."\n\nExpected: supervisor breaks work into Research/Builder/Automation steps and reports results. Rate-limit retries/fallbacks are active.`;
          currentSession.messages.push({ role: "user", content: msg.text, timestamp: Date.now() } as any);
          currentSession.messages.push({ role: "assistant", content: supReply, timestamp: Date.now() } as any);
          sessions.save(currentSession);
          send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: agent.exportState().todos, workspace: surface, surface, cwd: config.cwd, preserveClientId: msg.clientId });
          broadcastSessions();
          return;
        }
        if (/^(enable web asset rules|test web asset rules|use web asset rules)$/i.test(lowerTxt)) {
          (config as any).webAssetRulesEnabled = true; try { writeConfigFile(config as any); } catch {}
          const reply = `Web asset rules enabled ✅ (zero-API-key pipeline)\n\nRules active for builds:\n- No placeholder/fake image URLs\n- No hand-drawn complex SVG art (use Lucide/Iconify)\n- Use keyless image search MCP + download locally to public/images, convert to webp when possible\n- Verify images load (naturalWidth > 0), mobile/contrast/cropping\n\nOptional MCP config (paste in Connectors → Import MCP JSON):\n{\n  "mcpServers": {\n    "visual_image_search": {"command":"npx","args":["-y","visual-image-search-mcp"]},\n    "image_downloader": {"command":"npx","args":["-y","mcp-image-downloader"]}\n  }\n}\n\nNow test with a build prompt like: "Build a modern coffee shop landing page with real local images and Lucide icons."`;
          currentSession.messages.push({ role: "user", content: msg.text, timestamp: Date.now() } as any);
          currentSession.messages.push({ role: "assistant", content: reply, timestamp: Date.now() } as any);
          sessions.save(currentSession);
          send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: agent.exportState().todos, workspace: surface, surface, cwd: config.cwd, preserveClientId: msg.clientId });
          broadcastSessions();
          return;
        }
        const tgSetup = await quickBuiltInReply(msg.text || "");
        if (tgSetup) {
          currentSession.messages.push({ role: "user", content: msg.text, timestamp: Date.now() } as any);
          currentSession.messages.push({ role: "assistant", content: tgSetup, timestamp: Date.now() } as any);
          sessions.save(currentSession);
          send({ type: "session_loaded", id: currentSession.id, messages: currentSession.messages, todos: agent.exportState().todos, workspace: surface, surface, cwd: config.cwd, preserveClientId: msg.clientId });
          broadcastSessions();
          return;
        }
        await runAgent(agentText, msg.images, msg.clientId, msg.mode === "build" ? "build" : "assistant", msg.documents);
      }
    });

    ws.on("close", () => {
      clients.delete(ws);
      const m = memberOf.get(ws);
      if (m) {
        collab.remove(m.id);
        broadcastCollab();
      }
      // Pending decisions remain attached to the run and are replayed to the
      // next local connection. Their timeouts keep abandoned runs bounded.
      // Keep an in-flight run alive across page refreshes. It autosaves while
      // working, and the next local client can reattach to this session.
      if (clients.size === 0) {
        hooks.run("SessionEnd", undefined, { cwd: config.cwd }).catch(() => {});
      }
    });
  });

  // A malformed request or a socket that drops mid-response must never take
  // the process down.
  httpServer.on("clientError", (_err, socket) => {
    try {
      socket.destroy();
    } catch {
      /* already gone */
    }
  });

  const onListening = () => {
    console.log(`\n  Spyro Studio running at http://localhost:${config.port}`);
    console.log(`  Working directory: ${config.cwd}`);
    startTelegramPolling();
    setBuilderRunner(async (text: string) => {
      const { sendTelegram } = await import("./channels/telegram.js");
      if (running) {
        await sendTelegram("I’m already working on something in Spyro right now. Please wait a moment, then send your request again.");
        return;
      }
      const buildPrompt = `${text}\n\n[Telegram Builder instruction: Build inside the current Spyro workspace (${config.cwd}). Do not create project files outside the workspace. When done, make sure there is a previewable index.html in the workspace and mention the preview path.]`;
      const stages = [
        { pct: 10, msg: "Got it — I’m starting now." },
        { pct: 30, msg: "Planning the build and setting things up..." },
        { pct: 60, msg: "Building the main parts now..." },
        { pct: 85, msg: "Finishing up and checking the result..." },
      ];
      let done = false;
      const timers: NodeJS.Timeout[] = [];
      try {
        await sendTelegram(`🚀 Build started (10%)\n\n${text.slice(0,200)}`);
        stages.slice(1).forEach((s, i) => {
          timers.push(setTimeout(() => { if (!done) void sendTelegram(`⏳ ${s.pct}% — ${s.msg}`); }, (i+1) * 25000));
        });
        await runAgent(buildPrompt);
        done = true;
        timers.forEach(clearTimeout);
        // Try to include preview/tunnel URL
        let preview = "";
        try {
          const fs = await import('node:fs');
          const pathMod = await import('node:path');
          const candidates = ['index.html','finance-tracker/index.html','dist/index.html','build/index.html','public/index.html'].map(x=>pathMod.join(config.cwd, x));
          const found = candidates.find(x=>fs.existsSync(x));
          const rel = found ? (found.startsWith(config.cwd) ? found.slice(config.cwd.length).replace(/^\/+/, '') : found) : '';
          const local = rel ? `http://127.0.0.1:${config.port}/preview/${rel.split(pathMod.sep).map(encodeURIComponent).join('/')}` : '';
          if (rel) {
            try {
              const { spawn: spawnProc } = await import('node:child_process');
              const proc = spawnProc('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${config.port}`, '--no-autoupdate'], { stdio: ['ignore','pipe','pipe'] });
              const publicBase = await new Promise<string>((resolve, reject) => {
                let buf=''; const timer=setTimeout(()=>{ try{proc.kill();}catch{} reject(new Error('tunnel timeout')); }, 20000);
                const onData=(c:any)=>{ buf+=String(c); const m=buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i); if(m){ clearTimeout(timer); proc.stdout?.off('data',onData); proc.stderr?.off('data',onData); resolve(m[0]); } };
                proc.stdout?.on('data',onData); proc.stderr?.on('data',onData);
                proc.on('exit',()=>{ clearTimeout(timer); reject(new Error('cloudflared exited')); });
              });
              preview = `\nPreview link: ${publicBase}/preview/${rel.split(pathMod.sep).map(encodeURIComponent).join('/')}`;
            } catch (e:any) {
              preview = local ? `\nLocal preview: ${local}\n(Public tunnel unavailable: ${e?.message || e})` : '';
            }
          } else {
            const msgs = (currentSession?.messages || []).slice(-6);
            const textBlob = msgs.map((m:any)=> typeof m.content === 'string' ? m.content : JSON.stringify(m.content||'')).join('\n');
            const url = textBlob.match(/https?:\/\/[^\s\)"]+/)?.[0];
            if (url) preview = `\nPreview: ${url}`;
          }
        } catch {}
        await sendTelegram(`✅ Build finished (100%)\n\nI finished: ${text.slice(0,180)}${preview || "\n\nOpen Spyro to see the full result/preview."}\n\nReply with any changes you want and I’ll update it.`);
      } catch (e:any) {
        done = true;
        timers.forEach(clearTimeout);
        await sendTelegram(`⚠️ Build hit an issue: ${e?.message || e}\n\nReply with what you want me to fix.`);
      }
    });
    // Autostart n8n embedded inside Spyro (no external link). Non-blocking.
    void (async () => {
      try {
        const ok = await fetch("http://127.0.0.1:5678/healthz").then((r) => r.ok).catch(() => false);
        if (ok) { console.log("  n8n: already running (embedded at /__n8n/)"); return; }
        const { spawn: spawnChild } = await import("node:child_process");
        const hasDocker = await new Promise<boolean>((resolve) => { const p = spawnChild("docker", ["--version"], { stdio: "ignore" }); p.on("error", () => resolve(false)); p.on("close", (c) => resolve(c === 0)); });
        if (hasDocker) {
          const started = await new Promise<boolean>((resolve) => { const p = spawnChild("docker", ["start", "spyro-n8n"], { stdio: "ignore" }); p.on("error", () => resolve(false)); p.on("close", (c) => resolve(c === 0)); });
          if (!started) {
            const child = spawnChild("docker", ["run", "-d", "--name", "spyro-n8n", "--restart", "unless-stopped", "-p", "127.0.0.1:5678:5678", "-e", "N8N_HOST=0.0.0.0", "-e", "N8N_PORT=5678", "-e", "N8N_PATH=/__n8n/", "-e", `N8N_EDITOR_BASE_URL=http://127.0.0.1:${config.port}/__n8n/`, "-e", "N8N_SECURE_COOKIE=false", "-v", "spyro_n8n_data:/home/node/.n8n", "docker.n8n.io/n8nio/n8n:latest"], { detached: true, stdio: "ignore" });
            child.unref();
            console.log("  n8n: starting in Docker (embedded at /__n8n/)");
          } else {
            console.log("  n8n: starting existing Docker container (embedded at /__n8n/)");
          }
          return;
        }
        const child = spawnChild("npx", ["-y", "--prefer-offline", "n8n@latest", "start"], {
          cwd: homedir(), detached: true, stdio: "ignore",
          env: { ...process.env, N8N_PORT: "5678", N8N_HOST: "127.0.0.1", N8N_PATH: "/__n8n/", N8N_EDITOR_BASE_URL: `http://127.0.0.1:${config.port}/__n8n/`, N8N_SECURE_COOKIE: "false" },
        });
        child.unref();
        console.log("  n8n: starting in background (embedded at /__n8n/)");
      } catch (e: any) {
        console.log("  n8n: auto-start skipped:", e?.message || e);
      }
    })();
    console.log(`  Model: ${config.model.provider}/${config.model.model}`);
    console.log(`  Auto-approve: ${config.autoApprove}`);
    console.log(`  Tools: ${registry.names().length}`);
    if (skills.list().length) console.log(`  Skills: ${skills.list().map((s) => s.name).join(", ")}`);
    if (plugins.length) console.log(`  Plugins: ${plugins.join(", ")}`);
    console.log("");
  };
  if (process.env.CLAUDE_FREE_DESKTOP === "1") {
    httpServer.listen(config.port, "127.0.0.1", onListening);
  } else {
    httpServer.listen(config.port, onListening);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
