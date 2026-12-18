import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export type AutomationRecord = {
  id: string;
  name: string;
  prompt?: string;
  trigger: any;
  enabled: boolean;
  state?: string;
  created_at: string;
  updated_at: string;
  last_run_at?: string | null;
  tags?: string[];
  model?: string;
  repos?: any[];
  plugins?: any[];
  timeout?: number;
  raw?: any;
};

export type AutomationRunRecord = {
  id: string;
  automation_id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  created_at: string;
  updated_at: string;
  started_at?: string;
  finished_at?: string;
  conversation_id?: string;
  error?: string | null;
  result?: string | null;
};

type Store = { automations: AutomationRecord[]; runs: AutomationRunRecord[] };

const file = join(homedir(), ".claude-free", "max-automations.json");

function load(): Store {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return { automations: Array.isArray(parsed.automations) ? parsed.automations : [], runs: Array.isArray(parsed.runs) ? parsed.runs : [] };
  } catch {
    return { automations: [], runs: [] };
  }
}
function save(store: Store) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export class MaxAutomationStore {
  list(limit = 50, offset = 0) {
    const s = load();
    const items = [...s.automations].sort((a,b)=> (b.updated_at||"").localeCompare(a.updated_at||""));
    return { automations: items.slice(offset, offset+limit), total: items.length, limit, offset };
  }
  get(id: string) { return load().automations.find(a=>a.id===id); }
  create(input: any): AutomationRecord {
    const s = load();
    const now = new Date().toISOString();
    const rec: AutomationRecord = {
      id: randomUUID(),
      name: String(input.name || "Untitled automation"),
      prompt: typeof input.prompt === "string" ? input.prompt : undefined,
      trigger: input.trigger || { type: "manual" },
      enabled: input.enabled !== false,
      state: input.enabled === false ? "INACTIVE" : "ACTIVE",
      created_at: now,
      updated_at: now,
      tags: Array.isArray(input.tags) ? input.tags : [],
      model: typeof input.model === "string" ? input.model : undefined,
      repos: Array.isArray(input.repos) ? input.repos : undefined,
      plugins: Array.isArray(input.plugins) ? input.plugins : undefined,
      timeout: typeof input.timeout === "number" ? input.timeout : undefined,
      raw: input,
    };
    s.automations.unshift(rec); save(s); return rec;
  }
  update(id: string, patch: any): AutomationRecord | undefined {
    const s = load(); const i = s.automations.findIndex(a=>a.id===id); if (i<0) return undefined;
    const prev = s.automations[i];
    const next = { ...prev, ...patch, id: prev.id, created_at: prev.created_at, updated_at: new Date().toISOString() };
    if (typeof patch.enabled === "boolean") next.state = patch.enabled ? "ACTIVE" : "INACTIVE";
    s.automations[i] = next; save(s); return next;
  }
  delete(id: string): boolean {
    const s = load(); const n = s.automations.length; s.automations = s.automations.filter(a=>a.id!==id); if (s.automations.length===n) return false; save(s); return true;
  }
  listRuns(automationId: string, limit=50, offset=0) {
    const s = load();
    const items = s.runs.filter(r=>r.automation_id===automationId).sort((a,b)=> (b.created_at||"").localeCompare(a.created_at||""));
    return { runs: items.slice(offset, offset+limit), total: items.length };
  }
  createRun(automationId: string, conversationId?: string): AutomationRunRecord {
    const s = load(); const now = new Date().toISOString();
    const run: AutomationRunRecord = { id: randomUUID(), automation_id: automationId, status: "running", created_at: now, updated_at: now, started_at: now, conversation_id: conversationId };
    s.runs.unshift(run);
    const a = s.automations.find(x=>x.id===automationId); if (a) { a.last_run_at = now; a.updated_at = now; }
    save(s); return run;
  }
  finishRun(runId: string, status: AutomationRunRecord["status"], error?: string|null, result?: string|null) {
    const s = load(); const r = s.runs.find(x=>x.id===runId); if (!r) return;
    r.status=status; r.updated_at=new Date().toISOString(); r.finished_at=r.updated_at; r.error=error??null; r.result=result??null; save(s);
  }
  getRun(runId: string) { return load().runs.find(r=>r.id===runId); }
  tags() {
    const counts = new Map<string,number>();
    for (const a of load().automations) for (const t of (a.tags||[])) counts.set(t,(counts.get(t)||0)+1);
    return [...counts.entries()].map(([tag,count])=>({tag,count}));
  }
}
