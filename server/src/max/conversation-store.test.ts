import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MaxConversationStore } from "./conversation-store.js";

test("Node Max store paginates and applies status and tag filters", () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-store-"));
  try {
    const store = new MaxConversationStore(directory);
    const first = store.create(directory, "First", { project: "alpha" });
    const second = store.create(directory, "Second", { project: "beta" });
    const third = store.create(directory, "Third", { project: "alpha" });
    second.status = "running";
    store.save(second);

    const pageOne = store.list({ limit: 2, sortOrder: "CREATED_AT_DESC" });
    const pageTwo = store.list({ limit: 2, pageId: "2", sortOrder: "CREATED_AT_DESC" });
    assert.equal(pageOne.length, 2);
    assert.equal(pageTwo.length, 1);
    assert.equal(new Set([...pageOne, ...pageTwo].map(({ id }) => id)).size, 3);
    assert.deepEqual(store.list({ status: "running" }).map(({ id }) => id), [second.id]);
    assert.equal(store.count({ tags: ["alpha"] }), 2);
    assert.equal(store.count({ status: "running" }), 1);
    assert.notEqual(first.id, third.id);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Node Max forks conversation state into an isolated idle record", () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-fork-"));
  try {
    const store = new MaxConversationStore(directory);
    const source = store.create(directory, "Source", { project: "alpha" });
    source.messages.push({ role: "user", content: "Keep this history" });
    source.stats = { usage_to_metrics: { default: { total_tokens: 10 } } };
    store.save(source);

    const fork = store.fork(source.id, { title: "Branch", resetMetrics: true });

    assert(fork);
    assert.notEqual(fork.id, source.id);
    assert.equal(fork.title, "Branch");
    assert.equal(fork.status, "idle");
    assert.equal(fork.forkedFromConversationId, source.id);
    assert.deepEqual(fork.messages, source.messages);
    assert.deepEqual(fork.tags, source.tags);
    assert.equal(fork.stats, undefined);
    fork.messages[0].content = "Changed in fork";
    assert.equal(store.get(source.id)?.messages[0].content, "Keep this history");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
