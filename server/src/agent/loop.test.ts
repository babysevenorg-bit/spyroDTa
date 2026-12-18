import assert from "node:assert/strict";
import test from "node:test";
import { Agent } from "./loop.js";
import type { Provider } from "../types.js";
import type { ToolRegistry } from "../tools/index.js";

test("askAgent uses the last ten messages without tools or state changes", async () => {
  let requestMessages: unknown[] = [];
  let requestTools: unknown[] = [];
  const provider: Provider = {
    name: "test",
    model: "test-model",
    async *chat(messages, tools) {
      requestMessages = messages;
      requestTools = tools;
      yield { type: "text", text: "The direct answer." };
    },
  };
  const agent = new Agent(provider, {
    get: () => undefined,
    all: () => [],
    names: () => [],
  } as unknown as ToolRegistry, { cwd: process.cwd(), autoApprove: false });
  const history = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 === 0 ? "user" as const : "assistant" as const,
    content: `message ${index}`,
  }));
  agent.importState({ messages: history });

  const response = await agent.askAgent("What is the current task?");

  assert.equal(response, "The direct answer.");
  assert.deepEqual(requestTools, []);
  assert.equal(requestMessages.length, 11);
  assert.equal((requestMessages[0] as { content: string }).content, "message 2");
  assert.match((requestMessages[10] as { content: string }).content, /What is the current task\?/);
  assert.deepEqual(agent.messages, history);
});

test("evaluateGoal requires a high-confidence structured completion verdict", async () => {
  let usedTools: unknown[] = [];
  const provider: Provider = {
    name: "test",
    model: "test-model",
    async *chat(_messages, tools) {
      usedTools = tools;
      yield { type: "text", text: '{"score":0.99,"complete":true,"missing":""}' };
    },
  };
  const agent = new Agent(provider, {
    get: () => undefined,
    all: () => [],
    names: () => [],
  } as unknown as ToolRegistry, { cwd: process.cwd(), autoApprove: false });

  const verdict = await agent.evaluateGoal("Create the requested artifact and verify it.");

  assert.deepEqual(verdict, { score: 0.99, complete: true, missing: "" });
  assert.deepEqual(usedTools, []);
});
