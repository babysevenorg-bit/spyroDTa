import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename as renameFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { DEFAULT_BASE_URLS, type ModelConfig, type ServerConfig } from "./config.js";
import { createProvider } from "./providers/index.js";
import { normalizeBuilderTools } from "./providers/builder-bridge.js";

/**
 * Backend for the local Spyro AI Builder.
 *
 * The builder used to keep generated projects in localStorage and stream whole
 * project snapshots through the browser for every preview. That capped projects
 * at a browser quota, lost them with site data, and made previews slow and
 * ephemeral. These routes give it a real project directory, a durable preview
 * tree, and a model router that prefers a strong coding model.
 *
 * Everything lives under ~/.claude-free/builder unless SPYRO_BUILDER_DATA is
 * set. Paths are confined to that root: the builder may create any project
 * under it, but never read or write outside it.
 */
export const BUILDER_DATA_ROOT =
  process.env.SPYRO_BUILDER_DATA || join(homedir(), ".claude-free", "builder");
export const BUILDER_PREVIEW_ROOT = join(BUILDER_DATA_ROOT, "previews");

const MAX_FS_WRITE_BYTES = 32 * 1024 * 1024;
const MAX_IMPORT_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_FILES = 2000;
const MAX_PREVIEW_FILES = 5000;
const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_CONTEXT_CHARS = 40_000;
const MAX_MESSAGE_CHARS = 400_000;
const MAX_TOOL_RESULT_CHARS = 24_000;
const PREVIEW_TOKEN_RE = /^[a-f0-9]{24}$/;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
};

/**
 * The builder's old local adapter stores non-text writes as
 * `@spyro-blob:<type>:<base64>`. Preserve that exact form when importing so a
 * migrated project keeps working byte-for-byte.
 */
const BLOB_PREFIX = "@spyro-blob:";

/** Prefer a model that is strong at code and reliable at tool calling. */
const BUILDER_MODEL_PREFERENCE = [
  "nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b",
  "openrouter:nvidia/nemotron-3.5-super-vl:free",
  "openrouter:cohere/north-mini-code:free",
  "nvidia:nvidia/nemotron-3.5-lightning-30b-a3b",
];

const PREVIEW_ERROR_REPORTER =
  `<script data-spyro-preview-errors>(function(){function send(message,source,line,col,stack){try{parent.postMessage({type:'app-error',message:String(message||'Preview error'),source:source||'',lineno:line||0,colno:col||0,stack:stack||''},'*')}catch(e){}}` +
  `addEventListener('error',function(e){if(e.target&&e.target!==window){send('Failed to load '+(e.target.src||e.target.href||e.target.tagName));return}send(e.message,e.filename,e.lineno,e.colno,e.error&&e.error.stack)},true);` +
  `addEventListener('unhandledrejection',function(e){var r=e.reason;send('Unhandled promise rejection: '+(r&&r.message||r||'unknown'),'','',0,r&&r.stack)})})();</script>`;

const WATERMARK = `spyro-builder-watermark`;
const WATERMARK_MARKUP =
  `<style>.${WATERMARK}{position:fixed;right:12px;bottom:12px;z-index:2147483646;padding:7px 10px;border:1px solid rgba(255,255,255,.18);border-radius:999px;background:rgba(17,24,39,.82);color:#fff;font:600 11px/1.2 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:.02em;box-shadow:0 2px 12px rgba(0,0,0,.18);pointer-events:none;backdrop-filter:blur(8px)}</style>` +
  `<div class="${WATERMARK}" aria-label="Built with Claude Free Spyro">Built with Claude Free Spyro</div>`;

async function ensureRoot(): Promise<void> {
  try {
    await mkdir(BUILDER_DATA_ROOT, { recursive: true });
    await mkdir(BUILDER_PREVIEW_ROOT, { recursive: true });
  } catch {
    // A read-only home is non-fatal here; individual requests will report it.
  }
}

function displayPath(target: string): string {
  const rel = relative(BUILDER_DATA_ROOT, target).split(sep).join("/");
  return rel ? `/${rel}` : "/";
}

/** Resolve a builder path under the project root, rejecting escapes. */
export function builderPath(input: unknown): string {
  const raw = String(input ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!raw) throw new Error("A project path is required.");
  if (raw.includes("\0")) throw new Error("Invalid project path.");
  const parts = raw.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) throw new Error("Invalid project path.");
  const target = resolve(BUILDER_DATA_ROOT, ...parts);
  if (target !== BUILDER_DATA_ROOT && !target.startsWith(BUILDER_DATA_ROOT + sep)) {
    throw new Error("Project path escaped the builder root.");
  }
  return target;
}

