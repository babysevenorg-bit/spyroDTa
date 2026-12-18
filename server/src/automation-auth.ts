import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export type AuthRole = "owner" | "customer" | "personal";
export type UnlockedChat = { jid: string; role: AuthRole; name?: string; unlockedAt: string; channel?: "whatsapp" | "telegram" };
export type AgentAccessConfig = {
  ownerName: string;
  ownerJids: string[]; // whatsapp jids or telegram chat ids
  personalPassword: string;
  globalPassword: string;
  requirePassword: boolean;
  requireApprovalForFiles: boolean;
  unlocked: UnlockedChat[];
};

const dir = join(homedir(), ".claude-free");
const file = join(dir, "automation-auth.json");

function defaults(): AgentAccessConfig {
  return { ownerName: "Owner", ownerJids: [], personalPassword: "", globalPassword: "", requirePassword: true, requireApprovalForFiles: false, unlocked: [] };
}

export function getAgentAccessConfig(): AgentAccessConfig {
  try {
    if (!existsSync(file)) return defaults();
    const d = JSON.parse(readFileSync(file, "utf-8"));
    return { ...defaults(), ...d, ownerJids: Array.isArray(d.ownerJids) ? d.ownerJids : [], unlocked: Array.isArray(d.unlocked) ? d.unlocked : [] };
  } catch { return defaults(); }
}

export function saveAgentAccessConfig(patch: Partial<AgentAccessConfig>): AgentAccessConfig {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const next = { ...getAgentAccessConfig(), ...patch };
  writeFileSync(file, JSON.stringify(next, null, 2), "utf-8");
  return next;
}

export function isUnlocked(jid: string): UnlockedChat | null {
  const cfg = getAgentAccessConfig();
  if (!jid) return null;
  if (cfg.ownerJids.includes(jid)) return { jid, role: "owner", unlockedAt: new Date().toISOString() };
  return cfg.unlocked.find((u) => u.jid === jid) || null;
}

export function unlockJid(jid: string, role: AuthRole, name?: string, channel?: "whatsapp"|"telegram") {
  const cfg = getAgentAccessConfig();
  const existing = cfg.unlocked.find((u) => u.jid === jid);
  if (existing) { existing.role = role; existing.name = name || existing.name; existing.unlockedAt = new Date().toISOString(); }
  else cfg.unlocked.push({ jid, role, name, unlockedAt: new Date().toISOString(), channel });
  saveAgentAccessConfig({ unlocked: cfg.unlocked });
}

export function lockJid(jid: string) {
  const cfg = getAgentAccessConfig();
  saveAgentAccessConfig({ unlocked: cfg.unlocked.filter((u) => u.jid !== jid) });
}

export function checkPassword(input: string): AuthRole | null {
  const cfg = getAgentAccessConfig();
  const t = String(input || "").trim();
  if (!t) return null;
  if (cfg.personalPassword && t === cfg.personalPassword) return "personal";
  if (cfg.globalPassword && t === cfg.globalPassword) return "customer";
  return null;
}
