import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { handleMaxConversationHttp } from "./http-adapter.js";
import type { MaxConversationRuntime } from "./conversation-runtime.js";
import type { MaxConversationRecord } from "./conversation-store.js";

const event = {
  id: "event-1",
  timestamp: "2026-01-01T00:00:00.000Z",
  kind: "test-event",
  parent_id: null,
};
const laterEvent = {
  id: "event-2",
  timestamp: "2026-01-02T00:00:00.000Z",
  kind: "other-event",
  parent_id: event.id,
};
const record: MaxConversationRecord = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Initial title",
  createdAt: Date.parse("2026-01-01T00:00:00.000Z"),
  updatedAt: Date.parse("2026-01-01T00:00:00.000Z"),
  cwd: process.cwd(),
  status: "idle",
  owner: "spyro-max",
  projectId: "00000000-0000-4000-8000-000000000001",
  messages: [],
  summary: "",
  todos: [],
  tags: { source: "test" },
  events: [{ seq: 1, event }, { seq: 2, event: laterEvent }],
};

async function requestNodeAdapter(path: string, init: RequestInit = {}) {
  const server = createServer((req, res) => {
    void handleMaxConversationHttp(
      req,
      res,
      new URL(req.url || "/", "http://localhost").pathname,
      new URL(req.url || "/", "http://localhost").searchParams,
      {
        get: (id: string) => id === record.id ? record : undefined,
        summary: () => ({
          execution_status: "IDLE",
          conversation_url: `/conversations/${record.id}`,
          workspace: { working_dir: record.cwd },
          agent: { llm: { model: "test-model" } },
        }),
        events: () => record.events,
        list: () => [record],
        count: () => 1,
        fork: (id: string, options: { title?: string }) => ({
          ...record,
          id: "00000000-0000-4000-8000-000000000003",
          title: options.title || "Forked conversation",
          forkedFromConversationId: id,
          forkedFromEventId: event.id,
        }),
        updateMetadata: (_id: string, changes: { title?: string; tags?: Record<string, string> }) => {
          if (changes.title !== undefined) record.title = changes.title;
          if (changes.tags !== undefined) record.tags = changes.tags;
          return record;
        },
        setConfirmationPolicy: (_id: string, policy: Record<string, unknown>) => {
          record.confirmationPolicy = policy;
          return record;
        },
        switchLlm: (_id: string, llm: { provider: string; model: string }) => {
          record.llm = llm;
          return record;
        },
        condense: async () => "Compacted 12 messages.",
        askAgent: async (_id: string, question: string) => `Answer: ${question}`,
        startGoal: async () => {},
        stopGoal: () => true,
        resumeGoal: async () => {},
      } as unknown as MaxConversationRuntime,
      () => ["desktop-key", "canvas-key"],
    ).then((handled: boolean) => {
      if (!handled) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("python fallback");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    return await fetch(`http://127.0.0.1:${address.port}${path}`, init);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("Node Max reports unsupported routes for Node-owned conversations without misrouting them", async () => {
  const response = await requestNodeAdapter(
    `/api/conversations/${record.id}/security_analyzer`,
    { method: "GET", headers: { "X-Session-API-Key": "canvas-key" } },
  );

  assert.equal(response.status, 501);
  assert.match((await response.json() as { detail: string }).detail, /does not implement/);
});

test("Node Max returns an individual event authenticated with either local key", async () => {
  const response = await requestNodeAdapter(
    `/api/conversations/${record.id}/events/${event.id}`,
    { headers: { "X-Session-API-Key": "canvas-key" } },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), event);
});

test("Node Max counts events for a Node-owned conversation", async () => {
  const response = await requestNodeAdapter(
    `/api/conversations/${record.id}/events/count?kind=test-event`,
    { headers: { "X-Session-API-Key": "canvas-key" } },
  );

  assert.equal(response.status, 200);
  assert.equal(await response.json(), 1);
});

test("Node Max patches conversation title and tags through the Canvas key", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ title: "Renamed", tags: { branch: "feature" } }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  assert.equal(record.title, "Renamed");
  assert.deepEqual(record.tags, { branch: "feature" });
});

test("Node Max preserves missing conversation slots in ID lookups", async () => {
  const response = await requestNodeAdapter(
    `/api/conversations?ids=${record.id}&ids=00000000-0000-4000-8000-000000000002`,
    { headers: { "X-Session-API-Key": "desktop-key" } },
  );

  assert.equal(response.status, 200);
  const conversations = await response.json() as unknown[];
  assert.equal(conversations.length, 2);
  assert.equal((conversations[0] as { id: string }).id, record.id);
  assert.equal(conversations[1], null);
});

test("Node Max conversation search returns a stable page envelope", async () => {
  const response = await requestNodeAdapter(
    "/api/conversations/search?limit=1&page_id=0&sort_order=UPDATED_AT_DESC",
    { headers: { "X-Session-API-Key": "canvas-key" } },
  );

  assert.equal(response.status, 200);
  const page = await response.json() as { items: Array<{ id: string }>; next_page_id: string | null; total_count: number };
  assert.equal(page.items[0].id, record.id);
  assert.equal(page.next_page_id, null);
  assert.equal(page.total_count, 1);
});

test("Node Max event search honors descending timestamp order", async () => {
  const response = await requestNodeAdapter(
    `/api/conversations/${record.id}/events/search?sort_order=TIMESTAMP_DESC&limit=2`,
    { headers: { "X-Session-API-Key": "canvas-key" } },
  );

  assert.equal(response.status, 200);
  const page = await response.json() as { items: Array<{ id: string }> };
  assert.deepEqual(page.items.map(({ id }) => id), [laterEvent.id, event.id]);
});

test("Node Max fork reports its source conversation and event", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/fork`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ title: "Branch" }),
  });

  assert.equal(response.status, 200);
  const fork = await response.json() as { id: string; title: string; forked_from_conversation_id: string; forked_from_event_id: string };
  assert.equal(fork.id, "00000000-0000-4000-8000-000000000003");
  assert.equal(fork.title, "Branch");
  assert.equal(fork.forked_from_conversation_id, record.id);
  assert.equal(fork.forked_from_event_id, event.id);
});

test("Node Max persists supported confirmation policies", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/confirmation_policy`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ policy: { kind: "NeverConfirm" } }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  assert.deepEqual(record.confirmationPolicy, { kind: "NeverConfirm" });
});

test("Node Max accepts a runtime model switch", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/switch_llm`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ llm: { provider: "openai", model: "gpt-test" } }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  assert.deepEqual(record.llm, { provider: "openai", model: "gpt-test" });
});

test("Node Max rejects unknown model providers", async () => {
  record.llm = { provider: "anthropic", model: "before-switch" };
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/switch_llm`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ llm: { provider: "unknown-provider", model: "gpt-test" } }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(record.llm, { provider: "anthropic", model: "before-switch" });
});

test("Node Max delegates conversation condensation to the runtime", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/condense`, {
    method: "POST",
    headers: { "X-Session-API-Key": "canvas-key" },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, note: "Compacted 12 messages." });
});

test("Node Max returns a stateless ask-agent response", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/ask_agent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ question: "What changed?" }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { response: "Answer: What changed?" });
});

test("Node Max accepts a goal request with an explicit audit limit", async () => {
  const response = await requestNodeAdapter(`/api/conversations/${record.id}/goal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-API-Key": "canvas-key",
    },
    body: JSON.stringify({ objective: "Finish the requested task", max_iterations: 4 }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
});
