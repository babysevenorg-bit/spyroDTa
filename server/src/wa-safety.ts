import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const dir = join(homedir(), ".claude-free");
const logFile = join(dir, "whatsapp-audit.jsonl");
const last = new Map<string, number>();

export function audit(event: Record<string, unknown>) {
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), ...event }) + "\n", "utf-8");
  } catch {}
}

export function rateLimit(jid: string, ms = 1500): boolean {
  const now = Date.now();
  const prev = last.get(jid) || 0;
  if (now - prev < ms) return false;
  last.set(jid, now);
  return true;
}
