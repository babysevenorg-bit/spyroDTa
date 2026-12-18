import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Agent, AgentEvents, GoalVerdict } from "../agent/loop.js";
import type { ChatMessage, ContentPart } from "../types.js";
import type { UserQuestion, UserQuestionAnswer } from "../tools/index.js";
import { MaxBashEventStore } from "./bash-event-store.js";
import {
  MaxConversationStore,
  type MaxConversationEvent,
  type MaxGoalState,
  type MaxConversationRecord,
} from "./conversation-store.js";

const MESSAGE_EVENT_KIND = "openhands__sdk__event__llm_convertible__message__MessageEvent-Output__1";
const ACTION_EVENT_KIND = "openhands__sdk__event__llm_convertible__action__ActionEvent-Output__1";
const OBSERVATION_EVENT_KIND = "openhands__sdk__event__llm_convertible__observation__ObservationEvent-Output__1";
const STATE_EVENT_KIND = "openhands__sdk__event__conversation_state__ConversationStateUpdateEvent-Output__1";

export interface MaxConversationFrame {
  type: string;
  [key: string]: unknown;
}

export interface MaxConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  execution_status: string;
  agent: { kind: "Agent"; llm: { model: string } };
  workspace: { working_dir: string };
  conversation_url: string;
  session_api_key: null;
  sandbox_id: null;
  tags: Record<string, string>;
  sub_conversation_ids: string[];
}

export interface MaxConversationRunCallbacks {
  progress(frame: MaxConversationFrame): void;
  confirmation(request: { name: string; args: Record<string, unknown>; preview?: string }): Promise<boolean>;
  ask(request: { questions: UserQuestion[] }): Promise<UserQuestionAnswer[]>;
}

/**
 * Owns Node-backed Max conversations and translates Studio Agent output into
 * the Agent Canvas session event protocol. One Agent instance is retained per
 * conversation so history, summaries, todos, and tool discovery are isolated.
 */
export class MaxConversationRuntime {
  private readonly agents = new Map<string, Agent>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly activeRuns = new Map<string, Promise<void>>();
  private readonly goalRuns = new Map<string, Promise<void>>();
  private readonly goalStopRequested = new Set<string>();
  private readonly pauseRequested = new Set<string>();
  private readonly confirmations = new Map<string, (accepted: boolean) => void>();
  private readonly userQuestions = new Map<string, { questions: UserQuestion[]; resolve: (answers: UserQuestionAnswer[]) => void; timer: NodeJS.Timeout }>();
  private readonly subscribers = new Map<string, Set<(frame: MaxConversationFrame) => void>>();
  private readonly bashCommandIds = new Map<string, string>();
  private readonly bashOutputOrders = new Map<string, number>();

  constructor(
    private readonly store: MaxConversationStore,
    private readonly createAgent: (record: MaxConversationRecord) => Agent,
    private readonly agentServerUrl: string,
    private readonly modelName: () => string = () => "",
    private readonly providerName: () => string = () => "",
    private readonly bashEvents = new MaxBashEventStore(),
  ) {
    // A process cannot preserve a live tool call or confirmation promise. Make
    // stale records resumable and tell connected clients they are idle again.
    for (const record of this.store.listAll()) {
      let changed = false;
      let recoverExecution = false;
      let recoverGoal = false;
      if (record.status !== "idle" && record.status !== "paused") {
        record.status = "idle";
        recoverExecution = true;
        changed = true;
      }
      if (record.goal?.active) {
        record.goal = { ...record.goal, active: false, status: "interrupted", verdict: null };
        recoverGoal = true;
        changed = true;
      }
      if (changed) {
        this.store.save(record);
        if (recoverExecution) this.writeState(record.id, "IDLE");
        if (recoverGoal && record.goal) this.writeGoalState(record.id, record.goal);
      }
    }
  }

  create(cwd: string, title?: string, tags?: Record<string, string>): MaxConversationRecord {
    const record = this.store.create(cwd, title || "New conversation", tags);
    const provider = this.providerName();
    const model = this.modelName();
    if (provider && model) {
      record.llm = { provider, model };
      this.store.save(record);
    }
    this.agents.set(record.id, this.createAgent(record));
    this.writeState(record.id, "IDLE");
    return this.store.get(record.id)!;
  }

  get(id: string): MaxConversationRecord | undefined {
    return this.store.get(id);
  }