function mimeFor(path: string): string {
  return MIME[extname(path).toLowerCase()] || "application/octet-stream";
}

async function readBody(req: any, limit: number): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw Object.assign(new Error("Request too large."), { statusCode: 413 });
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function sendJson(res: any, status: number, value: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

function sendText(res: any, status: number, value: string): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(value);
}

function failStatus(error: any): number {
  if (error?.statusCode) return Number(error.statusCode);
  if (error?.code === "ENOENT") return 404;
  if (error?.code === "EACCES" || error?.code === "EPERM") return 403;
  if (error?.code === "ENOSPC") return 507;
  if (/escaped the builder root|Invalid project path|A project path is required/.test(String(error?.message))) return 400;
  return 500;
}

/* -------------------------------------------------------------------------- */
/* Filesystem                                                                  */
/* -------------------------------------------------------------------------- */

async function statEntry(target: string) {
  const info = await stat(target);
  return {
    name: target.split(sep).pop() || "",
    path: displayPath(target),
    is_dir: info.isDirectory(),
    size: info.size,
  };
}

async function listDirectory(target: string) {
  const entries = await readdir(target, { withFileTypes: true });
  return entries
    .filter((entry) => entry.name !== "." && entry.name !== "..")
    .map((entry) => ({
      name: entry.name,
      path: displayPath(join(target, entry.name)),
      is_dir: entry.isDirectory(),
    }))
    .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
}

async function writeEntry(target: string, request: any) {
  await mkdir(dirname(target), { recursive: true });
  const buffer = typeof request.base64 === "string"
    ? Buffer.from(request.base64, "base64")
    : Buffer.from(String(request.data ?? ""), "utf8");
  if (buffer.length > MAX_FS_WRITE_BYTES) throw Object.assign(new Error("File is too large to save."), { statusCode: 413 });
  await writeFile(target, buffer);
  return { name: target.split(sep).pop() || "", path: displayPath(target), is_dir: false, size: buffer.length };
}

async function copyAbsolute(source: string, target: string): Promise<void> {
  const info = await stat(source);
  if (info.isFile()) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(source));
    return;
  }
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const child = join(source, entry.name);
    const destination = join(target, entry.name);
    if (entry.isDirectory()) await copyAbsolute(child, destination);
    else if (entry.isFile()) {
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, await readFile(child));
    }
  }
}

async function copyEntry(from: string, to: string, newName: unknown) {
  const source = builderPath(from);
  const targetRoot = builderPath(to);
  const target = newName ? join(targetRoot, String(newName)) : targetRoot;
  await copyAbsolute(source, target);
  return statEntry(target);
}

async function handleFs(req: any, res: any): Promise<void> {
  const request = await readBody(req, MAX_FS_WRITE_BYTES + 1_000_000);
  const op = String(request.op || "");
  const target = builderPath(request.path);
  switch (op) {
    case "stat":
      return sendJson(res, 200, await statEntry(target));
    case "readdir":
      return sendJson(res, 200, await listDirectory(target));
    case "mkdir":
      await mkdir(target, { recursive: true });
      return sendJson(res, 200, await statEntry(target));
    case "write":
      return sendJson(res, 200, await writeEntry(target, request));
    case "read": {
      const buffer = await readFile(target);
      return sendJson(res, 200, {
        name: target.split(sep).pop() || "",
        path: displayPath(target),
        is_dir: false,
        size: buffer.length,
        type: mimeFor(target),
        base64: buffer.toString("base64"),
      });
    }
    case "delete":
      await rm(target, { recursive: true, force: true });
      return sendJson(res, 200, true);
    case "rename": {
      const to = builderPath(request.to);
      await mkdir(dirname(to), { recursive: true });
      await renameFile(target, to);
      return sendJson(res, 200, await statEntry(to));
    }
    case "copy":
      return sendJson(res, 200, await copyEntry(request.path, request.to, request.newName));
    default:
      return sendJson(res, 400, { error: "Unknown filesystem operation." });
  }
}

/**
 * One-shot import of the old localStorage project tree. The client sends raw
 * values exactly as it stored them, including `@spyro-blob:` images.
 */
