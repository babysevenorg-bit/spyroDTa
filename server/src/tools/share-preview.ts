import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import QR from "qrcode";
import type { Tool, ToolContext } from "./types.js";

type Tunnel = { proc: ChildProcess; publicUrl: string; localUrl: string; port: number; startedAt: number };
const tunnels = new Map<number, Tunnel>();

function parsePort(input: string): number | null {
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

function normalizeLocalUrl(input: string, port: number): string {
  const raw = String(input || "").trim();
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const u = new URL(raw);
      // tunnel should target localhost
      return `http://127.0.0.1:${port}${u.pathname || "/"}${u.search || ""}`;
    } catch {}
  }
  return `http://127.0.0.1:${port}/`;
}

async function waitForPublicUrl(proc: ChildProcess, timeoutMs = 20000): Promise<string> {
  return await new Promise((resolvePromise, reject) => {
    let buf = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for tunnel URL. Output:\n${buf.slice(-1200)}`));
    }, timeoutMs);

    const onData = (chunk: Buffer | string) => {
      buf += String(chunk);
      const m = buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m) {
        cleanup();
        resolvePromise(m[0]);
      }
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

async function makeQrPng(url: string, cwd: string): Promise<string> {
  const dir = join(cwd, ".spyro", "previews");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `phone-preview-qr-${Date.now()}.png`);
  await QR.toFile(file, url, { type: "png", width: 512, margin: 2, errorCorrectionLevel: "M" });
  return file;
}

export const sharePreviewTool: Tool = {
  name: "share_preview",
  description:
    "Spyro Box (phone preview) for web apps. Expose a local running web app URL/port to the internet via tunnel and generate a QR code for Android/iOS phone testing. " +
    "Use when the user asks to preview/test on phone, scan QR, or use Spyro Box. Prefer this over manually guessing LAN IPs. " +
    "The local dev server must already be running.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["start", "stop", "status"], description: "start (default), stop, or status" },
      url: { type: "string", description: "Local URL to share, e.g. http://127.0.0.1:3000" },
      port: { type: "number", description: "Local port (alternative to url)" },
      allowInternetTunnel: { type: "boolean", description: "Required true for start. User must explicitly grant permission before exposing local app to internet via temporary tunnel." },
    },
  },
  async execute(args: any, ctx: ToolContext) {
    const action = String(args.action || "start").toLowerCase();

    if (action === "status") {
      if (tunnels.size === 0) return "No active phone preview tunnels.";
      return [...tunnels.values()].map(t => `Port ${t.port}: ${t.publicUrl} -> ${t.localUrl}`).join("\n");
    }

    if (action === "stop") {
      const port = args.port ? Number(args.port) : (args.url ? parsePort(String(args.url)) : null);
      if (port && tunnels.has(port)) {
        const t = tunnels.get(port)!;
        try { t.proc.kill("SIGTERM"); } catch {}
        tunnels.delete(port);
        return `Stopped phone preview tunnel for port ${port}.`;
      }
      // stop all
      for (const [p, t] of tunnels) { try { t.proc.kill("SIGTERM"); } catch {} tunnels.delete(p); }
      return "Stopped all phone preview tunnels.";
    }

    const port = args.port ? Number(args.port) : (args.url ? parsePort(String(args.url)) : null);
    if (!port) return "Error: provide a local url or port (example: http://127.0.0.1:40775).";

    // Reuse existing live tunnel for same port.
    const existing = tunnels.get(port);
    if (existing && existing.proc.exitCode == null) {
      const qrPath = await makeQrPng(existing.publicUrl, ctx.cwd);
      return [
        `Phone preview is ready (existing tunnel).`,
        `Local: ${existing.localUrl}`,
        `Public (open on phone): ${existing.publicUrl}`,
        `QR code image: ${qrPath}`,
        `Scan the QR code with your Android/iOS camera to open and test the website over the internet.`,
      ].join("\n");
    }

    const localUrl = normalizeLocalUrl(String(args.url || ""), port);
    if (args.allowInternetTunnel !== true) {
      return [
        "Spyro Box needs permission before exposing this local app to the internet.",
        `Local app: ${localUrl}`,
        "Ask the user to confirm, then call share_preview again with allowInternetTunnel:true.",
        "This creates a temporary public tunnel URL and QR for phone testing (cloudflared).",
        "If they only want same-WiFi testing, use the LAN URL shown in Spyro Box UI instead.",
      ].join("\n");
    }
    // quick health check
    try {
      const r = await fetch(localUrl, { signal: AbortSignal.timeout(1500) });
      // any response means server is up
      void r;
    } catch {
      return `Error: local app is not reachable at ${localUrl}. Start the web app first (run_project), then share it.`;
    }

    const cmd = "cloudflared";
    const proc = spawn(cmd, ["tunnel", "--url", localUrl, "--no-autoupdate"], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let publicUrl: string;
    try {
      publicUrl = await waitForPublicUrl(proc, 25000);
    } catch (e: any) {
      try { proc.kill("SIGTERM"); } catch {}
      return `Error: could not create internet tunnel. ${e?.message || String(e)}\nMake sure cloudflared is installed and internet access is available.`;
    }

    const tunnel: Tunnel = { proc, publicUrl, localUrl, port, startedAt: Date.now() };
    tunnels.set(port, tunnel);
    proc.on("exit", () => {
      const cur = tunnels.get(port);
      if (cur?.proc === proc) tunnels.delete(port);
    });

    const qrPath = await makeQrPng(publicUrl, ctx.cwd);
    return [
      `Spyro Box phone preview is ready.`,
      `Local: ${localUrl}`,
      `Public (open on phone): ${publicUrl}`,
      `QR code image: ${qrPath}`,
      ``,
      `Scan the QR code with your Android/iOS camera to open and test the website over the internet.`,
      `You can also open the Spyro Box (phone icon) in Max Browser tab for QR/status controls.`,
      `Note: this public URL is temporary and works while this tunnel is running.`,
    ].join("\n");
  },
};
