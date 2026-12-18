import type { IncomingMessage, ServerResponse } from "node:http";
import { WebSocket } from "ws";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ContentPart } from "../types.js";
import type { MaxConversationRuntime } from "./conversation-runtime.js";
import { DEFAULT_BASE_URLS } from "../config.js";
import { randomUUID } from "node:crypto";

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
};

/** Return true only for paths implemented here so unported conversation APIs
 * can continue through the launcher's Python fallback. */
function supportsMaxConversationRoute(path: string, method: string): boolean {
  if (path === "/api/conversations") return method === "GET" || method === "POST";
  if (path === "/api/conversations/search" || path === "/api/conversations/count") return method === "GET";
  const match = path.match(/^\/api\/conversations\/[^/]+(.*)$/);
  if (!match) return false;
  const suffix = match[1];
  if (suffix === "") return method === "GET" || method === "PATCH" || method === "DELETE";
  if (["/goal", "/goal/stop", "/goal/resume", "/runtime/reprovision", "/condense", "/ask_agent", "/fork", "/confirmation_policy", "/switch_llm", "/run", "/interrupt", "/pause", "/events/respond_to_confirmation"].includes(suffix)) return method === "POST";
  if (["/runtime", "/agent_final_response", "/events/search"].includes(suffix)) return method === "GET";
  if (suffix === "/events") return method === "POST";
  if (suffix === "/events/count") return method === "GET";
  return /^\/events\/[^/]+$/.test(suffix) && method === "GET";
}

function filterEvents(
  entries: ReturnType<MaxConversationRuntime["events"]>,
  query: URLSearchParams,
) {
  const kind = query.get("kind")?.toLowerCase();
  const source = query.get("source")?.toLowerCase();
  const body = query.get("body")?.toLowerCase();
  const after = query.get("timestamp__gte");
  const before = query.get("timestamp__lt");
  const from = after ? Date.parse(after) : Number.NaN;
  const until = before ? Date.parse(before) : Number.NaN;
  const filtered = entries.filter(({ event }) => {
    if (kind && !event.kind.toLowerCase().includes(kind)) return false;
    if (source && String(event.source || "").toLowerCase() !== source) return false;
    if (body) {
      const message = (event as any).llm_message?.content;
      const text = Array.isArray(message) ? message.map((part: any) => part.text || "").join(" ") : "";
      if (!text.toLowerCase().includes(body)) return false;
    }
    const timestamp = Date.parse(event.timestamp);
    if (Number.isFinite(from) && timestamp < from) return false;
    if (Number.isFinite(until) && timestamp >= until) return false;
    return true;
  });
  if (query.get("sort_order") === "TIMESTAMP_DESC") {
    return filtered.sort((a, b) => b.event.timestamp.localeCompare(a.event.timestamp) || b.seq - a.seq);
  }
  return filtered.sort((a, b) => a.event.timestamp.localeCompare(b.event.timestamp) || a.seq - b.seq);
}

function agentInput(content: unknown): string | ContentPart[] {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: ContentPart[] = [];
  for (const part of content) {
    if (part?.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
      continue;
    }
    if (part?.type === "image" && Array.isArray(part.image_urls)) {
      for (const value of part.image_urls) {
        if (typeof value !== "string") continue;
        const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i);
        if (!match) throw new Error("Node Max currently accepts image messages as base64 data URLs.");
        parts.push({ type: "image", media_type: match[1], data: match[2] });
      }
    }
  }
  return parts;
}

interface ConversationListSnapshot {
  items: Array<Record<string, any>>;
  queryKey: string;
  expiresAt: number;
}

const conversationListSnapshots = new Map<string, ConversationListSnapshot>();
const SNAPSHOT_TTL_MS = 5 * 60_000;
const MAX_SNAPSHOTS = 8;