async function handleImport(req: any, res: any): Promise<void> {
  const request = await readBody(req, MAX_IMPORT_BYTES);
  const files = Array.isArray(request.files) ? request.files.slice(0, MAX_IMPORT_FILES) : [];
  let written = 0;
  let bytes = 0;
  for (const entry of files) {
    try {
      const target = builderPath(entry?.path);
      const content = String(entry?.content ?? "");
      if (content.startsWith(BLOB_PREFIX)) {
        const second = content.indexOf(":", BLOB_PREFIX.length);
        await writeEntry(target, second > 0
          ? { base64: content.slice(second + 1) }
          : { data: content });
      } else {
        await writeEntry(target, { data: content });
      }
      written += 1;
      bytes += content.length;
    } catch {
      // Skip one malformed key; the rest of the project still migrates.
    }
  }
  return sendJson(res, 200, { written, bytes, root: BUILDER_DATA_ROOT });
}

/* -------------------------------------------------------------------------- */
/* Project context                                                             */
/* -------------------------------------------------------------------------- */

/** AGENTS.md from the builder data root and the open project. */
export async function builderContext(projectPath: unknown): Promise<string> {
  const parts: string[] = [];
  const shared = join(BUILDER_DATA_ROOT, "AGENTS.md");
  if (existsSync(shared)) {
    try {
      parts.push((await readFile(shared, "utf8")).trim());
    } catch {}
  }
  if (projectPath) {
    try {
      const file = join(builderPath(projectPath), "AGENTS.md");
      if (existsSync(file)) parts.push((await readFile(file, "utf8")).trim());
    } catch {}
  }
  return parts.filter(Boolean).join("\n\n").slice(0, MAX_CONTEXT_CHARS);
}

/* -------------------------------------------------------------------------- */
/* Preview                                                                     */
/* -------------------------------------------------------------------------- */

async function walkFiles(root: string, relativeDir = "", state = { count: 0, bytes: 0 }): Promise<Array<{ abs: string; rel: string }>> {
  const entries = await readdir(join(root, relativeDir), { withFileTypes: true });
  const files: Array<{ abs: string; rel: string }> = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".cache" || entry.name === ".vite") continue;
    const rel = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    const abs = join(root, rel);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(root, rel, state)));
    } else if (entry.isFile()) {
      const info = await stat(abs);
      state.count += 1;
      state.bytes += info.size;
      if (state.count > MAX_PREVIEW_FILES) throw new Error(`Project has more than ${MAX_PREVIEW_FILES} files to preview.`);
      if (state.bytes > MAX_PREVIEW_BYTES) throw new Error(`Project is larger than ${Math.round(MAX_PREVIEW_BYTES / 1024 / 1024)} MB to preview.`);
      files.push({ abs, rel });
    }
  }
  return files;
}

function injectPreviewMarkup(html: string): string {
  let output = html;
  if (!output.includes("data-spyro-preview-errors")) {
    output = /<head\b[^>]*>/i.test(output)
      ? output.replace(/<head\b[^>]*>/i, (head) => head + PREVIEW_ERROR_REPORTER)
      : PREVIEW_ERROR_REPORTER + output;
  }
  if (!output.includes(WATERMARK)) {
    output = /<\/body\s*>/i.test(output)
      ? output.replace(/<\/body\s*>/i, `${WATERMARK_MARKUP}</body>`)
      : `${output}\n${WATERMARK_MARKUP}`;
  }
  return output;
}

async function handlePreviewCreate(req: any, res: any): Promise<void> {
  const request = await readBody(req, 1_000_000);
  const project = builderPath(request.path);
  const info = await stat(project);
  if (!info.isDirectory()) return sendJson(res, 400, { error: "Preview needs a project directory." });
  const index = join(project, "index.html");
  if (!existsSync(index)) return sendJson(res, 400, { error: "Project needs a root index.html for preview." });

  const token = createHash("sha1").update(displayPath(project)).digest("hex").slice(0, 24);
  const destination = join(BUILDER_PREVIEW_ROOT, token);
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  const files = await walkFiles(project);
  for (const file of files) {
    const output = join(destination, file.rel);
    await mkdir(dirname(output), { recursive: true });
    const bytes = await readFile(file.abs);
    await writeFile(output, file.rel === "index.html" ? injectPreviewMarkup(bytes.toString("utf8")) : bytes);
  }
  return sendJson(res, 200, { url: `/preview/${token}/`, token, files: files.length });
}