  list(options: { limit?: number; offset?: number; pageId?: string; query?: string; status?: string; tags?: string[]; sortOrder?: string } = {}): MaxConversationRecord[] {
    return this.store.list(options);
  }

  count(options: { status?: string; tags?: string[] } = {}): number {
    return this.store.count(options);
  }

  recordBashCommand(command: string, cwd: string, timeout: number): string {
    return this.bashEvents.recordCommand(command, cwd, timeout).id;
  }

  recordBashOutput(commandId: string, stdout: string, stderr: string, exitCode: number | null): void {
    this.bashEvents.recordOutput(commandId, stdout, stderr, exitCode);
  }

  updateMetadata(id: string, changes: { title?: string; tags?: Record<string, string> }): MaxConversationRecord | undefined {
    return this.store.update(id, changes);
  }

  setConfirmationPolicy(id: string, policy: Record<string, unknown>): MaxConversationRecord | undefined {
    const record = this.store.get(id);
    if (!record) return undefined;
    record.confirmationPolicy = policy;
    this.store.save(record);
    return record;
  }

  switchLlm(id: string, selection: { provider: string; model: string }): MaxConversationRecord | undefined {
    if (this.controllers.has(id)) throw new Error("Cannot switch the model while the conversation is running.");
    const record = this.store.get(id);
    if (!record) return undefined;
    const previous = this.agents.get(id)?.exportState();
    record.llm = selection;
    this.store.save(record);
    const replacement = this.createAgent(record);
    replacement.importState(previous || record);
    this.agents.set(id, replacement);
    return record;
  }

  async condense(id: string): Promise<string> {
    if (this.controllers.has(id)) throw new Error("Cannot condense a running conversation.");
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    let agent = this.agents.get(id);
    if (!agent) {
      agent = this.createAgent(record);
      agent.importState(record);
      this.agents.set(id, agent);
    }
    await agent.setCwd(record.cwd);
    const previousSummary = record.summary;
    const note = await agent.forceCompact();
    const state = agent.exportState();
    record.messages = state.messages;
    record.summary = state.summary;
    record.todos = state.todos;
    this.store.save(record);
    if (record.summary !== previousSummary) {
      this.writeEvent(id, {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        kind: "openhands__sdk__event__conversation__condensation__CondensationSummaryEvent-Output__1",
        source: "environment",
        summary: record.summary,
      });
    }
    return note;
  }

  async askAgent(id: string, question: string): Promise<string> {
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    let agent = this.agents.get(id);
    if (!agent) {
      agent = this.createAgent(record);
      agent.importState(record);
      this.agents.set(id, agent);
    }
    return agent.askAgent(question);
  }

  startGoal(id: string, objective: string, maxIterations = 10): Promise<void> {
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    if (!objective.trim()) throw new Error("Goal objective must not be empty.");
    if (!Number.isInteger(maxIterations) || maxIterations < 1) throw new Error("max_iterations must be at least 1.");
    if (this.goalRuns.has(id) || this.controllers.has(id)) throw new Error("Conversation or goal is already running.");
    const goal: MaxGoalState = {
      objective: objective.trim(),
      max_iterations: maxIterations,
      iteration: 0,
      active: true,
      status: "running",
      verdict: null,
    };
    record.goal = goal;
    this.store.save(record);
    this.writeGoalState(id, goal);
    return this.launchGoal(id);
  }

  stopGoal(id: string): boolean {
    const record = this.store.get(id);
    if (!record) return false;
    if (this.goalRuns.has(id)) {
      this.goalStopRequested.add(id);
      return true;
    }
    if (record.goal?.active) {
      record.goal = { ...record.goal, active: false, status: "interrupted", verdict: null };
      this.store.save(record);
      this.writeGoalState(id, record.goal);
    }
    return true;
  }

  resumeGoal(id: string): Promise<void> {
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    if (this.goalRuns.has(id) || this.controllers.has(id)) throw new Error("Conversation or goal is already running.");
    if (!record.goal || record.goal.status !== "interrupted") throw new Error("There is no interrupted goal to resume.");
    record.goal = { ...record.goal, active: true, status: "running", verdict: null };
    this.store.save(record);
    this.writeGoalState(id, record.goal);
    return this.launchGoal(id);
  }

  private launchGoal(id: string): Promise<void> {
    const task = this.executeGoalLoop(id);
    this.goalRuns.set(id, task);
    void task.finally(() => {
      if (this.goalRuns.get(id) === task) this.goalRuns.delete(id);
    }).catch(() => {});
    return task;
  }

