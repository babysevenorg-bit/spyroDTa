import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const dir = join(homedir(), ".claude-free");
const file = join(dir, "n8n-admin.json");
const base = "http://127.0.0.1:5678";

type N8nAdmin = { email: string; password: string; ownerSetupDone?: boolean; cookie?: string };
function load(): N8nAdmin | null { try { if (!existsSync(file)) return null; return JSON.parse(readFileSync(file,"utf-8")); } catch { return null; } }
function save(v: N8nAdmin) { if (!existsSync(dir)) mkdirSync(dir,{recursive:true}); writeFileSync(file, JSON.stringify(v,null,2), "utf-8"); }
function ensureCreds(): N8nAdmin {
  const existing = load();
  if (existing?.email && existing?.password) return existing;
  const v = { email: "spyro@local.spyro", password: `Spyro-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}!aA1`, ownerSetupDone: false };
  save(v); return v;
}

async function fetchJson(path: string, init: RequestInit = {}, cookie?: string) {
  const headers: any = { "Content-Type": "application/json", ...(init.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(base + path, { ...init, headers });
  const text = await r.text();
  let data: any = null; try { data = JSON.parse(text); } catch { data = text; }
  const setCookie = (r.headers as any).get?.("set-cookie") || "";
  return { ok: r.ok, status: r.status, data, setCookie, text };
}

export async function ensureN8nReady(): Promise<{ ok: boolean; error?: string }> {
  try {
    const settings = await fetchJson("/rest/settings");
    if (!settings.ok) return { ok: false, error: `n8n not reachable (${settings.status})` };
    const showSetup = !!settings.data?.data?.userManagement?.showSetupOnFirstLoad;
    const creds = ensureCreds();
    if (showSetup && !creds.ownerSetupDone) {
      const setup = await fetchJson("/rest/owner/setup", { method: "POST", body: JSON.stringify({ email: creds.email, firstName: "Spyro", lastName: "Owner", password: creds.password }) });
      if (setup.ok) { creds.ownerSetupDone = true; save(creds); }
      else {
        // may already be set up
        creds.ownerSetupDone = true; save(creds);
      }
    }
    return { ok: true };
  } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
}

export async function n8nLogin(): Promise<{ ok: boolean; cookie?: string; error?: string }> {
  const creds = ensureCreds();
  const login = await fetchJson("/rest/login", { method: "POST", body: JSON.stringify({ emailOrLdapLoginId: creds.email, password: creds.password }) });
  if (!login.ok) return { ok: false, error: login.data?.message || `Login failed (${login.status})` };
  const cookie = String(login.setCookie || "").split(",").map((s: string) => s.split(";")[0]).filter(Boolean).join("; ");
  if (cookie) { creds.cookie = cookie; save(creds); }
  return { ok: true, cookie };
}

let cachedCookie: string | null = null;
let cookieAt = 0;
export async function getN8nAuthCookie(): Promise<string | null> {
  if (cachedCookie && Date.now() - cookieAt < 1000 * 60 * 30) return cachedCookie;
  const r = await n8nLogin().catch(() => ({ ok: false as const }));
  if (r.ok && r.cookie) { cachedCookie = r.cookie; cookieAt = Date.now(); return cachedCookie; }
  return null;
}

export async function n8nCreateAutomationWorkflow(automationId: string, automationName: string): Promise<{ ok: boolean; workflowId?: string; error?: string }> {
  const ready = await ensureN8nReady();
  if (!ready.ok) return { ok: false, error: ready.error };
  const auth = await n8nLogin();
  if (!auth.ok || !auth.cookie) return { ok: false, error: auth.error || "n8n login failed" };
  const wf = {
    name: `Spyro: ${automationName}`,
    nodes: [
      { parameters: { rule: { interval: [{ field: "cronExpression", expression: "0 9,13,18 * * *" }] } }, id: "cron1", name: "Daily Sections (9am/1pm/6pm)", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [260, 260] },
      { parameters: { method: "POST", url: "http://127.0.0.1:8791/api/automations/run-next", sendBody: true, specifyBody: "json", jsonBody: `={"automationId":"${automationId}","source":"n8n"}`, options: {} }, id: "http1", name: "Spyro Run Next Task", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [560, 260] }
    ],
    connections: { "Daily Sections (9am/1pm/6pm)": { main: [[{ node: "Spyro Run Next Task", type: "main", index: 0 }]] } },
    settings: { executionOrder: "v1" },
  };
  const created = await fetchJson("/rest/workflows", { method: "POST", body: JSON.stringify(wf) }, auth.cookie);
  if (!created.ok) return { ok: false, error: created.data?.message || `Failed to create workflow (${created.status})` };
  const workflowId = created.data?.data?.id || created.data?.id;
  const versionId = created.data?.data?.versionId || created.data?.versionId;
  if (workflowId) {
    // try activate (n8n versions vary)
    const act = await fetchJson(`/rest/workflows/${workflowId}/activate`, { method: "POST", body: JSON.stringify(versionId ? { versionId } : {}) }, auth.cookie);
    if (!act.ok) await fetchJson(`/rest/workflows/${workflowId}`, { method: "PATCH", body: JSON.stringify({ active: true, versionId }) }, auth.cookie);
  }
  return { ok: true, workflowId };
}