async function servePreview(req: any, res: any, pathname: string): Promise<boolean> {
  if (!pathname.startsWith("/preview/")) return false;
  const parts = pathname.split("/").filter(Boolean);
  const token = parts[1] || "";
  // Only handle builder preview tokens. Other /preview/* paths (local file previews) should fall through.
  if (!PREVIEW_TOKEN_RE.test(token)) {
    return false;
  }
  const root = join(BUILDER_PREVIEW_ROOT, token);
  if (!existsSync(root)) {
    sendText(res, 404, "Preview not found.");
    return true;
  }

  let relativePath = parts.slice(2).map((part) => decodeURIComponent(part)).join("/");
  if (!relativePath || relativePath.endsWith("/")) relativePath += "index.html";
  if (relativePath.split("/").some((part) => part === ".." || part === ".")) {
    sendText(res, 404, "Not found.");
    return true;
  }
  let target = join(root, relativePath);
  if (!target.startsWith(root + sep)) {
    sendText(res, 404, "Not found.");
    return true;
  }

  let info = await stat(target).catch(() => null);
  if (!info && !extname(relativePath)) {
    // SPA fallback: a client-side route resolves to the app shell.
    target = join(root, "index.html");
    info = await stat(target).catch(() => null);
  }
  if (!info || !info.isFile()) {
    sendText(res, 404, "Not found.");
    return true;
  }

  const bytes = await readFile(target);
  const type = mimeFor(target);
  if (type === "text/html; charset=utf-8") {
    const html = injectPreviewMarkup(bytes.toString("utf8"));
    res.writeHead(200, {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'self' data: blob: https:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; font-src 'self' data: https:; frame-src 'self' https:",
    });
    if (req.method === "HEAD") res.end();
    else res.end(html);
    return true;
  }
  res.writeHead(200, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
  });
  if (req.method === "HEAD") res.end();
  else res.end(bytes);
  return true;
}

/* -------------------------------------------------------------------------- */
/* Model routing                                                               */
/* -------------------------------------------------------------------------- */

export interface BuilderModel {
  config: ModelConfig;
  label: string;
}

function modelFromSpec(config: ServerConfig, spec: string): ModelConfig {
  const value = spec.trim();
  const split = value.indexOf(":");
  const provider = split > 0 ? value.slice(0, split) : "";
  if (provider && Object.hasOwn(DEFAULT_BASE_URLS, provider)) {
    return {
      ...config.model,
      provider: provider as ModelConfig["provider"],
      model: value.slice(split + 1).trim(),
      apiKey: config.apiKeys[provider] || (provider === config.model.provider ? config.model.apiKey : undefined),
      baseUrl: provider === config.model.provider && config.model.baseUrl ? config.model.baseUrl : DEFAULT_BASE_URLS[provider],
    };
  }
  return { ...config.model, model: value };
}

function hasCredentials(config: ServerConfig, provider: string): boolean {
  if (provider === "ollama") return true;
  return Boolean(config.apiKeys[provider] || (provider === config.model.provider && config.model.apiKey));
}

/**
 * Pick the builder's model. An explicit SPYRO_BUILDER_MODEL wins, then a
 * `provider:model` request from the UI, then the first preference the user has
 * credentials for, then the server's configured model.
 */
export function resolveBuilderModel(config: ServerConfig, requested?: unknown): BuilderModel {
  if (process.env.SPYRO_BUILDER_MODEL) {
    const configForModel = modelFromSpec(config, process.env.SPYRO_BUILDER_MODEL);
    return { config: configForModel, label: `${configForModel.provider}:${configForModel.model}` };
  }
  if (typeof requested === "string" && requested.includes(":")) {
    const configForModel = modelFromSpec(config, requested);
    return { config: configForModel, label: `${configForModel.provider}:${configForModel.model}` };
  }
  for (const preference of BUILDER_MODEL_PREFERENCE) {
    const split = preference.indexOf(":");
    const provider = preference.slice(0, split);
    if (!hasCredentials(config, provider)) continue;
    const configForModel = modelFromSpec(config, preference);
    return { config: configForModel, label: `${configForModel.provider}:${configForModel.model}` };
  }
  return { config: config.model, label: `${config.model.provider}:${config.model.model}` };
}

