import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export type SpyroAgentVersion = { v: number; at: string; name: string; purpose: string; personality: string; prompt: string; };
export type SpyroAgent = {
  id: string;
  name: string;
  purpose: string;
  personality: string;
  prompt: string;
  status: "draft" | "active" | "live";
  channel: "whatsapp" | "telegram" | "none";
  whatsappJids?: string[];
  defaultForWhatsApp?: boolean;
  testedAt?: string;
  liveAt?: string;
  version: number;
  versions: SpyroAgentVersion[];
  createdAt: string;
  updatedAt: string;
};

const dir = join(homedir(), ".claude-free");
const file = join(dir, "agents.json");
function load(): SpyroAgent[] { try { if (!existsSync(file)) return []; return JSON.parse(readFileSync(file, "utf-8")); } catch { return []; } }
function save(items: SpyroAgent[]) { if (!existsSync(dir)) mkdirSync(dir,{recursive:true}); writeFileSync(file, JSON.stringify(items, null, 2), "utf-8"); }
function id() { return Math.random().toString(36).slice(2,10); }

export function listAgents() { return load().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)); }
export function getAgent(idv: string) { return load().find(a=>a.id===idv); }
export function createAgent(input: Partial<SpyroAgent>) {
  const now = new Date().toISOString();
  const base = { name: input.name || "New Agent", purpose: input.purpose || "", personality: input.personality || "Friendly, clear, helpful.", prompt: input.prompt || "" };
  const a: SpyroAgent = { id: id(), ...base, status: (input.status as any) || "active", channel: (input.channel as any) || "whatsapp", version: 1, versions: [{ v: 1, at: now, ...base }], createdAt: now, updatedAt: now };
  const items = load(); items.push(a); save(items); return a;
}
export function updateAgent(idv: string, patch: Partial<SpyroAgent>) {
  const items = load(); const i = items.findIndex(a=>a.id===idv); if (i<0) return null;
  const prev = items[i];
  const next = { ...prev, ...patch, id: prev.id, createdAt: prev.createdAt, updatedAt: new Date().toISOString() } as SpyroAgent;
  const contentChanged = ["name","purpose","personality","prompt"].some(k => (patch as any)[k] !== undefined && (patch as any)[k] !== (prev as any)[k]);
  if (contentChanged) {
    const v = (prev.version || 1) + 1;
    next.version = v;
    next.versions = [...(prev.versions || []), { v, at: next.updatedAt, name: next.name, purpose: next.purpose, personality: next.personality, prompt: next.prompt }].slice(-20);
  } else {
    next.version = prev.version || 1;
    next.versions = prev.versions || [{ v: 1, at: prev.createdAt, name: prev.name, purpose: prev.purpose, personality: prev.personality, prompt: prev.prompt }];
  }
  items[i] = next;
  save(items); return items[i];
}
export function rollbackAgent(idv: string, version: number) {
  const items = load(); const i = items.findIndex(a=>a.id===idv); if (i<0) return null;
  const prev = items[i]; const snap = (prev.versions||[]).find(v=>v.v===version);
  if (!snap) return null;
  return updateAgent(idv, { name: snap.name, purpose: snap.purpose, personality: snap.personality, prompt: snap.prompt });
}
export function markAgentTested(idv: string) { return updateAgent(idv, { testedAt: new Date().toISOString() } as any); }
export function goLiveAgent(idv: string) { return updateAgent(idv, { status: "live", liveAt: new Date().toISOString() } as any); }
export function deleteAgent(idv: string) { const items = load().filter(a=>a.id!==idv); save(items); return true; }
