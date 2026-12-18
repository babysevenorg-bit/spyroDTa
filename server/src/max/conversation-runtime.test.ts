import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Agent } from "../agent/loop.js";
import { MaxConversationRuntime } from "./conversation-runtime.js";
import { MaxConversationStore, type MaxConversationRecord } from "./conversation-store.js";
import { MaxBashEventStore } from "./bash-event-store.js";

test("Node Max records Bash tool execution in the Agent Server event history", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-bash-events-"));
  try {
    const bashEvents = new MaxBashEventStore(join(directory, "bash-events.json"));
    const fakeAgent = {
      setCwd: async () => {},
      importState: () => {},
      exportState: () => ({ messages: [], summary: "", todos: [] }),
      run: async (_text: unknown, events: unknown) => {
        const emit = (events as { emit: (event: Record<string, unknown>) => void }).emit;
        emit({ type: "max_bash_command", shell_id: "sh_test", command: "pwd", cwd: directory, timeout: 10 });
        emit({ type: "max_bash_output", shell_id: "sh_test", stdout: `${directory}\n`, stderr: "", exit_code: 0, done: true });
      },
    } as unknown as Agent;
    const runtime = new MaxConversationRuntime(
      new MaxConversationStore(join(directory, "conversations")),
      () => fakeAgent,
      "http://localhost:8000",
      undefined,
      undefined,
      bashEvents,
    );
    const conversation = runtime.create(directory, "Bash event test");
    runtime.queueMessage(conversation.id, "run pwd");
    await runtime.runPending(conversation.id);

    const command = bashEvents.search(new URLSearchParams("kind__eq=BashCommand")).items[0];
    const output = bashEvents.search(new URLSearchParams("kind__eq=BashOutput")).items[0];
    assert.equal(command.command, "pwd");
    assert.equal(command.cwd, directory);
    assert.equal(output.command_id, command.id);
    assert.equal(output.stdout, `${directory}\n`);
    assert.equal(output.exit_code, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("switching a Node Max model preserves conversation history", () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-model-"));
  try {
    const restoredStates: unknown[] = [];
    const createdSelections: Array<MaxConversationRecord["llm"]> = [];
    const runtime = new MaxConversationRuntime(
      new MaxConversationStore(directory),
      (record) => {
        createdSelections.push(record.llm);
        return {
          setCwd: async () => {},
          importState: (state: unknown) => restoredStates.push(state),
          exportState: () => ({
            messages: [{ role: "user", content: "existing conversation" }],
            summary: "saved summary",
            todos: [],
          }),
        } as unknown as Agent;
      },
      "http://localhost:8000",
    );
    const conversation = runtime.create(directory, "Model switch");

    const updated = runtime.switchLlm(conversation.id, { provider: "openai", model: "gpt-test" });

    assert.deepEqual(updated?.llm, { provider: "openai", model: "gpt-test" });
    assert.deepEqual(createdSelections, [undefined, { provider: "openai", model: "gpt-test" }]);
    assert.deepEqual(restoredStates, [{
      messages: [{ role: "user", content: "existing conversation" }],
      summary: "saved summary",
      todos: [],
    }]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("pausing a Node Max run preserves its queued turn for resuming", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-runtime-"));
  try {
    let runCount = 0;
    const fakeAgent = {
      setCwd: async () => {},
      importState: () => {},
      exportState: () => ({ messages: [], summary: "", todos: [] }),
      run: async (_text: unknown, _events: unknown, signal?: AbortSignal) => {
        runCount += 1;
        if (runCount !== 1 || !signal || signal.aborted) return;
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      },
    } as unknown as Agent;
    const store = new MaxConversationStore(directory);
    const runtime = new MaxConversationRuntime(store, () => fakeAgent, "http://localhost:8000");
    const conversation = runtime.create(directory, "Pause test");
    runtime.queueMessage(conversation.id, "Keep this turn resumable");

    const pausedRun = runtime.runPending(conversation.id);
    assert.equal(runtime.pause(conversation.id), true);
    await pausedRun;

    const paused = runtime.get(conversation.id);
    assert.equal(paused?.status, "paused");
    assert.equal(paused?.pendingMessages?.length, 1);
    assert.equal(runtime.canRunPending(conversation.id), true);

    await runtime.runPending(conversation.id);
    const resumed = runtime.get(conversation.id);
    assert.equal(resumed?.status, "idle");
    assert.equal(resumed?.pendingMessages, undefined);
    assert.equal(runCount, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("condensing a Node Max conversation persists the compacted agent state", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-condense-"));
  try {
    const compacted = {
      messages: [{ role: "user", content: "recent turn" }],
      summary: "Earlier work summary",
      todos: [],
    };
    let compactCalls = 0;
    const fakeAgent = {
      setCwd: async () => {},
      importState: () => {},
      exportState: () => compacted,
      forceCompact: async () => {
        compactCalls += 1;
        return "Compacted 10 messages.";
      },
    } as unknown as Agent;
    const store = new MaxConversationStore(directory);
    const runtime = new MaxConversationRuntime(store, () => fakeAgent, "http://localhost:8000");
    const conversation = runtime.create(directory, "Condense test");
    const persisted = runtime.get(conversation.id)!;
    persisted.messages = Array.from({ length: 10 }, (_, index) => ({ role: "user", content: `message ${index}` }));
    store.save(persisted);

    const note = await runtime.condense(conversation.id);

    assert.equal(note, "Compacted 10 messages.");
    assert.equal(compactCalls, 1);
    assert.deepEqual(runtime.get(conversation.id)?.messages, compacted.messages);
    assert.equal(runtime.get(conversation.id)?.summary, compacted.summary);
    assert.equal(runtime.events(conversation.id).at(-1)?.event.kind.includes("CondensationSummaryEvent"), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("goal loops publish status, stop after the active run, and resume when interrupted", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-goal-"));
  try {
    let runCount = 0;
    let verdictCount = 0;
    let beginFirstRun!: () => void;
    let finishFirstRun!: () => void;
    const firstRunStarted = new Promise<void>((resolve) => { beginFirstRun = resolve; });
    const firstRunGate = new Promise<void>((resolve) => { finishFirstRun = resolve; });
    const fakeAgent = {
      setCwd: async () => {},
      importState: () => {},
      exportState: () => ({ messages: [], summary: "", todos: [] }),
      run: async () => {
        runCount += 1;
        if (runCount === 1) {
          beginFirstRun();
          await firstRunGate;
        }
      },
      evaluateGoal: async () => {
        verdictCount += 1;
        return verdictCount === 1
          ? { score: 0.4, complete: false, missing: "One check remains." }
          : { score: 0.99, complete: true, missing: "" };
      },
    } as unknown as Agent;
    const store = new MaxConversationStore(directory);
    const runtime = new MaxConversationRuntime(store, () => fakeAgent, "http://localhost:8000");
    const conversation = runtime.create(directory, "Goal test");

    const firstGoalRun = runtime.startGoal(conversation.id, "Complete the task", 3);
    await firstRunStarted;
    assert.equal(runtime.stopGoal(conversation.id), true);
    finishFirstRun();
    await firstGoalRun;

    assert.equal(runtime.get(conversation.id)?.goal?.status, "interrupted");
    assert.equal(runtime.get(conversation.id)?.goal?.iteration, 1);

    await runtime.resumeGoal(conversation.id);

    const goal = runtime.get(conversation.id)?.goal;
    assert.equal(goal?.status, "complete");
    assert.equal(goal?.iteration, 2);
    assert.equal(runCount, 2);
    const goalUpdates = runtime.events(conversation.id)
      .map(({ event }) => event)
      .filter((event) => event.key === "goal");
    assert.equal(goalUpdates.some((event) => (event.value as { status?: string }).status === "interrupted"), true);
    assert.equal((goalUpdates.at(-1)?.value as { status?: string }).status, "complete");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an interrupted process leaves an active goal resumable", () => {
  const directory = mkdtempSync(join(tmpdir(), "max-conversation-goal-recovery-"));
  try {
    const store = new MaxConversationStore(directory);
    const conversation = store.create(directory, "Recover goal");
    conversation.status = "running";
    conversation.goal = {
      objective: "Continue the task",
      max_iterations: 5,
      iteration: 2,
      active: true,
      status: "running",
      verdict: { score: 0.5, complete: false, missing: "One item remains." },
    };
    store.save(conversation);

    const runtime = new MaxConversationRuntime(store, () => ({} as Agent), "http://localhost:8000");

    const recovered = runtime.get(conversation.id)!;
    assert.equal(recovered.status, "idle");
    assert.equal(recovered.goal?.status, "interrupted");
    assert.equal(recovered.goal?.active, false);
    assert.equal(recovered.goal?.iteration, 2);
    const state = runtime.events(conversation.id).map(({ event }) => event).filter((event) => event.key === "goal").at(-1);
    assert.equal((state?.value as { status?: string }).status, "interrupted");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