/** Models the UI may offer: the server presets plus the builder preferences. */
export function listBuilderModels(config: ServerConfig) {
  const seen = new Set<string>();
  const models: Array<{ id: string; provider: string; model: string; label: string; available: boolean }> = [];
  const add = (provider: string, model: string) => {
    const id = `${provider}:${model}`;
    if (seen.has(id)) return;
    seen.add(id);
    models.push({
      id,
      provider,
      model,
      label: id,
      available: hasCredentials(config, provider),
    });
  };
  for (const preference of BUILDER_MODEL_PREFERENCE) {
    const split = preference.indexOf(":");
    add(preference.slice(0, split), preference.slice(split + 1));
  }
  for (const preset of config.presets) add(preset.provider, preset.model);
  add(config.model.provider, config.model.model);
  const chosen = resolveBuilderModel(config);
  return { default: `${chosen.config.provider}:${chosen.config.model}`, models };
}

/* -------------------------------------------------------------------------- */
/* History shaping                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Trim a very long builder history so a build cannot fail just because the
 * chat grew past the model's window. Keeps every system message, the newest
 * messages, and the assistant call that owns the first surviving tool result.
 */
export function trimBuilderMessages(messages: any[], maxChars = MAX_MESSAGE_CHARS): any[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const system = messages.filter((message) => message.role === "system");
  const rest = messages.filter((message) => message.role !== "system");
  let budget = maxChars;
  const kept: any[] = [];
  for (let index = rest.length - 1; index >= 0; index -= 1) {
    const message = rest[index];
    const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
    let size = text.length;
    if (size > MAX_TOOL_RESULT_CHARS) {
      message.content = `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n… [older output truncated to fit the context window]`;
      size = MAX_TOOL_RESULT_CHARS;
    }
    if (size > budget && kept.length) break;
    budget -= size;
    kept.unshift(message);
  }
  // A tool result without its assistant tool call is rejected by most
  // providers, so walk back one message when trimming split the pair.
  while (kept.length && kept[0].role === "tool") {
    const index = rest.indexOf(kept[0]);
    if (index > 0 && rest[index - 1].role === "assistant") kept.unshift(rest[index - 1]);
    else break;
  }
  const omitted = rest.length - kept.length;
  const note = omitted > 0
    ? [{
        role: "system",
        content: `Earlier conversation was trimmed to fit the model context window (${omitted} messages omitted). Continue from the latest project state; the files on disk are the source of truth.`,
      }]
    : [];
  return [...system, ...note, ...kept];
}

/* -------------------------------------------------------------------------- */
/* Router                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Handle a builder request. Returns true when the route was handled, false
 * when the caller should continue with its own routes.
 */
export async function handleBuilderRequest(req: any, res: any, url: URL, config: ServerConfig): Promise<boolean> {
  try {
    await ensureRoot();
    if (req.method === "POST" && url.pathname === "/api/spyro/chat") {
      const request = await readBody(req, 1_000_000);
      const messages = trimBuilderMessages(builderChatMessages(request.history));
      if (!messages.length) {
        sendJson(res, 400, { error: "Builder sent no usable chat history." });
        return true;
      }
      const projectContext = await builderContext(request.options?.projectPath);
      if (projectContext) {
        const system = messages.find((message: any) => message.role === "system");
        if (system) system.content = `${system.content}\n\n# Project instructions (AGENTS.md)\n${projectContext}`;
        else messages.unshift({ role: "system", content: `# Project instructions (AGENTS.md)\n${projectContext}` });
      }
      const builderModel = resolveBuilderModel(config, request.options?.model);
      const provider = createProvider(builderModel.config, config.reasoningEffort);
      const tools = normalizeBuilderTools(request.options?.tools);
      res.writeHead(200, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-spyro-builder-model": builderModel.label,
      });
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
      res.end();
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/spyro/health") {
      sendJson(res, 200, { ok: true, root: BUILDER_DATA_ROOT, previewRoot: BUILDER_PREVIEW_ROOT });
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/spyro/models") {
      sendJson(res, 200, listBuilderModels(config));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/spyro/context") {
      const agentsMd = await builderContext(url.searchParams.get("path"));
      sendJson(res, 200, { agentsMd });
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/spyro/fs") {
      await handleFs(req, res);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/spyro/fs/import") {
      await handleImport(req, res);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/spyro/preview") {
      await handlePreviewCreate(req, res);
      return true;
    }
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/preview/")) {
      return await servePreview(req, res, url.pathname);
    }
    return false;
  } catch (error: any) {
    sendJson(res, failStatus(error), { error: error?.message || String(error) });
    return true;
  }
}

function builderChatMessages(value: unknown): any[] {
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
      id: String(part.id || randomId()),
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

function randomId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
