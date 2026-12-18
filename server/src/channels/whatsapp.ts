import * as Baileys from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { existsSync, mkdirSync, rmSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const makeWASocket: any = (Baileys as any).makeWASocket || (Baileys as any).default?.default || (Baileys as any).default;
const { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage } = Baileys as any;

type WAStatus = { status: "disconnected" | "qr" | "connecting" | "connected" | "error"; qrDataUrl?: string; me?: string; error?: string; updatedAt: string; lastJid?: string };
const dir = join(homedir(), ".claude-free", "whatsapp-auth");
let sock: any = null;
let state: WAStatus = { status: "disconnected", updatedAt: new Date().toISOString() };
let onMessageHandler: ((text: string, meta?: { name?: string }) => Promise<string | void>) | null = null;
let starting = false;
let reconnectTimer: NodeJS.Timeout | null = null;
const lastSeen = new Map<string, number>();
function audit(event: Record<string, unknown>) {
  try { const f = join(dir, "..", "whatsapp-audit.jsonl"); appendFileSync(f, JSON.stringify({ts:new Date().toISOString(), ...event})+"\n","utf-8"); } catch {}
}

function setState(patch: Partial<WAStatus>) { state = { ...state, ...patch, updatedAt: new Date().toISOString() }; }
export function getWhatsAppStatus(): WAStatus { return { ...state, lastJid: (state as any).lastJid, qrDataUrl: state.status === "qr" ? state.qrDataUrl : undefined }; }
export function setWhatsAppMessageHandler(fn: (text: string, meta?: { name?: string }) => Promise<string | void>) { onMessageHandler = fn; }
function hasAuth() { return existsSync(join(dir, "creds.json")); }

export async function startWhatsApp(): Promise<WAStatus> {
  if (starting) return getWhatsAppStatus();
  if (sock && (state.status === "connected" || state.status === "connecting" || state.status === "qr")) return getWhatsAppStatus();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  starting = true;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  setState({ status: "connecting", error: undefined });
  try {
    const { state: authState, saveCreds } = await useMultiFileAuthState(dir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined as any }));
    sock = makeWASocket({
      version,
      auth: authState,
      printQRInTerminal: false,
      browser: ["Spyro", "Desktop", "1.0.0"],
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });
    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", async (u: any) => {
      const { connection, lastDisconnect, qr } = u;
      if (qr) {
        try { const qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 }); setState({ status: "qr", qrDataUrl, error: undefined }); }
        catch { setState({ status: "qr", error: "QR generated but could not render" }); }
      }
      if (connection === "open") {
        starting = false;
        const me = sock?.user?.id || sock?.user?.name || "connected";
        setState({ status: "connected", me, qrDataUrl: undefined, error: undefined });
        console.log("[whatsapp] connected as", me);
      }
      if (connection === "close") {
        const code = (lastDisconnect?.error as any)?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        const restartRequired = code === DisconnectReason.restartRequired || code === 515;
        console.log("[whatsapp] closed code=", code, "loggedOut=", loggedOut, "restartRequired=", restartRequired);
        sock = null;
        starting = false;
        if (loggedOut) {
          setState({ status: "disconnected", qrDataUrl: undefined, error: "Logged out. Scan QR again." });
        } else {
          setState({ status: "disconnected", qrDataUrl: undefined, error: restartRequired ? "Paired. Reconnecting..." : "Disconnected. Reconnecting..." });
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => { startWhatsApp().catch((e:any)=>console.log("[whatsapp] reconnect failed", e?.message||e)); }, restartRequired ? 1500 : 3000);
        }
      }
    });
    sock.ev.on("messages.upsert", async (m: any) => {
      try {
        const msg = m.messages?.[0];
        if (!msg) return;
        const remoteJid = msg.key?.remoteJid || "";
        const fromMe = !!msg.key?.fromMe;
        let text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || msg.message?.imageMessage?.caption || msg.message?.documentMessage?.caption || msg.message?.videoMessage?.caption || msg.message?.ephemeralMessage?.message?.conversation || msg.message?.ephemeralMessage?.message?.extendedTextMessage?.text || "";
        let mediaNote = "";
        let imageBase64: string | undefined;
        let imageMime: string | undefined;
        let audioBase64: string | undefined;
        let audioMime: string | undefined;
        const hasImage = !!msg.message?.imageMessage;
        const hasDoc = !!msg.message?.documentMessage;
        const hasAudio = !!msg.message?.audioMessage;
        if (hasImage) {
          mediaNote = "[User sent an image]";
          for (let attempt = 0; attempt < 2 && !imageBase64; attempt++) {
            try {
              const buf = await downloadMediaMessage(msg, "buffer", {}, { logger: undefined as any, reuploadRequest: sock.updateMediaMessage }) as Buffer;
              if (buf?.length) { imageBase64 = Buffer.from(buf).toString("base64"); imageMime = msg.message?.imageMessage?.mimetype || "image/jpeg"; }
            } catch (e:any) { console.log("[whatsapp] image download failed", attempt, e?.message || e); if (attempt === 0) await new Promise(r=>setTimeout(r, 1500)); }
          }
        }
        if (hasDoc) mediaNote = `[User sent a document: ${msg.message?.documentMessage?.fileName || "file"}]`;
        if (hasAudio) {
          mediaNote = "[User sent a voice/audio message]";
          try {
            const buf = await downloadMediaMessage(msg, "buffer", {}, { logger: undefined as any, reuploadRequest: sock.updateMediaMessage }) as Buffer;
            if (buf?.length) { audioBase64 = Buffer.from(buf).toString("base64"); audioMime = msg.message?.audioMessage?.mimetype || "audio/ogg"; }
          } catch (e:any) { console.log("[whatsapp] audio download failed", e?.message || e); }
        }
        if (!String(text).trim() && mediaNote) text = mediaNote;
        else if (mediaNote) text = `${text}\n\n${mediaNote}`;
        console.log("[whatsapp] upsert", m?.type, "fromMe=", fromMe, "jid=", remoteJid, "hasText=", !!String(text).trim(), "media=", mediaNote);
        const isSelfTest = fromMe && /^\s*(!spyro|\/spyro)\b/i.test(String(text));
        if (fromMe && !isSelfTest) return;
        const cleanText = String(text).replace(/^\s*(!spyro|\/spyro)\b\s*/i, "").trim();
        if (!cleanText) return;
        const now = Date.now();
        const prev = lastSeen.get(remoteJid) || 0;
        if (now - prev < 1200) return; // rate limit
        lastSeen.set(remoteJid, now);
        const name = msg.pushName || "there";
        if (remoteJid) (state as any).lastJid = remoteJid;
        audit({ dir: "in", jid: remoteJid, name, text: cleanText.slice(0, 500) });
        if (onMessageHandler) {
          try { await sock.sendPresenceUpdate?.("composing", remoteJid); } catch {}
          // small human delay
          await new Promise((r) => setTimeout(r, 900 + Math.min(2200, cleanText.length * 20)));
          const reply = await onMessageHandler(cleanText, { name, jid: remoteJid, channel: "whatsapp", imageBase64, imageMime, audioBase64, audioMime } as any);
          if (reply && remoteJid) {
            try { await sock.sendPresenceUpdate?.("composing", remoteJid); } catch {}
            await new Promise((r) => setTimeout(r, 400 + Math.min(1800, String(reply).length * 8)));
            await sock.sendMessage(remoteJid, { text: String(reply).slice(0, 4000) });
            audit({ dir: "out", jid: remoteJid, text: String(reply).slice(0, 500) });
            try { await sock.sendPresenceUpdate?.("paused", remoteJid); } catch {}
            console.log("[whatsapp] replied to", remoteJid);
          } else {
            try { await sock.sendPresenceUpdate?.("paused", remoteJid); } catch {}
          }
        }
      } catch (e:any) { console.log("[whatsapp] handler error", e?.message || e); }
    });
  } catch (e: any) {
    starting = false;
    setState({ status: "error", error: e?.message || String(e) });
  }
  starting = false;
  return getWhatsAppStatus();
}

