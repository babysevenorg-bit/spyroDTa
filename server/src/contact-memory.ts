import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

type Entry = { role: "user"|"assistant"; text: string; ts: string };
type Contact = { jid: string; name?: string; notes?: string; history: Entry[] };
type Store = { contacts: Record<string, Contact> };

const dir = join(homedir(), ".claude-free");
const file = join(dir, "contact-memory.json");
function load(): Store { try { if (!existsSync(file)) return {contacts:{}}; return JSON.parse(readFileSync(file,"utf-8")); } catch { return {contacts:{}}; } }
function save(s: Store) { if (!existsSync(dir)) mkdirSync(dir,{recursive:true}); writeFileSync(file, JSON.stringify(s,null,2),"utf-8"); }

export function remember(jid: string, name: string|undefined, role: "user"|"assistant", text: string) {
  if (!jid) return;
  const s = load();
  const c = s.contacts[jid] || { jid, name, history: [] };
  c.name = name || c.name;
  c.history.push({ role, text: String(text).slice(0,800), ts: new Date().toISOString() });
  if (c.history.length > 20) c.history = c.history.slice(-20);
  s.contacts[jid] = c;
  save(s);
}
export function getContactContext(jid: string): string {
  const s = load(); const c = s.contacts[jid]; if (!c) return "";
  const hist = c.history.slice(-8).map(h=>`${h.role}: ${h.text}`).join("\n");
  return `Contact: ${c.name||jid}\nRecent conversation:\n${hist}`;
}