function pruneConversationSnapshots(now = Date.now()): void {
  for (const [id, snapshot] of conversationListSnapshots) {
    if (snapshot.expiresAt <= now) conversationListSnapshots.delete(id);
  }
  while (conversationListSnapshots.size > MAX_SNAPSHOTS) {
    const oldest = conversationListSnapshots.keys().next().value;
    if (!oldest) break;
    conversationListSnapshots.delete(oldest);
  }
}

/** REST compatibility for the Agent Canvas conversation lifecycle (Node runtime). */
export async function handleMaxConversationHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
  runtime: MaxConversationRuntime,
  expectedSessionKeys: () => string[],
): Promise<boolean> {
  const method = req.method || "GET";
  const isConversationCollection = path === "/api/conversations"
    || path === "/api/conversations/search"
    || path === "/api/conversations/count";
  const conversationPath = path.match(/^\/api\/conversations\/([^/]+)/);
  if (!isConversationCollection && !conversationPath) return false;
  if (!supportsMaxConversationRoute(path, method)) {
    return json(res, 501, { detail: `Node Max runtime does not implement ${method} ${path}.` }), true;
  }
  const expectedKeys = expectedSessionKeys();
  const suppliedKey = req.headers["x-session-api-key"];
  const loopback = (() => { const a = (req.socket as any)?.remoteAddress || ""; return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1"; })();
  const ok = loopback || (typeof suppliedKey === "string" && suppliedKey.length > 0 && (expectedKeys.length === 0 || expectedKeys.includes(suppliedKey)));
  if (!ok) {
    return json(res, 401, { detail: "Invalid session API key." }), true;
  }
  const body = async () => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += data.length;
      if (size > 8 * 1024 * 1024) throw new Error("Request body too large.");
      chunks.push(data);
    }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
  };
  const toInfo = (record: NonNullable<ReturnType<typeof runtime.get>>) => {
    const summary = runtime.summary(record);
    const usageMetrics = record.stats?.usage_to_metrics.default;
    return {
      id: record.id,
      title: record.title,
      created_at: new Date(record.createdAt).toISOString(),
      updated_at: new Date(record.updatedAt).toISOString(),
      execution_status: summary.execution_status.toLowerCase(),
      conversation_url: summary.conversation_url,
      session_api_key: suppliedKey,
      workspace: summary.workspace,
      persistence_dir: null,
      max_iterations: 120,
      stuck_detection: true,
      confirmation_policy: record.confirmationPolicy || { kind: "NeverConfirm" },
      activated_knowledge_skills: [], invoked_skills: [], blocked_actions: {}, blocked_messages: {},
      last_user_message_id: null, leaf_event_id: record.events.at(-1)?.event.id || null,
      stats: record.stats || { usage_to_metrics: {} },
      metrics: usageMetrics ? {
        accumulated_cost: usageMetrics.accumulated_cost,
        max_budget_per_task: usageMetrics.max_budget_per_task,
        accumulated_token_usage: usageMetrics.accumulated_token_usage,
      } : null,
      secret_registry: {}, agent_state: {}, hook_config: null,
      forked_from_conversation_id: record.forkedFromConversationId || null,
      forked_from_event_id: record.forkedFromEventId || null,
      parent_conversation_id: null, sub_conversation_ids: [], tags: record.tags || {},
      current_model_id: summary.agent.llm.model,
      current_provider_id: record.llm?.provider || "spyro",
      available_models: [],
      supports_runtime_model_switch: true,
      launched_agent_profile: null,
      agent: { ...summary.agent, agent_context: { skills: [] } },
      client_tools: [], tool_module_qualnames: {}, runtime_info: null,
    };
  };
  const buildConversationListSnapshot = async (): Promise<Array<Record<string, any>>> => {
    const status = query.get("status") || undefined;
    const tags = query.getAll("tag");
    const sortOrder = query.get("sort_order") || "UPDATED_AT_DESC";
    const items = new Map<string, Record<string, any>>();

    const nodeCount = runtime.count({ status, tags });
    for (let offset = 0; offset < nodeCount; offset += 200) {
      const records = runtime.list({ limit: 200, offset, status, tags, sortOrder });
      for (const record of records) items.set(record.id, toInfo(record));
      if (!records.length) break;
    }

    const createdOrder = sortOrder.startsWith("CREATED_AT");
    const descending = sortOrder.endsWith("_DESC") || sortOrder === "UPDATED_AT_DESC";
    return [...items.values()].sort((left, right) => {
      const leftDate = Date.parse(String(left[createdOrder ? "created_at" : "updated_at"] || "")) || 0;
      const rightDate = Date.parse(String(right[createdOrder ? "created_at" : "updated_at"] || "")) || 0;
      const primary = leftDate - rightDate;
      return (descending ? -primary : primary) || String(left.id).localeCompare(String(right.id));
    });
  };
  const searchQueryKey = JSON.stringify({
    status: query.get("status") || "",
    tags: query.getAll("tag").sort(),
    sortOrder: query.get("sort_order") || "UPDATED_AT_DESC",
  });
  const pathParts = path.split("/").filter(Boolean);

  try {
    if (path === "/api/conversations" && method === "POST") {
      const payload = await body();
      const explicitCwd = payload.workspace?.working_dir || "";
      const baseMax = join(homedir(), ".spyro-max", "workspaces");
      const defaultCwd = join(baseMax, `max-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`);
      const cwd = explicitCwd || defaultCwd;
      if (!explicitCwd) { try { mkdirSync(cwd, { recursive: true, mode: 0o700 }); } catch {} }
      const record = runtime.create(cwd, payload.title || "New conversation", payload.tags || {});
      const message = payload.initial_message ? agentInput(payload.initial_message.content) : "";
      if (message !== "") {
      runtime.queueMessage(record.id, message);
        void runtime.runPending(record.id).catch((error) => console.error("[max-node] initial run failed", error));
      }
      return json(res, 200, toInfo(record)), true;
    }
    if (path === "/api/conversations/search" && method === "GET") {
      const limit = Number(query.get("limit")) || 20;
      const pageId = query.get("page_id") || "0";
      const cursor = /^spyro-list:([0-9a-f-]+):(\d+)$/i.exec(pageId);
      if (!cursor && !/^\d+$/.test(pageId)) return false;
      pruneConversationSnapshots();
      let snapshotId: string;
      let items: Array<Record<string, any>>;
      let offset: number;
      if (cursor) {
        snapshotId = cursor[1];
        offset = Number(cursor[2]);
        const snapshot = conversationListSnapshots.get(snapshotId);
        if (!snapshot || snapshot.expiresAt <= Date.now()) {
          conversationListSnapshots.delete(snapshotId);
          return json(res, 410, { detail: "Conversation search page expired; refresh the conversation list." }), true;
        }
        if (snapshot.queryKey !== searchQueryKey) {
          return json(res, 400, { detail: "Conversation search filters changed; restart pagination." }), true;
        }
        items = snapshot.items;
      } else {
        snapshotId = randomUUID();
        offset = Number(pageId) || 0;
        items = await buildConversationListSnapshot();
        conversationListSnapshots.set(snapshotId, { items, queryKey: searchQueryKey, expiresAt: Date.now() + SNAPSHOT_TTL_MS });
        pruneConversationSnapshots();
      }
      const safeLimit = Math.min(100, Math.max(1, Number.isFinite(limit) ? limit : 20));
      const pageItems = items.slice(offset, offset + safeLimit);
      const nextPageId = offset + pageItems.length < items.length
        ? `spyro-list:${snapshotId}:${offset + pageItems.length}`
        : null;
      return json(res, 200, {
        items: pageItems.map((item) => ({ ...item, session_api_key: suppliedKey })),
        next_page_id: nextPageId,
        total_count: items.length,
      }), true;
    }
    if (path === "/api/conversations" && method === "GET") {
      const ids = query.getAll("ids");
      if (ids.length) {
        const records = ids.map((id) => runtime.get(id) || null);
        return json(res, 200, records.map((record) => record ? ("events" in record ? toInfo(record as NonNullable<ReturnType<typeof runtime.get>>) : record) : null)), true;
      }
      const offset = Number(query.get("offset")) || 0;
      const records = runtime.list({ limit: Number(query.get("limit")) || 100, offset });
      return json(res, 200, records.map(toInfo)), true;
    }
    if (path === "/api/conversations/count" && method === "GET") {
      return json(res, 200, (await buildConversationListSnapshot()).length), true;
    }
    if (pathParts[0] !== "api" || pathParts[1] !== "conversations" || !pathParts[2]) return false;

    const id = pathParts[2];
    const record = runtime.get(id);
    if (!record) return json(res, 404, { detail: "Conversation not found." }), true;
    const tail = pathParts.slice(3).join("/");
    const suffix = tail ? `/${tail}` : "";
    if (suffix === "/goal" && method === "POST") {
      const payload = await body();
      if (typeof payload.objective !== "string" || !payload.objective.trim()) {
        return json(res, 400, { detail: "Goal objective must not be empty." }), true;
      }
      const maxIterations = payload.max_iterations === undefined ? 10 : Number(payload.max_iterations);
      if (!Number.isInteger(maxIterations) || maxIterations < 1) {
        return json(res, 400, { detail: "max_iterations must be at least 1." }), true;
      }
      try {
        void runtime.startGoal(id, payload.objective, maxIterations).catch((error) => {
          console.error("[max-node] goal loop failed", error);
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const status = detail.includes("already running") ? 409 : detail.includes("not found") ? 404 : 400;
        return json(res, status, { detail }), true;
      }
      return json(res, 200, { success: true }), true;
    }
    if (suffix === "/goal/stop" && method === "POST") {
      runtime.stopGoal(id);
      return json(res, 200, { success: true }), true;
    }
    if (suffix === "/goal/resume" && method === "POST") {
      try {
        void runtime.resumeGoal(id).catch((error) => console.error("[max-node] goal resume failed", error));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const status = detail.includes("already running") ? 409 : 400;
        return json(res, status, { detail }), true;
      }
      return json(res, 200, { success: true }), true;
    }
    if (suffix === "/runtime" && method === "GET") {
      return json(res, 200, { runtime_status: "available", can_resume: true, runtime_error: null }), true;
    }
    if (suffix === "/runtime/reprovision" && method === "POST") {
      return json(res, 200, { runtime_status: "available", can_resume: true, runtime_error: null }), true;
    }
    if (suffix === "/condense" && method === "POST") {
      if (record.status === "running" || record.status === "waiting_for_input") {
        return json(res, 409, { detail: "Cannot condense a conversation while it is active." }), true;
      }
      const note = await runtime.condense(id);
      return json(res, 200, { success: true, note }), true;
    }
    if (suffix === "/ask_agent" && method === "POST") {
      const payload = await body();
      if (typeof payload.question !== "string" || !payload.question.trim()) {
        return json(res, 422, { detail: "question must be a non-empty string." }), true;
      }
      const response = await runtime.askAgent(id, payload.question);
      return json(res, 200, { response }), true;
    }
    if (suffix === "/agent_final_response" && method === "GET") {
      const message = [...record.messages].reverse().find((item) => item.role === "assistant");
      const response = typeof message?.content === "string"
        ? message.content
        : Array.isArray(message?.content)
          ? message.content.filter((part) => part.type === "text").map((part) => part.text).join("")
          : "";
      return json(res, 200, { response }), true;
    }
    if (suffix === "" && method === "PATCH") {
      const payload = await body();
      const unsupported = Object.keys(payload).filter((key) => !["title", "tags"].includes(key));
      if (unsupported.length) {
        return json(res, 501, { detail: `Node Max metadata update does not implement: ${unsupported.join(", ")}.` }), true;
      }
      const updated = runtime.updateMetadata(id, {
        ...(typeof payload.title === "string" ? { title: payload.title } : {}),
        ...(payload.tags && typeof payload.tags === "object" && !Array.isArray(payload.tags) ? { tags: payload.tags } : {}),
      });
      return updated ? json(res, 200, { success: true }) : json(res, 404, { detail: "Conversation not found." }), true;
    }
    if (suffix === "/fork" && method === "POST") {
      const payload = await body();
      const fork = runtime.fork(id, {
        ...(typeof payload.id === "string" ? { id: payload.id } : {}),
        ...(typeof payload.title === "string" ? { title: payload.title } : {}),
        ...(payload.tags && typeof payload.tags === "object" && !Array.isArray(payload.tags) ? { tags: payload.tags } : {}),
        resetMetrics: payload.reset_metrics === true,
      });
      return fork ? json(res, 200, toInfo(fork)) : json(res, 404, { detail: "Conversation not found." }), true;
    }
    if (suffix === "/confirmation_policy" && method === "POST") {
      const payload = await body();
      const policy = payload.policy && typeof payload.policy === "object" && !Array.isArray(payload.policy)
        ? payload.policy as Record<string, unknown>
        : null;
      const policyKind = policy?.kind;
      const policyType = policy?.type;
      if (!(policyKind === "AlwaysConfirm" || policyKind === "NeverConfirm" || policyType === "always" || policyType === "never")) {
        return json(res, 501, { detail: "Node Max supports AlwaysConfirm and NeverConfirm policies." }), true;
      }
      const updated = runtime.setConfirmationPolicy(id, policy!);
      return updated ? json(res, 200, { success: true }) : json(res, 404, { detail: "Conversation not found." }), true;
    }
    if (suffix === "/switch_llm" && method === "POST") {
      const payload = await body();
      const llm = payload.llm && typeof payload.llm === "object" && !Array.isArray(payload.llm)
        ? payload.llm as Record<string, unknown>
        : null;
      const model = typeof llm?.model === "string" ? llm.model.trim() : "";
      const provider = typeof llm?.provider === "string" ? llm.provider.trim() : record.llm?.provider || "";
      if (!model || !provider) return json(res, 400, { detail: "A provider and model are required." }), true;
      // Allow Spyro (Studio-configured) as a provider selection.
      const allowed = provider === "spyro" || Object.hasOwn(DEFAULT_BASE_URLS, provider);
      if (!allowed || model.length > 256) {
        return json(res, 400, { detail: "The provider or model is invalid." }), true;
      }
      try {
        const updated = runtime.switchLlm(id, { provider, model });
        return updated ? json(res, 200, { success: true }) : json(res, 404, { detail: "Conversation not found." }), true;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return json(res, 409, { detail }), true;
      }
    }
    if (suffix === "/events" && method === "POST") {
      const payload = await body();
      const content = agentInput(payload.content);
      if (payload.role === "user") {
        const answeredQuestion = runtime.queueMessage(id, content);
        if (!answeredQuestion && payload.run === true) void runtime.runPending(id).catch((err) => console.error("[max-node] run failed", err));
      }
      return json(res, 200, { role: payload.role || "user", content: payload.content ?? [{ type: "text", text: "" }] }), true;
    }
    if (suffix === "/events" && method === "GET") return json(res, 200, runtime.events(id).map(({ event }) => event)), true;
    if (suffix === "/events/count" && method === "GET") return json(res, 200, filterEvents(runtime.events(id), query).length), true;
    if (suffix === "/events/search" && method === "GET") {
      const filtered = filterEvents(runtime.events(id), query);
      const offset = Math.max(0, Number(query.get("page_id")) || 0);
      const limit = Math.min(100, Math.max(1, Number(query.get("limit")) || 100));
      const page = filtered.slice(offset, offset + limit);
      const next = offset + page.length < filtered.length ? String(offset + page.length) : null;
      return json(res, 200, { items: page.map(({ event }) => event), next_page_id: next }), true;
    }
    if (/^\/events\/[^/]+$/.test(suffix) && method === "GET") {
      const eventId = suffix.slice("/events/".length);
      const event = runtime.events(id).find(({ event: item }) => item.id === eventId)?.event;
      return event
        ? json(res, 200, event)
        : json(res, 404, { detail: "Event not found." }), true;
    }
    if (suffix === "/run" && method === "POST") {
      if (!runtime.canRunPending(id)) return json(res, 409, { detail: "No queued message is available to run." }), true;
      void runtime.runPending(id).catch((error) => console.error("[max-node] resumed run failed", error));
      return json(res, 200, { status: "accepted" }), true;
    }
    if (suffix === "/interrupt" && method === "POST") return json(res, 200, { interrupted: runtime.interrupt(id) }), true;
    if (suffix === "/pause" && method === "POST") return json(res, 200, { paused: runtime.pause(id) }), true;
    if (suffix === "/events/respond_to_confirmation" && method === "POST") {
      const payload = await body();
      return runtime.respondToConfirmation(id, Boolean(payload.accept))
        ? json(res, 200, { accepted: Boolean(payload.accept) })
        : json(res, 409, { detail: "No pending confirmation." }), true;
    }
    if (suffix === "" && method === "GET") return json(res, 200, toInfo(record)), true;
    if (suffix === "" && method === "DELETE") {
      const deleted = await runtime.delete(id);
      return json(res, deleted ? 200 : 404, { deleted }), true;
    }
    return json(res, 501, { detail: `Node Max runtime does not implement ${method} ${path}.` }), true;
  } catch (error) {
    return json(res, 400, { detail: error instanceof Error ? error.message : String(error) }), true;
  }
}

/** Attach one Agent Canvas session socket to the durable event stream. */
export function attachMaxConversationSocket(
  ws: WebSocket,
  requestUrl: string,
  runtime: MaxConversationRuntime,
  expectedSessionKeys: () => string[],
): void {
  const url = new URL(requestUrl, "http://localhost");
  const match = url.pathname.match(/\/sockets\/session\/([0-9a-f-]+)/i);
  const id = match?.[1];
  if (!id || !runtime.get(id)) {
    ws.close(1008, "Conversation not found");
    return;
  }
  let unsubscribe: (() => void) | undefined;
  let authenticated = false;
  const after = Number(url.searchParams.get("after_seq") || 0);
  const remoteAddr = (ws as any)._socket?.remoteAddress || "";
  const isLoopback = remoteAddr === "127.0.0.1" || remoteAddr === "::1" || remoteAddr === "::ffff:127.0.0.1" || remoteAddr === "";
  const doSubscribe = () => {
    if (unsubscribe) return;
    authenticated = true;
    unsubscribe = runtime.subscribe(id, after, (frame) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
    });
  };
  // Local dev UX: loopback can stream without a session key/auth frame.
  const authTimeout = setTimeout(() => {
    if (isLoopback) { doSubscribe(); return; }
    ws.close(1008, "Session authentication required");
  }, 5_000);
  if (isLoopback) { clearTimeout(authTimeout); doSubscribe(); }
  ws.on("close", () => {
    clearTimeout(authTimeout);
    unsubscribe?.();
  });
  ws.on("message", (raw) => {
    try {
      const payload = JSON.parse(raw.toString());
      if (!authenticated) {
        const expected = expectedSessionKeys();
        const key = payload.session_api_key;
        const ok = payload.type === "auth" && (isLoopback || (typeof key === "string" && key.length > 0 && (expected.length === 0 || expected.includes(key))));
        if (!ok) {
          ws.close(1008, "Invalid session API key");
          return;
        }
        clearTimeout(authTimeout);
        doSubscribe();
        return;
      }
      if (payload.type === "auth") return;
      if (payload.role !== "user") return;
      const content = agentInput(payload.content);
      const answeredQuestion = runtime.queueMessage(id, content);
      if (!answeredQuestion && payload.run === true) void runtime.runPending(id).catch((error) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "error", code: "run_failed", detail: error instanceof Error ? error.message : String(error) }));
      });
    } catch (error) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "error", code: "invalid_message", detail: "Invalid session message." }));
    }
  });
}