export async function maybeStartWhatsApp() {
  if (hasAuth() && state.status === "disconnected" && !sock) {
    try { await startWhatsApp(); } catch {}
  }
}

export async function stopWhatsApp(logout = false): Promise<WAStatus> {
  try { if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; } } catch {}
  try { if (sock) { if (logout) await sock.logout(); else sock.end?.(); } } catch {}
  sock = null;
  starting = false;
  if (logout) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  setState({ status: "disconnected", qrDataUrl: undefined, me: undefined, error: logout ? "Logged out." : "Disconnected." });
  return getWhatsAppStatus();
}

export async function sendWhatsApp(text: string, toJid?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!sock || state.status !== "connected") return { ok: false, error: "WhatsApp not connected." };
    const jid = toJid || (state as any).lastJid || sock?.user?.id;
    if (!jid) return { ok: false, error: "No WhatsApp chat target yet. Send a message to the bot first." };
    await sock.sendMessage(jid, { text: text.slice(0, 4000) });
    return { ok: true };
  } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
}

export async function sendWhatsAppDocument(filePath: string, fileName: string, mimetype: string, caption?: string, toJid?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!sock || state.status !== "connected") return { ok: false, error: "WhatsApp not connected." };
    const jid = toJid || (state as any).lastJid || sock?.user?.id;
    if (!jid) return { ok: false, error: "No WhatsApp chat target yet. Send a message to the bot first." };
    const fs = await import("node:fs");
    const buf = fs.readFileSync(filePath);
    await sock.sendMessage(jid, { document: buf, fileName, mimetype, caption: caption?.slice(0, 1000) || "" });
    return { ok: true };
  } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
}

export function setWhatsAppLastJid(jid: string) { (state as any).lastJid = jid; }
export function getWhatsAppLastJid(): string | undefined { return (state as any).lastJid; }
