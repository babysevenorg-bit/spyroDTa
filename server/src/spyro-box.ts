import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import os from "node:os";
import QR from "qrcode";
import type { IncomingMessage, ServerResponse } from "node:http";

type Tunnel = { proc: ChildProcess; publicUrl: string; localUrl: string; port: number; startedAt: number };
const tunnels = new Map<number, Tunnel>();

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

export function parsePort(input: string): number | null {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n > 0 && n <= 65535 ? n : null;
  }
  try {
    const u = new URL(raw.includes("://") ? raw : `http://${raw}`);
    const p = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    return p > 0 && p <= 65535 ? p : null;
  } catch {
    const m = raw.match(/:(\d{2,5})(?:\/|$)/);
    if (m) {
      const n = Number(m[1]);
      return n > 0 && n <= 65535 ? n : null;
    }
    return null;
  }
}

export function normalizeLocalUrl(input: string, port: number): string {
  const raw = String(input || "").trim();
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const u = new URL(raw);
      return `http://127.0.0.1:${port}${u.pathname || "/"}${u.search || ""}`;
    } catch {}
  }
  return `http://127.0.0.1:${port}/`;
}

export function lanUrlsFor(port: number, path = "/"): string[] {
  const nets = os.networkInterfaces();
  const out: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (!net || net.internal) continue;
      if (net.family !== "IPv4") continue;
      out.push(`http://${net.address}:${port}${path.startsWith("/") ? path : `/${path}`}`);
    }
  }
  return [...new Set(out)];
}

