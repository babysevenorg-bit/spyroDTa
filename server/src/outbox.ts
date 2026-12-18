import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export type OutboxItem = { id: string; createdAt: string; kind: "text"|"document"; toJid: string; text?: string; filePath?: string; fileName?: string; mime?: string; caption?: string; status: "pending"|"approved"|"rejected"|"sent"|"failed"; error?: string; reason?: string };

const dir = join(homedir(), ".claude-free");
const file = join(dir, "outbox.json");
function load(): OutboxItem[] { try { if (!existsSync(file)) return []; return JSON.parse(readFileSync(file, "utf-8")); } catch { return []; } }
function save(items: OutboxItem[]) { if (!existsSync(dir)) mkdirSync(dir,{recursive:true}); writeFileSync(file, JSON.stringify(items.slice(-200), null, 2), "utf-8"); }
function id() { return Math.random().toString(36).slice(2,10); }

export function listOutbox() { return load().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)); }
export function addOutbox(item: Omit<OutboxItem,"id"|"createdAt"|"status">) { const items = load(); const rec: OutboxItem = { id:id(), createdAt:new Date().toISOString(), status:"pending", ...item }; items.push(rec); save(items); return rec; }
export function setOutboxStatus(idv: string, status: OutboxItem["status"], error?: string) { const items = load(); const it = items.find(x=>x.id===idv); if(!it) return null; it.status=status; if(error) it.error=error; save(items); return it; }
export function getOutbox(idv: string) { return load().find(x=>x.id===idv); }