  private async executeGoalLoop(id: string): Promise<void> {
    try {
      while (true) {
        const record = this.store.get(id);
        const goal = record?.goal;
        if (!record || !goal) throw new Error("Goal conversation not found.");
        if (this.goalStopRequested.has(id)) {
          this.finishGoal(id, "interrupted", goal.verdict);
          return;
        }
        if (goal.iteration >= goal.max_iterations) {
          this.finishGoal(id, "capped", goal.verdict);
          return;
        }

        const instruction = goal.iteration === 0
          ? `Work toward this objective and continue until it is complete:\n\n${goal.objective}`
          : `Continue working toward this objective:\n\n${goal.objective}\n\n` +
            `The previous audit found: ${goal.verdict?.missing || "completion is not yet proven"}. ` +
            "Make concrete progress on what remains, then report what you completed.";
        await this.run(id, instruction, { progress: () => {}, confirmation: async () => false, ask: async () => [] });

        const current = this.store.get(id);
        const agent = this.agents.get(id);
        if (!current?.goal || !agent) throw new Error("Goal agent state disappeared.");
        const verdict: GoalVerdict = await agent.evaluateGoal(current.goal.objective);
        const updated: MaxGoalState = {
          ...current.goal,
          iteration: current.goal.iteration + 1,
          verdict,
          active: true,
          status: "running",
        };
        current.goal = updated;
        this.store.save(current);
        this.writeGoalState(id, updated);
        if (verdict.complete) {
          this.finishGoal(id, "complete", verdict);
          return;
        }
      }
    } catch (error) {
      const record = this.store.get(id);
      if (record?.goal?.active) this.finishGoal(id, "interrupted", null);
      throw error;
    } finally {
      this.goalStopRequested.delete(id);
    }
  }

  private finishGoal(id: string, status: MaxGoalState["status"], verdict: GoalVerdict | null): void {
    const record = this.store.get(id);
    if (!record?.goal) return;
    record.goal = { ...record.goal, active: false, status, verdict };
    this.store.save(record);
    this.writeGoalState(id, record.goal);
  }

  fork(id: string, options: { id?: string; title?: string; tags?: Record<string, string>; resetMetrics?: boolean } = {}): MaxConversationRecord | undefined {
    const source = this.store.get(id);
    if (!source) return undefined;
    const fork = this.store.fork(id, options);
    if (!fork) return undefined;
    const agent = this.createAgent(fork);
    agent.importState({ messages: fork.messages, summary: fork.summary, todos: fork.todos });
    this.agents.set(fork.id, agent);
    this.writeState(fork.id, "IDLE");
    return this.store.get(fork.id);
  }

  canRunPending(id: string): boolean {
    const record = this.store.get(id);
    return !this.controllers.has(id) && Boolean(record?.pendingMessages?.length);
  }

  summary(record: MaxConversationRecord): MaxConversationSummary {
    return {
      id: record.id,
      title: record.title,
      created_at: new Date(record.createdAt).toISOString(),
      updated_at: new Date(record.updatedAt).toISOString(),
      execution_status: record.status === "running" ? "RUNNING" : record.status === "waiting_for_input" ? "WAITING_FOR_CONFIRMATION" : record.status === "paused" ? "PAUSED" : "IDLE",
      agent: { kind: "Agent", llm: { model: record.llm?.model || this.modelName() } },
      workspace: { working_dir: record.cwd },
      conversation_url: `${this.agentServerUrl}/api/conversations/${record.id}`,
      session_api_key: null,
      sandbox_id: null,
      tags: {},
      sub_conversation_ids: [],
    };
  }

  events(id: string, afterSeq = 0): Array<{ seq: number; event: MaxConversationEvent }> {
    return this.store.events(id, afterSeq);
  }

  queueMessage(id: string, content: string | ContentPart[]): boolean {
    if (this.answerUserQuestion(id, content)) return true;
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    record.pendingMessages ||= [];
    record.pendingMessages.push(content);
    const text = plainText(content);
    if (record.title === "New conversation") record.title = text.trim().slice(0, 100) || record.title;
    this.store.save(record);
    this.writeMessageEvent(id, "user", content);
    return false;
  }

