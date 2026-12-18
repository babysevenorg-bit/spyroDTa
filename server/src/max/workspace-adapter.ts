import { randomBytes } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { existsSync } from "node:fs";
import { createReadStream } from "node:fs";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { MaxConversationRuntime } from "./conversation-runtime.js";
import { planCommand } from "../infra/sandbox.js";

const execFile = promisify(execFileCallback);
const WORKSPACE_COOKIE = "oh_workspace_session_key";
const workspaceSessions = new Map<string, number>();
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".gif": "image/gif",
  ".html": "text/html; charset=utf-8", ".ico": "image/x-icon", ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8", ".pdf": "application/pdf", ".png": "image/png",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".ogg": "audio/ogg", ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8", ".wav": "audio/wav", ".webm": "video/webm", ".webp": "image/webp",
  ".woff": "font/woff", ".woff2": "font/woff2", ".wasm": "application/wasm",
};

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function conversationIdFor(path: string, query: URLSearchParams): { id: string | null; tail: string } {
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "api" && parts[1] === "conversations" && parts[2]) {
    return { id: parts[2], tail: parts.slice(3).join("/") };
  }
  return { id: query.get("cid"), tail: path.replace(/^\/api\//, "") };
}

async function workspacePath(root: string, requested: string, allowMissing = false): Promise<string> {
  const realRoot = await realpath(root);
  const candidate = resolve(isAbsolute(requested) ? requested : resolve(realRoot, requested));
  const rel = relative(realRoot, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("Path is outside this conversation workspace.");
  const resolved = await realpath(candidate).catch(async (error: NodeJS.ErrnoException) => {
    if (!allowMissing || error.code !== "ENOENT") throw error;
    let ancestor = resolve(candidate, "..");
    while (ancestor !== realRoot) {
      try {
        const realAncestor = await realpath(ancestor);
        const ancestorRel = relative(realRoot, realAncestor);
        if (ancestorRel === ".." || ancestorRel.startsWith(`..${sep}`) || isAbsolute(ancestorRel)) throw new Error("Path is outside this conversation workspace.");
        return candidate;
      } catch (parentError) {
        if ((parentError as NodeJS.ErrnoException).code !== "ENOENT") throw parentError;
        const parent = resolve(ancestor, "..");
        if (parent === ancestor) break;
        ancestor = parent;
      }
    }
    return candidate;
  });
  const finalRel = relative(realRoot, resolved);
  if (finalRel === ".." || finalRel.startsWith(`..${sep}`) || isAbsolute(finalRel)) throw new Error("Path is outside this conversation workspace.");
  return resolved;
}

async function requestBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > limit) throw new Error("Request body is too large.");
    chunks.push(data);
  }
  return Buffer.concat(chunks);
}

function multipartFile(body: Buffer, contentType: string): { filename: string; data: Buffer } {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)?.slice(1).find(Boolean)?.trim();
  if (!boundary) throw new Error("Multipart boundary is missing.");
  const marker = Buffer.from(`--${boundary}`);
  let cursor = 0;
  while ((cursor = body.indexOf(marker, cursor)) !== -1) {
    cursor += marker.length;
    if (body.subarray(cursor, cursor + 2).toString() === "--") break;
    if (body.subarray(cursor, cursor + 2).toString() === "\r\n") cursor += 2;
    const headerEnd = body.indexOf(Buffer.from("\r\n\r\n"), cursor);
    if (headerEnd < 0) break;
    const headers = body.subarray(cursor, headerEnd).toString("utf8");
    const filename = /content-disposition:[^\r\n]*\bfilename="([^"]*)"/i.exec(headers)?.[1];
    const dataStart = headerEnd + 4;
    const nextBoundary = body.indexOf(Buffer.from(`\r\n--${boundary}`), dataStart);
    if (nextBoundary < 0) break;
    if (filename !== undefined) return { filename: basename(filename.replace(/\\/g, "/")), data: body.subarray(dataStart, nextBoundary) };
    cursor = nextBoundary + 2;
  }
  throw new Error("Upload did not contain a file.");
}