async function waitForPublicUrl(proc: ChildProcess, timeoutMs = 25000): Promise<string> {
  return await new Promise((resolvePromise, reject) => {
    let buf = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for tunnel URL. Output:\n${buf.slice(-1200)}`));
    }, timeoutMs);
    const onData = (chunk: Buffer | string) => {
      buf += String(chunk);
      const m = buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m) { cleanup(); resolvePromise(m[0]); }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`cloudflared exited before providing a URL (code ${code}). Output:\n${buf.slice(-1200)}`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout?.off("data", onData);
      proc.stderr?.off("data", onData);
      proc.off("exit", onExit);
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("exit", onExit);
  });
}

export async function makeQrPng(url: string, cwd: string): Promise<string> {
  const dir = join(cwd, ".spyro", "previews");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `spyro-box-qr-${Date.now()}.png`);
  await QR.toFile(file, url, { type: "png", width: 512, margin: 2, errorCorrectionLevel: "M" });
  return file;
}

export async function makeQrDataUrl(url: string): Promise<string> {
  return await QR.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: "M" });
}

async function isReachable(url: string): Promise<boolean> {
  try { await fetch(url, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

export async function getSpyroBoxStatus(inputUrl: string) {
  const port = parsePort(inputUrl);
  if (!port) return { ok: false, error: "Provide a valid local URL/port." as const };
  const localUrl = normalizeLocalUrl(inputUrl, port);
  const path = (() => { try { return new URL(localUrl).pathname || "/"; } catch { return "/"; } })();
  const lanUrls = lanUrlsFor(port, path);
  const tunnel = tunnels.get(port);
  const publicUrl = tunnel && tunnel.proc.exitCode == null ? tunnel.publicUrl : null;
  const reachable = await isReachable(localUrl);
  const recommendedUrl = publicUrl || lanUrls[0] || localUrl;
  const lanHost = (() => { try { return lanUrls[0] ? new URL(lanUrls[0]).hostname : null; } catch { return null; } })();
  const expoUrl = lanHost ? `exp://${lanHost}:${port}` : null;
  const maybeExpo = port === 8081 || port === 19000 || port === 19006 || port === 8082;
  const webUrl = localUrl;
  const expoWebUrl = maybeExpo ? `http://127.0.0.1:${port === 19000 ? 19006 : port}` : null;
  return {
    ok: true,
    port,
    localUrl,
    lanUrls,
    publicUrl,
    reachable,
    recommendedUrl,
    expoUrl,
    maybeExpo,
    webUrl,
    expoWebUrl,
    qrDataUrl: await makeQrDataUrl(recommendedUrl),
    note: publicUrl
      ? "Public tunnel active. Scan to test from any phone (internet)."
      : (lanUrls[0]
        ? (maybeExpo ? "Expo/Metro detected (or common Expo port). Use Expo Go with the exp:// URL, or open LAN URL in browser." : "LAN URL detected. Phone must be on same WiFi/network. Use Start internet link for anywhere access.")
        : "No LAN IP detected. Use Start internet link for phone access."),
  };
}

export async function startSpyroBoxTunnel(inputUrl: string, opts?: { allowInternetTunnel?: boolean }) {
  const port = parsePort(inputUrl);
  if (!port) throw new Error("Provide a valid local URL/port.");
  const localUrl = normalizeLocalUrl(inputUrl, port);
  const existing = tunnels.get(port);
  if (existing && existing.proc.exitCode == null) {
    return await getSpyroBoxStatus(inputUrl);
  }
  if (!opts?.allowInternetTunnel) {
    throw new Error("Internet tunnel permission required. Confirm Spyro Box internet sharing first (this exposes the local app via a temporary public URL).");
  }
  if (!(await isReachable(localUrl))) {
    throw new Error(`Local app is not reachable at ${localUrl}. Start the web app first, then share it.`);
  }
  const proc = spawn("cloudflared", ["tunnel", "--url", localUrl, "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
  let publicUrl: string;
  try {
    publicUrl = await waitForPublicUrl(proc, 25000);
  } catch (e) {
    try { proc.kill("SIGTERM"); } catch {}
    throw e;
  }
  const tunnel: Tunnel = { proc, publicUrl, localUrl, port, startedAt: Date.now() };
  tunnels.set(port, tunnel);
  proc.on("exit", () => {
    const cur = tunnels.get(port);
    if (cur?.proc === proc) tunnels.delete(port);
  });
  return await getSpyroBoxStatus(inputUrl);
}

export function stopSpyroBoxTunnel(inputUrl?: string) {
  const port = inputUrl ? parsePort(inputUrl) : null;
  if (port && tunnels.has(port)) {
    const t = tunnels.get(port)!;
    try { t.proc.kill("SIGTERM"); } catch {}
    tunnels.delete(port);
    return { ok: true, stoppedPort: port };
  }
  for (const [p, t] of tunnels) { try { t.proc.kill("SIGTERM"); } catch {} tunnels.delete(p); }
  return { ok: true, stoppedAll: true };
}

export async function handleSpyroBoxHttp(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): Promise<boolean> {
  if (!path.startsWith("/api/spyro-box")) return false;
  const method = (req.method || "GET").toUpperCase();
  try {
    if (path === "/api/spyro-box/status" && method === "GET") {
      const url = String(query.get("url") || query.get("port") || "");
      if (!url) return json(res, 400, { ok: false, error: "url or port is required" }), true;
      return json(res, 200, await getSpyroBoxStatus(url)), true;
    }
    if (path === "/api/spyro-box/start" && method === "POST") {
      const body = await readBody(req);
      const url = String(body.url || body.port || query.get("url") || "");
      if (!url) return json(res, 400, { ok: false, error: "url or port is required" }), true;
      return json(res, 200, await startSpyroBoxTunnel(url, { allowInternetTunnel: body.allowInternetTunnel === true })), true;
    }
    if (path === "/api/spyro-box/stop" && method === "POST") {
      const body = await readBody(req);
      return json(res, 200, stopSpyroBoxTunnel(String(body.url || body.port || ""))), true;
    }
    return json(res, 404, { ok: false, error: "Not found" }), true;
  } catch (e: any) {
    return json(res, 500, { ok: false, error: e?.message || String(e) }), true;
  }
}
