import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { MaxAutomationStore } from "./automation-store.js";
import type { MaxConversationRuntime } from "./conversation-runtime.js";

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
};

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

const store = new MaxAutomationStore();

export async function handleMaxAutomationHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
  runtime?: MaxConversationRuntime,
  workspaceCwd?: string,
): Promise<boolean> {
  if (!path.startsWith("/api/automation")) return false;
  const method = (req.method || "GET").toUpperCase();
  const sub = path.slice("/api/automation".length) || "/";

  if (method === "GET" && (sub === "/health" || sub === "/v1/health")) return json(res, 200, { status: "ok", message: "Node Max automation (local)." }), true;
  if (method === "GET" && (sub === "/sdk-version" || sub === "/v1/sdk-version")) return json(res, 200, { sdk_version: "spyro-node" }), true;
  if (method === "GET" && sub === "/v1/capabilities") {
    return json(res, 200, {
      presets: [],
      create_endpoints: ["/api/automation/v1", "/api/automation/v1/prompt"],
      supports_custom_webhooks: false,
      supports_drafts: false,
      supports_upload: false,
      supports_git_sync: false,
    }), true;
  }

  // List
  if (method === "GET" && (sub === "/v1" || sub === "/v1/" || sub === "/v1/automations")) {
    const limit = Number(query.get("limit") || 50); const offset = Number(query.get("offset") || 0);
    return json(res, 200, store.list(limit, offset)), true;
  }
  if (method === "GET" && sub === "/v1/tags") return json(res, 200, { tags: store.tags() }), true;

  // Create
  if ((method === "POST") && (sub === "/v1" || sub === "/v1/prompt" || sub === "/v1/preset/prompt" || sub === "/v1/preset/plugin" || sub === "/v1/custom")) {
    const body = await readBody(req);
    const rec = store.create(body || {});
    return json(res, 200, rec), true;
  }

  // Runs list
  const runsMatch = sub.match(/^\/v1\/([^/]+)\/runs$/);
  if (runsMatch && method === "GET") {
    const limit = Number(query.get("limit") || 50); const offset = Number(query.get("offset") || 0);
    return json(res, 200, store.listRuns(runsMatch[1], limit, offset)), true;
  }

  // Dispatch/run
  const dispatchMatch = sub.match(/^\/v1\/([^/]+)\/dispatch$/);
  const runMatch = sub.match(/^\/v1\/([^/]+)\/run$/);
  if ((dispatchMatch || runMatch) && method === "POST") {
    const id = (dispatchMatch || runMatch)![1];
    const automation = store.get(id);
    if (!automation) return json(res, 404, { detail: "Automation not found." }), true;
    await readBody(req);
    if (!runtime) {
      const run = store.createRun(id);
      store.finishRun(run.id, "failed", "No runtime available", null);
      return json(res, 200, { ...run, status: "failed" }), true;
    }
    const conv = runtime.create(automation.raw?.workspace?.working_dir || workspaceCwd || process.cwd(), `Automation: ${automation.name}`, { automation_id: id });
    const run = store.createRun(id, conv.id);
    const prompt = automation.prompt || `Run automation: ${automation.name}`;
    try {
      runtime.queueMessage(conv.id, prompt);
      void runtime.runPending(conv.id).then(() => {
        const rec = runtime.get(conv.id);
        const last = [...(rec?.messages || [])].reverse().find(m=>m.role==="assistant");
        const text = typeof last?.content === "string" ? last.content : Array.isArray(last?.content) ? last?.content.map((p:any)=>p.text||"").join("") : "";
        store.finishRun(run.id, "succeeded", null, text || null);
      }).catch((e:any)=> store.finishRun(run.id, "failed", e?.message || String(e), null));
      return json(res, 200, { ...run, conversation_id: conv.id }), true;
    } catch (e:any) {
      store.finishRun(run.id, "failed", e?.message || String(e), null);
      return json(res, 500, { detail: e?.message || String(e) }), true;
    }
  }

  // Get/delete/update single
  const oneMatch = sub.match(/^\/v1\/([^/]+)$/);
  if (oneMatch) {
    const id = oneMatch[1];
    if (method === "GET") {
      const a = store.get(id); if (!a) return json(res, 404, { detail: "Automation not found." }), true;
      return json(res, 200, a), true;
    }
    if (method === "DELETE") {
      const ok = store.delete(id); return json(res, ok ? 200 : 404, ok ? { deleted: true } : { detail: "Automation not found." }), true;
    }
    if (method === "PATCH" || method === "PUT") {
      const body = await readBody(req);
      const a = store.update(id, body || {}); if (!a) return json(res, 404, { detail: "Automation not found." }), true;
      return json(res, 200, a), true;
    }
  }

  // Run detail / cancel
  const runDetail = sub.match(/^\/v1\/runs\/([^/]+)$/);
  if (runDetail && method === "GET") {
    const r = store.getRun(runDetail[1]); if (!r) return json(res, 404, { detail: "Run not found." }), true;
    return json(res, 200, r), true;
  }
  const runCancel = sub.match(/^\/v1\/runs\/([^/]+)\/cancel$/);
  if (runCancel && method === "POST") {
    const r = store.getRun(runCancel[1]); if (!r) return json(res, 404, { detail: "Run not found." }), true;
    store.finishRun(r.id, "cancelled", "Cancelled", null); return json(res, 200, { ...r, status: "cancelled" }), true;
  }

  // webhooks/git-sync stubs (safe)
  if (method === "GET" && sub === "/v1/webhooks") return json(res, 200, { webhooks: [], total: 0 }), true;
  if (method === "GET" && sub === "/v1/git-sync/status") return json(res, 200, { configured: false, enabled: false, status: "unconfigured" }), true;
  if (method === "POST" && sub === "/v1/telemetry/consent") { await readBody(req); return json(res, 200, { ok: true }), true; }

  if (["POST","PUT","PATCH","DELETE"].includes(method)) { await readBody(req); return json(res, 501, { detail: `Node Max automation does not implement ${method} ${path}.` }), true; }
  return json(res, 404, { detail: "Not found." }), true;
}