function cookieValue(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie || "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

/** Node Max workspace/file/git/terminal API compatibility for one durable conversation. */
export async function handleMaxWorkspaceHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
  runtime: MaxConversationRuntime,
  expectedSessionKeys: () => string | string[] | null,
): Promise<boolean> {
  const method = req.method || "GET";
  const allowedSessionKeys = (): string[] => {
    const keys = expectedSessionKeys();
    return Array.isArray(keys) ? keys : keys ? [keys] : [];
  };
  const { id, tail } = conversationIdFor(path, query);
  let record = id ? runtime.get(id) : undefined;
  // Fallback for stale/unknown conversation IDs (e.g. frontend still has old cid):
  // allow read-only git/workspace queries when an explicit path is provided.
  if (!record) {
    const fallbackPath = query.get("path") || query.get("cwd") || "";
    const isReadOnlyGit = method === "GET" && (tail === "git/changes" || tail === "api/git/changes" || tail === "git/commits" || tail === "api/git/commits" || /^git\/commits\/[^/]+\/changes$/i.test(tail) || /^api\/git\/commits\/[^/]+\/changes$/i.test(tail) || tail === "git/diff" || tail === "api/git/diff");
    if (fallbackPath && isReadOnlyGit) {
      record = { cwd: fallbackPath } as any;
    }
  }

  if (path === "/api/file/home" && method === "GET") {
    json(res, 200, { home: process.env.HOME || require("node:os").homedir() });
    return true;
  }
  if (path === "/api/file/search_subdirs" && method === "GET") {
    const base = query.get("path") || process.env.HOME || require("node:os").homedir();
    try {
      const { readdir } = await import("node:fs/promises");
      const pathMod = await import("node:path");
      const abs = pathMod.resolve(base);
      const entries = await readdir(abs, { withFileTypes: true });
      const dirs = entries.filter((e:any) => e.isDirectory() && !e.name.startsWith(".")).slice(0, 200).map((e:any) => ({ name: e.name, path: pathMod.join(abs, e.name), is_dir: true }));
      json(res, 200, { subdirs: dirs, path: abs });
    } catch {
      json(res, 200, { subdirs: [], path: base });
    }
    return true;
  }

  if (path === "/api/auth/workspace-session" && method === "POST") {
    const supplied = String(req.headers["x-session-api-key"] || "");
    const addr = (req.socket as any)?.remoteAddress || "";
    const loopback = addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
    const keys = allowedSessionKeys();
    const ok = loopback || (supplied.length > 0 && (keys.length === 0 || keys.includes(supplied)));
    if (!ok) {
      json(res, 401, { detail: "Invalid session API key." });
      return true;
    }
    const token = randomBytes(32).toString("base64url");
    workspaceSessions.set(token, Date.now() + 60 * 60_000);
    res.writeHead(204, {
      "Cache-Control": "no-store",
      "Set-Cookie": `${WORKSPACE_COOKIE}=${encodeURIComponent(token)}; Path=/api/conversations; HttpOnly; SameSite=Lax; Max-Age=3600`,
    });
    res.end();
    return true;
  }
  if (path === "/api/auth/workspace-session" && method === "DELETE") {
    const token = cookieValue(req, WORKSPACE_COOKIE);
    if (token) workspaceSessions.delete(token);
    res.writeHead(204, { "Cache-Control": "no-store", "Set-Cookie": `${WORKSPACE_COOKIE}=; Path=/api/conversations; HttpOnly; SameSite=Lax; Max-Age=0` });
    res.end();
    return true;
  }

  // The static workspace URL is intentionally cookie-authenticated because
  // browsers cannot attach the session API key to iframe/img navigations.
  if (path.startsWith("/api/conversations/") && path.includes("/workspace/") && method === "GET") {
    const token = cookieValue(req, WORKSPACE_COOKIE);
    const expiresAt = token ? workspaceSessions.get(token) : undefined;
    if (!token || !expiresAt || expiresAt <= Date.now()) {
      if (token) workspaceSessions.delete(token);
      json(res, 401, { detail: "Workspace session expired." });
      return true;
    }
    if (!record) {
      json(res, 404, { detail: "Conversation not found." });
      return true;
    }
    try {
      const wsIdx = path.indexOf("/workspace");
      const raw = wsIdx >= 0 ? path.slice(wsIdx + "/workspace".length) : "";
      const relativePath = raw.replace(/^\/+/, "");
      const decoded = relativePath.split("/").map((part) => decodeURIComponent(part)).join("/");
      let target = await workspacePath(record.cwd, decoded || "index.html");
      const targetStat = await stat(target);
      if (targetStat.isDirectory()) target = await workspacePath(record.cwd, `${decoded.replace(/\/$/, "")}/index.html`);
      const info = await stat(target);
      let start = 0, end = info.size - 1, status = 200;
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (range) {
        start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
        end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= info.size) {
          res.writeHead(416, { "Content-Range": `bytes */${info.size}`, "Accept-Ranges": "bytes" });
          res.end();
          return true;
        }
        status = 206;
      }
      res.writeHead(status, {
        "Content-Type": MIME_TYPES[extname(target).toLowerCase()] || "application/octet-stream",
        "Content-Length": end - start + 1,
        "Accept-Ranges": "bytes",
        ...(status === 206 ? { "Content-Range": `bytes ${start}-${end}/${info.size}` } : {}),
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      if (info.size === 0) {
        res.end();
        return true;
      }
      const stream = createReadStream(target, { start, end });
      stream.on("error", () => { if (!res.headersSent) json(res, 404, { detail: "Workspace file not found." }); else res.destroy(); });
      stream.pipe(res);
    } catch (error) {
      json(res, 404, { detail: error instanceof Error ? error.message : "Workspace file not found." });
    }
    return true;
  }

  const handledTails = ["file/","bash/","git/","list-files","select-file","download-files","zip-directory"];
  if (!path.startsWith("/api/file/") && !handledTails.some((p)=>tail.startsWith(p))) return false;
  if (!record) {
    json(res, 404, { detail: "Conversation not found." });
    return true;
  }
  const supplied = String(req.headers["x-session-api-key"] || "");
  const addr = (req.socket as any)?.remoteAddress || "";
  const loopback = addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
  const keys = allowedSessionKeys();
  const ok = loopback || (supplied.length > 0 && (keys.length === 0 || keys.includes(supplied)));
  if (!ok) {
    json(res, 401, { detail: "Invalid session API key." });
    return true;
  }
  try {
    // Compatibility endpoints used by some OpenHands file UIs.
    if ((tail === "list-files" || tail === "api/list-files") && method === "GET") {
      const root = await realpath(record.cwd);
      const rel = String(query.get("path") || ".");
      const target = await workspacePath(root, rel === "." ? root : rel);
      const info = await stat(target);
      if (!info.isDirectory()) {
        json(res, 200, []);
        return true;
      }
      const out: string[] = [];
      const walk = async (dir: string) => {
        const { readdir } = await import("node:fs/promises");
        const entries = await readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.name === ".git" || e.name === "node_modules") continue;
          const full = resolve(dir, e.name);
          const r = relative(root, full).replace(/\\/g, "/");
          if (e.isDirectory()) await walk(full);
          else out.push(r);
          if (out.length >= 2000) return;
        }
      };
      await walk(target);
      json(res, 200, out.sort());
      return true;
    }
    if ((tail === "select-file" || tail === "api/select-file") && method === "GET") {
      const target = await workspacePath(record.cwd, String(query.get("file_path") || query.get("path") || ""));
      const info = await stat(target);
      if (!info.isFile()) throw new Error("Requested path is not a file.");
      const data = await readFile(target);
      // return plain text code when possible
      const isBinary = data.includes(0);
      if (isBinary) {
        json(res, 200, { code: data.toString("base64"), encoding: "base64" });
      } else {
        json(res, 200, { code: data.toString("utf8") });
      }
      return true;
    }
    if ((tail === "download-files" || tail === "api/download-files") && method === "GET") {
      const reqPath = String(query.get("path") || "");
      const target = await workspacePath(record.cwd, reqPath);
      const info = await stat(target);
      if (info.isFile()) {
        res.writeHead(200, { "Content-Type": MIME_TYPES[extname(target).toLowerCase()] || "application/octet-stream", "Content-Disposition": `attachment; filename=\"${basename(target)}\"`, "Cache-Control": "no-store" });
        createReadStream(target).pipe(res);
        return true;
      }
      // For directories, fall back to zip via system zip if available.
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const run = promisify(execFile);
      const tmp = `/tmp/spyro-download-${Date.now()}.zip`;
      await run("zip", ["-r", "-q", tmp, "."], { cwd: target, timeout: 30000, maxBuffer: 1024 * 1024 });
      const z = await stat(tmp);
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename=\"${basename(target) || 'workspace'}.zip\"`, "Content-Length": z.size, "Cache-Control": "no-store" });
      createReadStream(tmp).pipe(res);
      return true;
    }
    if ((tail === "file/download" || tail === "api/file/download") && method === "GET") {
      const target = await workspacePath(record.cwd, query.get("path") || "");
      const info = await stat(target);
      if (!info.isFile()) throw new Error("Requested path is not a file.");
      res.writeHead(200, { "Content-Type": MIME_TYPES[extname(target).toLowerCase()] || "application/octet-stream", "Content-Length": info.size, "Cache-Control": "no-store" });
      createReadStream(target).pipe(res);
      return true;
    }
    if ((tail === "file/upload" || tail === "api/file/upload") && method === "POST") {
      const body = await requestBody(req, MAX_UPLOAD_BYTES + 64 * 1024);
      const file = multipartFile(body, String(req.headers["content-type"] || ""));
      const destination = await workspacePath(record.cwd, query.get("path") || "", true);
      await mkdir(destination, { recursive: true });
      const target = await workspacePath(record.cwd, resolve(destination, file.filename), true);
      await writeFile(target, file.data, { flag: "w" });
      json(res, 200, { success: true, source_path: file.filename, destination_path: target, file_size: file.data.length });
      return true;
    }
    if ((tail === "bash/execute_bash_command" || tail === "api/bash/execute_bash_command") && method === "POST") {
      const chunks = await requestBody(req, 64 * 1024);
      const payload = JSON.parse(chunks.toString("utf8"));
      const command = String(payload.command || "");
      if (!command.trim()) throw new Error("Command is required.");
      const cwd = await workspacePath(record.cwd, String(payload.cwd || record.cwd));
      const timeout = Math.min(300, Math.max(1, Number(payload.timeout) || 30)) * 1000;
      const plan = planCommand(command, cwd, {
        workspace: await realpath(record.cwd),
        allowNetwork: false,
        limits: { cpuSeconds: Math.max(1, Math.ceil(timeout / 1000)) },
      });
      if (plan.blocked.length) {
        json(res, 403, { detail: `Blocked by sandbox policy: ${plan.blocked.join("; ")}.` });
        return true;
      }
      if (!existsSync(plan.command)) {
        json(res, 503, { detail: "No usable local command sandbox is available." });
        return true;
      }
      if (plan.warnings.length) console.warn(`[max-bash] ${plan.warnings.join("; ")}`);
      const commandEventId = runtime.recordBashCommand(command, cwd, timeout / 1000);
      try {
        const result = await execFile(plan.command, plan.args, {
          ...plan.opts,
          cwd,
          timeout,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        });
        runtime.recordBashOutput(commandEventId, result.stdout, result.stderr, 0);
        json(res, 200, { command, exit_code: 0, stdout: result.stdout, stderr: result.stderr, timeout_occurred: false });
      } catch (error: any) {
        const timedOut = Boolean(error.killed);
        const exitCode = typeof error.code === "number" ? error.code : timedOut ? 124 : 1;
        const stdout = String(error.stdout || "");
        const stderr = String(error.stderr || error.message || "");
        runtime.recordBashOutput(commandEventId, stdout, stderr, exitCode);
        json(res, 200, { command, exit_code: exitCode, stdout, stderr, timeout_occurred: timedOut });
      }
      return true;
    }
    if ((tail === "git/changes" || tail === "api/git/changes") && method === "GET") {
      const root = await workspacePath(record.cwd, query.get("path") || record.cwd);
      try {
        const { stdout } = await execFile("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 });
        const changes = stdout.split(/\r?\n/).filter(Boolean).map((line) => {
          const status = line.slice(0, 2), filePath = line.slice(3).split(" -> ").at(-1) || "";
          return { path: filePath, status: status.includes("?") || status.includes("A") ? "ADDED" : status.includes("D") ? "DELETED" : status.includes("R") ? "MOVED" : "UPDATED" };
        });
        json(res, 200, changes);
      } catch {
        json(res, 200, []);
      }
      return true;
    }
    if ((tail === "git/diff" || tail === "api/git/diff") && method === "GET") {
      const root = await realpath(record.cwd);
      const requested = query.get("path");
      const ref = query.get("commit") || query.get("ref") || "HEAD";
      const filePath = requested ? relative(root, await workspacePath(root, requested, true)) : "";
      const args = ["diff", "--no-ext-diff", ref, "--", ...(filePath ? [filePath] : [])];
      const [{ stdout: diff }, { stdout: modified }] = await Promise.all([
        execFile("git", args, { cwd: root, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }),
        filePath
          ? readFile(await workspacePath(root, requested!, true), "utf8").then((stdout) => ({ stdout })).catch(() => ({ stdout: "" }))
          : Promise.resolve({ stdout: "" }),
      ]);
      let original = "";
      if (filePath) {
        try { original = (await execFile("git", ["show", `${ref}:${filePath}`], { cwd: root, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 })).stdout; }
        catch { /* A new or untracked file has no content at the base ref. */ }
      }
      json(res, 200, { path: filePath, diff, original, modified });
      return true;
    }
    if ((tail === "git/commits" || tail === "api/git/commits") && method === "GET") {
      const root = await workspacePath(record.cwd, query.get("path") || record.cwd);
      const requestedLimit = Number(query.get("limit") || 50);
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1) throw new Error("limit must be a positive integer.");
      const limit = Math.min(100, requestedLimit);
      try {
        const { stdout } = await execFile(
          "git",
          ["log", `--max-count=${limit + 1}`, "--format=%H%x00%h%x00%s%x00%an%x00%aI", "HEAD"],
          { cwd: root, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
        );
        const commits: Array<{ sha: string; short_sha: string; subject: string; author: string; timestamp: string }> = [];
        for (const line of stdout.trimEnd().split("\n")) {
          if (!line) continue;
          const fields = line.split("\0");
          if (fields.length < 5 || !fields[0]) continue;
          commits.push({
            sha: fields[0],
            short_sha: fields[1],
            subject: fields[2],
            author: fields[3],
            timestamp: fields[4],
          });
        }
        json(res, 200, { commits: commits.slice(0, limit), has_more: commits.length > limit });
      } catch {
        json(res, 200, { commits: [], has_more: false });
      }
      return true;
    }
    const commitChanges = /^(?:api\/)?git\/commits\/([0-9a-f]{7,64})\/changes$/i.exec(tail);
    if (commitChanges && method === "GET") {
      const root = await workspacePath(record.cwd, query.get("path") || record.cwd);
      const sha = commitChanges[1];
      const { stdout } = await execFile(
        "git",
        ["diff-tree", "--no-commit-id", "--name-status", "--root", "-r", "-z", "-M", sha],
        { cwd: root, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
      );
      const fields = stdout.split("\0").filter(Boolean);
      const changes: Array<{ status: string; path: string }> = [];
      for (let index = 0; index < fields.length;) {
        const code = fields[index++];
        if (code.startsWith("R") || code.startsWith("C")) {
          const previousPath = fields[index++];
          const currentPath = fields[index++];
          if (currentPath) changes.push({ status: "MOVED", path: currentPath });
          else if (previousPath) changes.push({ status: "MOVED", path: previousPath });
          continue;
        }
        const filePath = fields[index++];
        if (!filePath) continue;
        const status = code === "A" ? "ADDED" : code === "D" ? "DELETED" : code === "U" ? "UPDATED" : "UPDATED";
        changes.push({ status, path: filePath });
      }
      json(res, 200, changes);
      return true;
    }
  } catch (error: any) {
    json(res, error?.code === "ENOENT" ? 404 : 400, { detail: error?.message || String(error) });
    return true;
  }
  return false;
}
