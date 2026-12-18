import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

type TgConfig = { enabled?: boolean; botToken?: string; allowedChatId?: string; lastUpdateId?: number; ownerName?: string; pairCode?: string; pairExpiresAt?: number };
const dir = join(homedir(), ".claude-free");
const file = join(dir, "telegram.json");

function load(): TgConfig { try { if (!existsSync(file)) return {}; return JSON.parse(readFileSync(file, "utf-8")); } catch { return {}; } }
export function saveTelegramConfig(patch: Partial<TgConfig>) { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); const next = { ...load(), ...patch }; writeFileSync(file, JSON.stringify(next, null, 2), "utf-8"); return next; }
export function getTelegramConfig(): TgConfig { const c = load(); return { enabled: !!c.enabled, botToken: c.botToken ? "***configured***" : "", allowedChatId: c.allowedChatId || "", lastUpdateId: c.lastUpdateId || 0, ownerName: c.ownerName || "", pairCode: c.pairCode && (c.pairExpiresAt||0) > Date.now() ? c.pairCode : "", pairExpiresAt: c.pairExpiresAt || 0 }; }
function raw(): TgConfig { return load(); }

export async function sendTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
  const c = raw();
  if (!c.botToken || !c.allowedChatId) return { ok: false, error: "Telegram not configured (bot token + chat id required)." };
  try {
    const r = await fetch(`https://api.telegram.org/bot${c.botToken}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: c.allowedChatId, text: text.slice(0, 4000) }),
    });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) return { ok: false, error: d?.description || `Telegram HTTP ${r.status}` };
    return { ok: true };
  } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
}

export type TelegramCommand =
  | { type: "status" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "approve"; id: string }
  | { type: "reject"; id: string }
  | { type: "text"; text: string };

export function parseTelegramCommand(text: string): TelegramCommand {
  const t = (text || "").trim();
  const m = t.match(/^(\/)?(status|pause|resume)\b/i);
  if (m) return { type: m[2].toLowerCase() as any };
  const a = t.match(/^(\/)?(approve|yes)\s+(\S+)/i); if (a) return { type: "approve", id: a[3] };
  const r = t.match(/^(\/)?(reject|no)\s+(\S+)/i); if (r) return { type: "reject", id: r[3] };
  return { type: "text", text: t };
}

export async function pollTelegramOnce(onCommand: (cmd: TelegramCommand, rawText: string, meta?: { name?: string }) => Promise<string | void>): Promise<void> {
  const c = raw();
  if (!c.enabled || !c.botToken) return;
  const offset = (c.lastUpdateId || 0) + 1;
  // short long-poll for near-realtime feel
  const url = `https://api.telegram.org/bot${c.botToken}/getUpdates?timeout=8&offset=${offset}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok || !Array.isArray(d.result)) return;
  let last = c.lastUpdateId || 0;
  for (const upd of d.result) {
    last = Math.max(last, Number(upd.update_id || 0));
    const msg = upd.message || upd.edited_message;
    const chatId = String(msg?.chat?.id || "");
    const text = String(msg?.text || "").trim();
    const name = String(msg?.from?.first_name || msg?.chat?.first_name || "").trim();
    if (!chatId || !text) continue;
    if (c.allowedChatId && chatId !== String(c.allowedChatId)) {
      continue; // ignore unauthorized chats
    }
    if (!c.allowedChatId) {
      const code = String(c.pairCode || "").trim();
      const okCode = code && (c.pairExpiresAt || 0) > Date.now() && (text === code || text === `/start ${code}` || text.endsWith(code));
      if (code) {
        if (!okCode) {
          await fetch(`https://api.telegram.org/bot${c.botToken}/sendMessage`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ chat_id: chatId, text: "Hi 👋 I’m Spyro. To connect this chat, please send the pairing code shown in your Spyro app." }) }).catch(()=>{});
          last = Math.max(last, Number(upd.update_id || 0));
          continue;
        }
      }
      saveTelegramConfig({ allowedChatId: chatId, ownerName: name || c.ownerName || "", pairCode: "", pairExpiresAt: 0 });
      c.allowedChatId = chatId;
    }
    if (name && !c.ownerName) saveTelegramConfig({ ownerName: name });
    const cmd = parseTelegramCommand(text);
    const reply = await onCommand(cmd, text, { name: name || c.ownerName || "" });
    if (reply) await sendTelegram(reply);
  }
  if (last !== (c.lastUpdateId || 0)) saveTelegramConfig({ lastUpdateId: last });
}

export function getTelegramOwnerName(): string { return raw().ownerName || ""; }