  private answerUserQuestion(id: string, content: string | ContentPart[]): boolean {
    const pending = this.userQuestions.get(id);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.userQuestions.delete(id);
    const text = plainText(content).trim();
    this.writeMessageEvent(id, "user", content);
    const lines = pending.questions.length === 1 ? [text] : text.split(/\r?\n/);
    pending.resolve(pending.questions.map((question, index) => ({
      header: question.header,
      question: question.question,
      answers: [lines[index] || (pending.questions.length === 1 ? text : "")].filter(Boolean),
    })));
    return true;
  }

  private askUser(id: string, questions: UserQuestion[]): Promise<UserQuestionAnswer[]> {
    if (!questions.length) return Promise.resolve([]);
    const lines = questions.map((question, index) => {
      const choices = question.options?.map((option, optionIndex) =>
        `  ${optionIndex + 1}. ${option.label}${option.description ? ` — ${option.description}` : ""}`,
      ).join("\n");
      return `${index + 1}. ${question.header ? `${question.header}: ` : ""}${question.question}${choices ? `\n${choices}` : ""}`;
    });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.userQuestions.delete(id);
        resolve([]);
      }, 5 * 60_000);
      this.userQuestions.set(id, { questions, resolve, timer });
      this.writeMessageEvent(id, "assistant", `I need a little more information:\n\n${lines.join("\n\n")}\n\nReply with your answer${questions.length > 1 ? "s, one per line" : ""}.`);
    });
  }

  async runPending(id: string): Promise<void> {
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    const content = record.pendingMessages?.[0];
    if (content === undefined) throw new Error("No queued user message.");
    await this.run(id, content, { progress: () => {}, confirmation: async () => false, ask: async () => [] }, { queued: true });
  }

  subscribe(id: string, afterSeq: number, listener: (frame: MaxConversationFrame) => void): () => void {
    if (!this.store.get(id)) throw new Error("Conversation not found.");
    const listeners = this.subscribers.get(id) || new Set();
    listeners.add(listener);
    this.subscribers.set(id, listeners);
    const replay = this.store.events(id, afterSeq);
    listener({ type: "sync", from_seq: afterSeq + 1, through_seq: replay.at(-1)?.seq ?? afterSeq });
    for (const entry of replay) listener({ type: "durable", ...entry });
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.subscribers.delete(id);
    };
  }

  run(
    id: string,
    text: string | ContentPart[],
    callbacks: MaxConversationRunCallbacks,
    options: { queued?: boolean } = {},
  ): Promise<void> {
    if (this.controllers.has(id)) return Promise.reject(new Error("Conversation is already running."));
    this.pauseRequested.delete(id);
    const active = this.executeRun(id, text, callbacks, options);
    this.activeRuns.set(id, active);
    const clear = () => {
      if (this.activeRuns.get(id) === active) this.activeRuns.delete(id);
    };
    void active.then(clear, clear);
    return active;
  }

  private async executeRun(
    id: string,
    text: string | ContentPart[],
    callbacks: MaxConversationRunCallbacks,
    options: { queued?: boolean },
  ): Promise<void> {
    const record = this.store.get(id);
    if (!record) throw new Error("Conversation not found.");
    if (this.controllers.has(id)) throw new Error("Conversation is already running.");
    let agent = this.agents.get(id);
    if (!agent) {
      agent = this.createAgent(record);
      agent.importState(record);
      this.agents.set(id, agent);
    }
    const controller = new AbortController();
    this.controllers.set(id, controller);
    try {
      await agent.setCwd(record.cwd);
    } catch (error) {
      this.controllers.delete(id);
      throw error;
    }
    record.status = "running";
    this.store.save(record);
    this.writeState(id, "RUNNING");
    if (!options.queued) this.writeMessage(id, "user", text);

    const progress = (frame: MaxConversationFrame) => {
      callbacks.progress(frame);
      this.broadcastFrame(id, frame);
    };

    const itemId = randomUUID();
    progress({ type: "item_started", item_id: itemId });
    let assistantText = "";
    let errorEventWritten = false;
    let turnTokenCount = 0;
    let eventId = 0;
    const actionEventIds = new Map<string, string>();
    const publishDelta = (content: string, kind: "text" | "reasoning") => {
      eventId += 1;
      progress({ type: "delta", item_id: itemId, order: eventId, kind, content });
    };

    const events: AgentEvents = {
      onText: (delta) => {
        assistantText += delta;
        publishDelta(delta, "text");
      },
      onReasoning: (delta) => publishDelta(delta, "reasoning"),
      onToolStart: (call) => {
        const actionEventId = randomUUID();
        actionEventIds.set(call.id, actionEventId);
        const toolCall = {
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        };
        this.writeEvent(id, {
          id: actionEventId,
          timestamp: new Date().toISOString(),
          kind: ACTION_EVENT_KIND,
          source: "agent",
          thought: [],
          thinking_blocks: [],
          action: { kind: "MCPToolAction", data: call.arguments },
          tool_name: call.name,
          tool_call_id: call.id,
          tool_call: toolCall,
          llm_response_id: actionEventId,
          security_risk: "UNKNOWN",
        });
      },
      onToolEnd: (call, result) => {
        const actionEventId = actionEventIds.get(call.id);

        // Browser tab: emit BrowserNavigateAction/BrowserObservation so Max UI shows URL + screenshot.
        if (call.name === "browser") {
          const action = String((call as any).args?.action || "");
          const navUrl = action === "navigate" ? String((call as any).args?.url || "") : "";
          const screenshotPathMatch = result.match(/Screenshot:\s*(\/[^\s]+\.png)/i) || result.match(/(\/tmp\/preview-[^\s]+\.png)/i);
          let screenshotData: string | null = null;
          if (screenshotPathMatch?.[1]) {
            try {
              screenshotData = readFileSync(screenshotPathMatch[1]).toString("base64");
            } catch {}
          }
          if (navUrl) {
            this.writeEvent(id, {
              id: randomUUID(),
              timestamp: new Date().toISOString(),
              kind: ACTION_EVENT_KIND,
              source: "agent",
              tool_name: "browser",
              tool_call_id: `${call.id}-nav`,
              llm_response_id: actionEventId,
              action: { kind: "BrowserNavigateAction", url: navUrl, new_tab: false },
              security_risk: "UNKNOWN",
            });
          }
          // Emit a single BrowserObservation for this tool call (no duplicate MCPToolObservation).
          this.writeEvent(id, {
            id: randomUUID(),
            timestamp: new Date().toISOString(),
            kind: OBSERVATION_EVENT_KIND,
            source: "environment",
            tool_name: "browser",
            tool_call_id: call.id,
            action_id: actionEventId || call.id,
            observation: {
              kind: "BrowserObservation",
              output: result.slice(0, 4000),
              error: /^\s*(?:error|failed)\b/i.test(result) ? result.slice(0, 1000) : null,
              screenshot_data: screenshotData,
            },
          });
          return;
        }

        this.writeEvent(id, {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          kind: OBSERVATION_EVENT_KIND,
          source: "environment",
          tool_name: call.name,
          tool_call_id: call.id,
          action_id: actionEventId || call.id,
          observation: {
            kind: "MCPToolObservation",
            content: [{ type: "text", text: result }],
            is_error: /^\s*(?:error|failed)\b/i.test(result),
            tool_name: call.name,
          },
        });
      },
      onUsage: (usage) => {
        const prompt = finiteNumber(usage.prompt_tokens ?? usage.input_tokens);
        const completion = finiteNumber(usage.completion_tokens ?? usage.output_tokens);
        const cached = finiteNumber(usage.cache_read_tokens ?? usage.prompt_tokens_details?.cached_tokens);
        const cachedWrite = finiteNumber(usage.cache_write_tokens);
        const reasoning = finiteNumber(usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens);
        turnTokenCount += prompt + completion;
        const prior = this.store.get(id)?.stats?.usage_to_metrics.default;
        const tokenUsage = {
          model: String(usage.model || this.modelName()),
          prompt_tokens: prompt,
          completion_tokens: completion,
          cache_read_tokens: cached,
          cache_write_tokens: cachedWrite,
          reasoning_tokens: reasoning,
          context_window: 0,
          per_turn_token: turnTokenCount,
          response_id: String(usage.response_id || usage.id || ""),
        };
        const currentUsage = {
          model: tokenUsage.model,
          prompt_tokens: finiteNumber(prior?.accumulated_token_usage?.prompt_tokens) + prompt,
          completion_tokens: finiteNumber(prior?.accumulated_token_usage?.completion_tokens) + completion,
          cache_read_tokens: finiteNumber(prior?.accumulated_token_usage?.cache_read_tokens) + cached,
          cache_write_tokens: finiteNumber(prior?.accumulated_token_usage?.cache_write_tokens) + cachedWrite,
          reasoning_tokens: finiteNumber(prior?.accumulated_token_usage?.reasoning_tokens) + reasoning,
          context_window: Math.max(finiteNumber(prior?.accumulated_token_usage?.context_window), tokenUsage.context_window),
          per_turn_token: turnTokenCount,
          response_id: tokenUsage.response_id,
        };
        const latest = this.store.get(id);
        if (!latest) return;
        latest.stats = {
          usage_to_metrics: {
            default: {
              model_name: currentUsage.model,
              accumulated_cost: finiteNumber(prior?.accumulated_cost),
              max_budget_per_task: null,
              accumulated_token_usage: currentUsage,
              costs: prior?.costs || [],
              response_latencies: prior?.response_latencies || [],
              token_usages: [...(prior?.token_usages || []), tokenUsage],
            },
          },
        };
        this.store.save(latest);
        this.writeEvent(id, {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          kind: STATE_EVENT_KIND,
          source: "environment",
          key: "stats",
          value: latest.stats,
        });
      },
      onError: (message) => {
        errorEventWritten = true;
        this.writeEvent(id, {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          kind: "openhands__sdk__event__llm_convertible__observation__AgentErrorEvent-Output__1",
          source: "environment",
          error: { message, exception: null, traceback: null },
        });
      },
      emit: (event) => {
        if (event.type === "max_bash_command" && typeof event.shell_id === "string" && typeof event.command === "string") {
          const timeout = Number(event.timeout);
          const command = this.bashEvents.recordCommand(
            event.command,
            typeof event.cwd === "string" ? event.cwd : record.cwd,
            Number.isFinite(timeout) && timeout > 0 ? timeout : 600,
          );
          this.bashCommandIds.set(event.shell_id, command.id);
          this.bashOutputOrders.set(event.shell_id, 0);
        } else if (event.type === "max_bash_output" && typeof event.shell_id === "string") {
          const commandId = this.bashCommandIds.get(event.shell_id);
          if (!commandId) return;
          const order = this.bashOutputOrders.get(event.shell_id) || 0;
          const exitCode = event.exit_code === null || event.exit_code === undefined ? null : Number(event.exit_code);
          this.bashEvents.recordOutput(
            commandId,
            typeof event.stdout === "string" ? event.stdout : "",
            typeof event.stderr === "string" ? event.stderr : "",
            Number.isFinite(exitCode) ? exitCode : event.done === true ? 1 : null,
            order,
          );
          this.bashOutputOrders.set(event.shell_id, order + 1);
          if (event.done === true) {
            this.bashCommandIds.delete(event.shell_id);
            this.bashOutputOrders.delete(event.shell_id);
          }
        }
      },
      approve: async (request) => {
        const policy = record.confirmationPolicy || { kind: "NeverConfirm" };
        const neverConfirm = policy.kind === "NeverConfirm" || policy.type === "never";
        if (neverConfirm) return { approved: true };
        record.status = "waiting_for_input";
        this.store.save(record);
        this.writeState(id, "WAITING_FOR_CONFIRMATION");
        const accepted = await this.requestConfirmation(id, request, callbacks);
        record.status = "running";
        this.store.save(record);
        this.writeState(id, "RUNNING");
        return { approved: accepted };
      },
      ask: async (request) => this.askUser(id, request.questions),
    };

    try {
      // Max is the builder workspace: run in build mode so bash/file/run tools are available.
      await agent.run(text, events, controller.signal, undefined, "build");
      if (assistantText) this.writeMessage(id, "assistant", assistantText, itemId);
      if (!assistantText) progress({ type: "item_aborted", item_id: itemId, reason: "empty" });
    } catch (error) {
      if (assistantText) this.writeMessage(id, "assistant", assistantText, itemId);
      else progress({ type: "item_aborted", item_id: itemId, reason: "error" });
      if (!errorEventWritten) {
        this.writeEvent(id, {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          kind: "openhands__sdk__event__llm_convertible__observation__AgentErrorEvent-Output__1",
          source: "environment",
          error: { message: error instanceof Error ? error.message : String(error), exception: null, traceback: null },
        });
      }
      throw error;
    } finally {
      const state = agent.exportState();
      const latest = this.store.get(id);
      let finalStatus: "idle" | "paused" = "idle";
      if (latest) {
        latest.messages = state.messages;
        latest.summary = state.summary;
        latest.todos = state.todos;
        const paused = this.pauseRequested.delete(id);
        const pendingMessages = latest.pendingMessages;
        if (!paused && options.queued && pendingMessages?.length && JSON.stringify(pendingMessages[0]) === JSON.stringify(text)) {
          pendingMessages.shift();
          if (pendingMessages.length === 0) delete latest.pendingMessages;
        }
        finalStatus = paused ? "paused" : "idle";
        latest.status = finalStatus;
        if (latest.title === "New conversation") latest.title = plainText(text).trim().slice(0, 100) || latest.title;
        this.store.save(latest);
      }
      this.controllers.delete(id);
      this.writeState(id, finalStatus === "paused" ? "PAUSED" : "IDLE");
    }
  }

  pause(id: string): boolean {
    if (!this.controllers.has(id)) return false;
    this.pauseRequested.add(id);
    return this.interrupt(id);
  }

  interrupt(id: string): boolean {
    const controller = this.controllers.get(id);
    if (!controller) return false;
    controller.abort();
    this.confirmations.get(id)?.(false);
    const pendingQuestion = this.userQuestions.get(id);
    if (pendingQuestion) {
      clearTimeout(pendingQuestion.timer);
      this.userQuestions.delete(id);
      pendingQuestion.resolve([]);
    }
    return true;
  }

  respondToConfirmation(id: string, accept: boolean): boolean {
    const resolve = this.confirmations.get(id);
    if (!resolve) return false;
    this.confirmations.delete(id);
    resolve(accept);
    return true;
  }

  async delete(id: string): Promise<boolean> {
    const active = this.activeRuns.get(id);
    if (active) {
      this.interrupt(id);
      await active.catch(() => {});
    }
    this.agents.delete(id);
    this.subscribers.delete(id);
    return this.store.delete(id);
  }

  private requestConfirmation(
    id: string,
    request: { name: string; args: Record<string, unknown>; preview?: string },
    callbacks: MaxConversationRunCallbacks,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.confirmations.delete(id);
        resolve(false);
      }, 120_000);
      this.confirmations.set(id, (accepted) => {
        clearTimeout(timer);
        resolve(accepted);
      });
      // Canvas renders the pending action from its durable ActionEvent and
      // responds through /events/respond_to_confirmation.
    });
  }

  private writeState(id: string, status: string): void {
    this.writeEvent(id, {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      kind: STATE_EVENT_KIND,
      source: "environment",
      key: "execution_status",
      value: status,
    });
  }

  private writeGoalState(id: string, goal: MaxGoalState): void {
    this.writeEvent(id, {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      kind: STATE_EVENT_KIND,
      source: "environment",
      key: "goal",
      value: goal,
    });
  }

  private writeMessage(id: string, role: "user" | "assistant", content: string | ContentPart[], eventId = randomUUID()): void {
    const message: ChatMessage = { role, content };
    const record = this.store.get(id);
    if (record) {
      record.messages.push(message);
      if (role === "user" && record.title === "New conversation") record.title = plainText(content).trim().slice(0, 100) || record.title;
      this.store.save(record);
    }
    this.writeMessageEvent(id, role, content, eventId);
  }

  private writeMessageEvent(id: string, role: "user" | "assistant", content: string | ContentPart[], eventId = randomUUID()): void {
    const messageContent = typeof content === "string"
      ? [{ type: "text", text: content }]
      : content.map((part) => part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image", image_urls: [`data:${part.media_type};base64,${part.data}`] });
    this.writeEvent(id, {
      id: eventId,
      timestamp: new Date().toISOString(),
      kind: MESSAGE_EVENT_KIND,
      source: role === "user" ? "user" : "agent",
      llm_message: { role, content: messageContent },
      activated_skills: [],
      extended_content: [],
    });
  }

  private writeEvent(id: string, event: MaxConversationEvent): void {
    const seq = this.store.appendEvent(id, event);
    const frame: MaxConversationFrame = { type: "durable", seq, event };
    this.broadcastFrame(id, frame);
  }

  private broadcastFrame(id: string, frame: MaxConversationFrame): void {
    for (const listener of this.subscribers.get(id) || []) {
      try { listener(frame); } catch (error) { console.warn("[max-node] session subscriber failed", error); }
    }
  }
}

function plainText(content: string | ContentPart[]): string {
  return typeof content === "string" ? content : content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

function finiteNumber(value: unknown): number {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : 0;
}
