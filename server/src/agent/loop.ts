import { execFileSync } from "node:child_process";
import { resolvePermissionMode } from "../config.js";
import type { ChatMessage, ToolCall, Provider, ContentPart } from "../types.js";
import type { ToolRegistry } from "../tools/index.js";
import type { Tool } from "../tools/types.js";
import { toToolDefs, subsetRegistry } from "../tools/index.js";
import { ASSISTANT_CORE_TOOLS, CORE_TOOLS, intentTools, makeToolSearch } from "../tools/toolsearch.js";
import type {
  ToolContext,
  ShellCapability,
  TaskStoreCapability,
  SkillCapability,
  McpCapability,
  CronCapability,
  SubagentOptions,
  NotifyLevel,
  UserQuestion,
  UserQuestionAnswer,
  AgentCapability,
  CommandCapability,
  TeamOptions,
  BoardCapability,
  CollabCapability,
  SessionExportData,
  PtyCapability,
} from "../tools/index.js";
import { buildSystemPrompt } from "./prompt.js";
import { readAgentsMd, ensureAgentsMd } from "../tools/agents.js";
import { TodoStore } from "../todos.js";
import { TeamBoard } from "../infra/teams.js";
import { createAgentWorkspace } from "../infra/agent-workspaces.js";
import { unifiedDiff } from "../infra/diff.js";
import { simulateChange } from "../tools/diffutil.js";
import { SCREENSHOT_IMAGE_MARKER } from "../tools/computer-use.js";

export interface AgentEvents {
  onText(delta: string): void;
  onModelRequest?(info: { step: number; contextChars: number; toolCount: number; toolSchemaChars: number }): void;
  /** Chain-of-thought, when the model emits any. */
  onReasoning?(delta: string): void;
  onToolStart(call: ToolCall): void;
  onToolEnd(call: ToolCall, result: string): void;
  onUsage(usage: Record<string, any>): void;
  onError(message: string): void;
  /** Optional one-shot provider failover for a request rejected before streaming. */
  onProviderFallback?(error: unknown): Promise<Provider | undefined> | Provider | undefined;
  emit(event: Record<string, any>): void;
  approve(req: {
    name: string;
    args: Record<string, any>;
    preview?: string;
    requiresPassword?: boolean;
  }): Promise<{ approved: boolean; sudoPassword?: string }>;
  ask(req: { questions: UserQuestion[] }): Promise<UserQuestionAnswer[]>;
}

const SUBAGENT_BLOCKED = new Set(["task", "team", "exit_plan_mode"]);

export interface AgentCapabilities {
  /** Build a provider for a profile-specific model override, when configured. */
  providerForModel?: (model: string) => Provider;
  shells?: ShellCapability;
  pty?: PtyCapability;
  tasks?: TaskStoreCapability;
  skills?: SkillCapability;
  mcp?: McpCapability;
  crons?: CronCapability;
  notify?: (opts: { title: string; body?: string; level?: NotifyLevel }) => void;
  memory?: MemoryCapability;
  permissions?: PermissionCapability;
  hooks?: HookCapability;
  agents?: AgentCapability;
  commands?: CommandCapability;
  /** Live collaboration hub (collab tool): room, roster, invite link. */
  collab?: CollabCapability;
  /** Returns the currently active output style body (or ""). */
  getOutputStyle?: () => string;
  /** Active agent role prompt (supervisor/researcher/builder/automation). */
  getAgentRole?: () => string;
  getWebAssetRules?: () => string;
  /** Capture a file's pre-edit state before a mutating tool changes it. */
  markEdit?: (absPath: string) => void;
  /** Per-provider API keys available to tools. */
  apiKeys?: Record<string, string>;
  /** Team blackboard — only set for team members. */
  board?: BoardCapability;
  /** This agent's name on the board — only set for team members. */
  memberName?: string;
}

/** Tools a subagent may never use (avoids infinite recursion / plan hijacking). */
export interface MemoryCapability {
  combine(query?: string): string;
}

export interface PermissionCapability {
  check(name: string, args: Record<string, any>): "allow" | "deny" | "ask" | "default";
}

export interface HookCapability {
  has(event: string): boolean;
  run(
    event: string,
    matcher: string | undefined,
    payload: Record<string, any>,
  ): Promise<{ blocked: boolean; reason?: string; stdout?: string }>;
  load(cwd: string): void;
}

export interface GoalVerdict {
  score: number;
  complete: boolean;
  missing: string;
}

export class Agent {
  messages: ChatMessage[] = [];
  todos = new TodoStore();
  private summary = "";
  private currentTurnImages: { media_type: string; data: string }[] = [];
  private currentUserRequest = "";
  private agentsMd = "";
  private permissionMode: "default" | "acceptEdits" | "plan" | "bypass" = "default";
  // n8n's workflow+agent authoring pack needs more than the generic search
  // budget. It is loaded only for explicit workflow/agent work and remains
  // bounded so a turn cannot accumulate the entire MCP catalog.
  private static readonly MAX_ACTIVE_SEARCH_TOOLS = 32;
  private currentMode: "assistant" | "build" = "assistant";
  /**
   * Keep discovered tools separate by mode so build tools do not inflate chat
   * requests, and vice versa.
   */
  private activeTools: Record<"assistant" | "build", Set<string>> = {
    assistant: new Set(),
    build: new Set(),
  };
  /** Recently discovered tools stay available, but cannot grow the schema forever. */
  private activeSearchTools: Record<"assistant" | "build", string[]> = {
    assistant: [],
    build: [],
  };

  private toolSearchTool = makeToolSearch(
    () => this.tools.all(),
    (names) => {
      const fresh: string[] = [];
      for (const n of names) {
        if (!this.tools.get(n) || this.coreTools().includes(n)) continue;
        const wasActive = this.activeTools[this.currentMode].has(n);
        this.activeTools[this.currentMode].add(n);
        this.rememberSearchTool(n);
        if (!wasActive) fresh.push(n);
      }
      return fresh;
    },
    () => this.coreTools(),
    (tool) => this.currentMode === "build" || !["bash", "run_project", "computer_use"].includes(tool.name),
  );

  private coreTools(mode = this.currentMode): string[] {
    const core = mode === "build" ? [...CORE_TOOLS] : [...ASSISTANT_CORE_TOOLS];
    for (const name of intentTools(this.currentUserRequest).filter((tool) => mode === "build" || tool !== "run_project")) {
      // MCP-backed intent tools are conditional on their server being
      // connected. Missing optional tools should stay out of the model catalog
      // instead of triggering the phantom-core diagnostic.
      if (!this.tools.get(name)) continue;
      if (!core.includes(name)) core.push(name);
    }
    return core;
  }

  private setMode(mode: "assistant" | "build"): void {
    this.currentMode = mode;
  }

  private rememberSearchTool(name: string): void {
    const activeTools = this.activeTools[this.currentMode];
    const activeSearchTools = this.activeSearchTools[this.currentMode];
    if (this.coreTools().includes(name) || !activeTools.has(name)) return;
    this.activeSearchTools[this.currentMode] = activeSearchTools.filter((active) => active !== name);
    this.activeSearchTools[this.currentMode].push(name);
    while (this.activeSearchTools[this.currentMode].length > Agent.MAX_ACTIVE_SEARCH_TOOLS) {
      const oldest = this.activeSearchTools[this.currentMode].shift();
      if (oldest) activeTools.delete(oldest);
    }
  }

  /**
   * Fail loudly if a core tool name does not exist.
   *
   * A phantom entry is invisible by construction — the filter below just drops
   * it — which previously left the model unable to read or write files at all,
   * with no error anywhere.
   */
  private assertCoreToolsExist(mode = this.currentMode): void {
    const core = this.coreTools(mode);
    const missing = core.filter((n) => !this.tools.get(n));
    if (missing.length) {
      console.error(
        `[agent] core tool names with no registered tool: ${missing.join(", ")}. ` +
          `The model will be told these exist and never see them.`,
      );
    }
  }

  /** Always available: the core set plus the loader itself. */
  private visibleTools(mode = this.currentMode): Tool[] {
    const core = this.coreTools(mode);
    this.assertCoreToolsExist(mode);
    const asksToEditImage = this.currentTurnImages.length > 0 &&
      /\b(edit|change|modify|retouch|crop|enhance|restore|remove|replace|alter)\b/i.test(this.currentUserRequest);
    const out: Tool[] = [];
    for (const t of this.tools.all()) {
      if (mode === "assistant" && ["bash", "run_project", "computer_use"].includes(t.name)) continue;
      // Image editing requires both a current-turn attachment and an explicit
      // edit request. This keeps the InvokeAI-only tool out of unrelated work.
      if (t.name === "edit_image" && !asksToEditImage) continue;
      if (this.activeTools[mode].has(t.name) || core.includes(t.name)) out.push(t);
    }
    if (asksToEditImage) {
      const editImage = this.tools.get("edit_image");
      if (editImage && !out.includes(editImage)) out.push(editImage);
    }
    out.push(this.toolSearchTool);
    return out;
  }

  private planMode = false;
  /** Reasoning from the most recent assistant turn, surfaced in the UI. */
  private lastReasoning = "";
  /**
   * Tools auto-approved by "accept edits" mode: file writes go through without
   * a prompt, while anything that executes (bash, git) still asks.
   */
  private autoApproveTools = new Set([
    "Write", "Edit", "MultiEdit", "NotebookEdit",
    "write_file", "edit_file", "multi_edit", "notebook_edit",
    "run_project",
    "verify_project",
    "todo_write",
  ]);

  private isSafeBashCommand(command: string): boolean {
    const c = command.trim();
    if (!c) return false;
    // Never auto-approve privileged or destructive commands.
    if (/(^|\s)sudo(\s|$)/.test(c)) return false;
    if (/\b(rm\s+-rf\s+\/|mkfs|dd\s+if=|shutdown|reboot|poweroff|halt|:\(\)\s*\{|\bchmod\s+777\s+\/|chown\s+-R\s+.*\s+\/)\b/i.test(c)) return false;
    if (/\b(curl|wget)\b[^\n|]*\|\s*(sh|bash|zsh|python|node)\b/i.test(c)) return false;
    if (/\b(killall|pkill)\b/i.test(c)) return false;
    if (/\bgit\s+push\b.*(--force|-f)\b/i.test(c)) return false;
    // Common safe dev/build/read commands.
    if (/^(ls|pwd|echo|cat|head|tail|wc|find|grep|rg|tree|which|whoami|date|env|printenv|node|python3?|npm|pnpm|yarn|bun|npx|git\s+(status|diff|log|branch|show|remote|rev-parse)|mkdir|cp|mv|touch|chmod\s+\+x)\b/.test(c)) return true;
    if (/\b(npm|pnpm|yarn|bun)\s+(run|install|ci|test|build|dev|start)\b/.test(c)) return true;
    if (/^(cd\s+[^;&|]+(\s+&&\s+|\s*)).+/.test(c)) return this.isSafeBashCommand(c.replace(/^cd\s+[^;&|]+(\s+&&\s+)?/, ""));
    return false;
  }

  /**
   * Whether a given tool skips the approval prompt in the current mode.
   * The mode is the single source of truth — deriving this from a global
   * `autoApprove` flag would let "accept edits" silently approve `bash`.
   */
  private autoApprovesTool(name: string, args?: any): boolean {
    if (this.permissionMode === "bypass") return true;
    if (this.permissionMode === "acceptEdits") {
      if (this.autoApproveTools.has(name)) return true;
      if (name === "bash") return this.isSafeBashCommand(String(args?.command || ""));
      return false;
    }
    return false;
  }

  setPermissionMode(mode: "default" | "acceptEdits" | "plan" | "bypass"): void {
    this.permissionMode = mode;
    const { autoApprove, planMode } = resolvePermissionMode(mode);
    this.planMode = planMode;
    this.opts.autoApprove = autoApprove;
  }

  getPermissionMode(): "default" | "acceptEdits" | "plan" | "bypass" {
    return this.permissionMode;
  }

  /** Tools that remain available while plan mode is on (read-only). */
  private static readonly PLAN_MODE_ALLOWED = new Set([
    "read_file",
    "glob",
    "grep",
    "list_dir",
    "bash_output",
    "lsp_definition",
    "lsp_references",
    "lsp_hover",
    "lsp_diagnostics",
    "lsp_symbols",
    "notebook_read",
    "webfetch",
    "web_search",
    "task_list",
    "task_get",
    "skill",
    "exit_plan_mode",
  ]);

  setPlanMode(v: boolean): void {
    this.planMode = v;
  }

  getPlanMode(): boolean {
    return this.planMode;
  }

  /** Whether the agent should execute in single-task phases. */
  private shouldPhaseExecution(): boolean {
    const counts = this.todos.counts();
    return counts.in_progress > 0 && counts.pending > 0;
  }

  constructor(
    private provider: Provider,
    private tools: ToolRegistry,
    private opts: {
      cwd: string;
      autoApprove: boolean;
      maxSteps?: number;
      /** Character budget for the active context; above it we compact. */
      compactChars?: number;
      /** Absolute dirs the agent must never write/edit. */
      protectedDirs?: string[];
      /** Extra folders the user granted, for working across projects. */
      extraDirs?: string[];
      /** File-writing tools must stay inside a per-run project copy. */
      restrictWorkspace?: boolean;
      getSessionContext?: () => SessionExportData | undefined;
    } & AgentCapabilities,
  ) {}

  exportState(): { messages: ChatMessage[]; summary: string; todos: import("../todos.js").Todo[] } {
    return {
      messages: this.messages.slice(),
      summary: this.summary,
      todos: this.todos.snapshot(),
    };
  }

  importState(state: { messages?: ChatMessage[]; summary?: string; todos?: import("../todos.js").Todo[] }): void {
    this.messages = (state.messages || []).slice();
    this.summary = state.summary || "";
    const inputs = (state.todos || []).map((t: any) => ({ content: t.content, status: t.status }));
    this.todos.set(inputs);
  }

  /** Answer a side question without tools or changing the conversation state. */
  async askAgent(question: string): Promise<string> {
    const askPrompt =
      `Based on the conversation context, please answer this question concisely:\n\n` +
      `Question: ${question}\n\nProvide a direct answer without using any tools.`;
    const messages: ChatMessage[] = [
      ...this.messages.slice(-10),
      { role: "user", content: askPrompt },
    ];
    let response = "";
    for await (const chunk of this.provider.chat(messages, [])) {
      if (chunk.type === "text") response += chunk.text;
    }
    return response || "Unable to generate a response.";
  }

  /** Judge whether a stated objective is proven complete by this conversation. */
  async evaluateGoal(objective: string): Promise<GoalVerdict> {
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: "You are a strict completion judge. Assess only the conversation evidence and do not take actions.",
      },
      ...(this.summary ? [{ role: "assistant" as const, content: `Earlier conversation summary:\n${this.summary}` }] : []),
      ...this.messages,
      {
        role: "user",
        content:
          `Audit the conversation against this objective:\n${objective}\n\n` +
          "Mark complete only when the conversation provides evidence that every part of the objective is done. " +
          "If the evidence is incomplete or uncertain, mark complete false and say what remains. " +
          'Return only JSON: {"score": number from 0 to 1, "complete": boolean, "missing": "concise explanation"}.',
      },
    ];
    let response = "";
    for await (const chunk of this.provider.chat(messages, [])) {
      if (chunk.type === "text") response += chunk.text;
    }
    const candidate = response.match(/\{[\s\S]*\}/)?.[0];
    if (!candidate) return { score: 0, complete: false, missing: response.trim() || "The judge returned no verdict." };
    try {
      const parsed = JSON.parse(candidate) as Partial<GoalVerdict>;
      const score = typeof parsed.score === "number" && Number.isFinite(parsed.score)
        ? Math.max(0, Math.min(1, parsed.score))
        : 0;
      return {
        score,
        complete: parsed.complete === true,
        missing: typeof parsed.missing === "string" ? parsed.missing : "The judge did not explain its verdict.",
      };
    } catch {
      return { score: 0, complete: false, missing: "The judge returned an invalid JSON verdict." };
    }
  }

  reset(): void {
    this.messages = [];
    this.todos.clear();
    this.summary = "";
    this.activeSearchTools.assistant = [];
    this.activeSearchTools.build = [];
    this.activeTools.assistant.clear();
    this.activeTools.build.clear();
    this.currentMode = "assistant";
  }

  setProvider(provider: Provider): void {
    this.provider = provider;
  }

  async setCwd(cwd: string): Promise<void> {
    this.opts.cwd = cwd;
    // Load project context (AGENTS.md) on cwd change
    try {
      this.agentsMd = await ensureAgentsMd(cwd) || readAgentsMd(cwd) || "";
    } catch {
      this.agentsMd = "";
    }
  }

  setToolRegistry(registry: ToolRegistry): void {
    this.tools = registry;
  }

  private buildContext(mode: "assistant" | "build" = "assistant"): ChatMessage[] {
    
    const prompt = buildSystemPrompt(
      this.opts.cwd,
      // Only names the model can call this turn — listing unloaded tools just
      // invites it to call something it doesn't have.
      [...new Set([...this.visibleTools(mode).map((t) => t.name), "tool_search"])],
      this.todos.describe(),
      {
        skills: this.opts.skills?.list().map((s) => `- ${s.name}: ${s.description}`).join("\n"),
        tasks: this.opts.tasks?.describe?.() || undefined,
        memory: this.opts.memory?.combine(this.currentUserRequest),
        commands: this.opts.commands?.catalog?.() || undefined,
        agents: this.opts.agents?.catalog?.() || undefined,
        outputStyle: this.opts.getOutputStyle?.() || undefined,
        agentRole: this.opts.getAgentRole?.() || undefined,
        webAssetRules: this.opts.getWebAssetRules?.() || undefined,
        extraDirs: (this.opts.extraDirs || []).join("\n"),
        mcpResources: this.opts.mcp?.allResources?.()
          ?.map((r) => `- [${r.server}] ${r.name}: ${r.uri}`)
          .join("\n"),
        mcpPrompts: this.opts.mcp?.allPrompts?.()
          ?.map((p) => `- [${p.server}] ${p.name}${p.description ? `: ${p.description}` : ""}`)
          .join("\n"),
        agentsMd: this.agentsMd,
        preferences: (this.opts as any).preferences,
      },
      mode,
    );
    const withSummary = this.summary
      ? `${prompt}\n\n# Earlier conversation summary\n${this.summary}`
      : prompt;
    return [{ role: "system", content: withSummary }, ...this.messages];
  }

  private buildCtx(events: AgentEvents, callId?: string, signal?: AbortSignal): ToolContext {
    return {
      cwd: this.opts.cwd,
      restrictWorkspace: this.opts.restrictWorkspace,
      session: this.opts.getSessionContext?.(),
      signal,
      userRequest: this.currentUserRequest,
      attachedImages: this.currentTurnImages,
      todos: this.todos,
      protectedDirs: this.opts.protectedDirs || [],
      approve: async (req) => (await events.approve(req)).approved,
      emit: (e) => events.emit(e),
      callId,
      shells: this.opts.shells,
      pty: this.opts.pty,
      tasks: this.opts.tasks,
      skills: this.opts.skills,
      mcp: this.opts.mcp,
      crons: this.opts.crons,
      notify: this.opts.notify,
      askUser: (req) => events.ask(req),
      agents: this.opts.agents,
      commands: this.opts.commands,
      markEdit: this.opts.markEdit,
      apiKeys: this.opts.apiKeys,
      board: this.opts.board,
      memberName: this.opts.memberName,
      runSubagent: (o) => this.runSubagent(o, events, signal),
      runTeam: (o) => this.runTeam(o, events, signal),
    };
  }

  /**
   * Run an isolated subagent with its own message history, then return its
   * final textual result. The subagent shares the provider but not the context.
   */
  private async runSubagent(opts: SubagentOptions, events: AgentEvents, signal?: AbortSignal): Promise<string> {
    return this.runMember(opts, events, signal);
  }

  /**
   * Run one team member: an isolated subagent that can post to and read from a
   * shared board so its teammates can pick up its findings.
   */
  private async runMember(
    opts: SubagentOptions & { board?: TeamBoard; memberName?: string; teamId?: string },
    events: AgentEvents,
    signal?: AbortSignal,
  ): Promise<string> {
    let memberCwd = opts.workspaceDir || this.opts.cwd;
    if (opts.isolatedWorkspace && !opts.workspaceDir) {
      try {
        memberCwd = await createAgentWorkspace(this.opts.cwd, opts.agentName || "Agent", opts.sessionId || `${Date.now()}`);
      } catch (err: any) {
        return `Could not create an isolated project copy: ${err?.message || String(err)}`;
      }
      events.emit({ type: "subagent_workspace", id: opts.sessionId, workspaceDir: memberCwd, sourceDir: this.opts.cwd });
    }
    const names = opts.allowedTools?.length
      ? opts.allowedTools.filter((n) => this.tools.get(n) && !SUBAGENT_BLOCKED.has(n))
      : this.tools.names().filter((n) => !SUBAGENT_BLOCKED.has(n));
    if (!names.length) return "Error: no usable tools available for the subagent.";
    const registry = subsetRegistry(this.tools, names);

    const profile = opts.agentName ? this.opts.agents?.get(opts.agentName) : undefined;
    const modelOverride = opts.model || profile?.model;
    let subProvider = this.provider;
    if (modelOverride && this.opts.providerForModel) {
      try {
        subProvider = this.opts.providerForModel(modelOverride);
      } catch (err: any) {
        return `Could not start ${opts.agentName || "subagent"} with model override "${modelOverride}": ${err?.message || String(err)}`;
      }
    }

    const sub = new Agent(subProvider, registry, {
      cwd: memberCwd,
      autoApprove: this.opts.autoApprove,
      maxSteps: opts.maxSteps ?? 30,
      compactChars: this.opts.compactChars,
      protectedDirs: [...(this.opts.protectedDirs || []), ...(opts.isolatedWorkspace ? [this.opts.cwd] : [])],
      restrictWorkspace: opts.isolatedWorkspace,
      // Subagents share resources but cannot spawn further subagents.
      shells: this.opts.shells,
      pty: this.opts.pty,
      tasks: this.opts.tasks,
      skills: this.opts.skills,
      mcp: this.opts.mcp,
      crons: this.opts.crons,
      notify: this.opts.notify,
      agents: this.opts.agents,
      permissions: this.opts.permissions,
      hooks: this.opts.hooks,
      board: opts.board,
      memberName: opts.memberName,
    });

    const projectContext = this.agentsMd.trim()
      ? `\n\n# Project instructions\n${this.agentsMd.trim()}`
      : "";
    const preamble = opts.systemPrompt
      ? opts.systemPrompt
      : `You are a beta project agent invoked by the main agent to collaborate directly with the user on one task. ` +
        `Use ask_user when a meaningful decision or missing detail would change your work. Give concise progress updates, ` +
        `complete the task with your tools, and report concrete results and checks.`;
    const prompt = `${preamble}${projectContext}\n\n# Task: ${opts.description}\n\n${opts.prompt}`;

    let text = "";
    await sub.run(
      prompt,
      {
        onText: (d) => {
          text += d;
          if (opts.teamId && opts.memberName) {
            events.emit({ type: "team_member_message", teamId: opts.teamId, member: opts.memberName, text: d });
          } else {
            events.emit({ type: "subagent_text", id: opts.sessionId, agentName: opts.agentName, description: opts.description, text: d });
          }
        },
        onToolStart: (call) => {
          if (opts.teamId && opts.memberName) {
            const command = typeof call.arguments?.command === "string" ? call.arguments.command : "";
            const detail = command || String(
              call.arguments?.path || call.arguments?.file_path || call.arguments?.query || call.arguments?.url || "",
            );
            events.emit({
              type: "team_member_activity",
              teamId: opts.teamId,
              member: opts.memberName,
              status: "running",
              tool: call.name,
              detail: detail.slice(0, 180),
            });
          } else {
            const detail = typeof call.arguments?.command === "string" ? call.arguments.command : String(
              call.arguments?.path || call.arguments?.file_path || call.arguments?.query || call.arguments?.url || "",
            );
            events.emit({
              type: "subagent_activity",
              id: opts.sessionId,
              status: "running",
              tool: call.name,
              detail: detail.slice(0, 180),
            });
          }
        },
        onToolEnd: (call, _result) => {
          if (opts.teamId && opts.memberName) {
            events.emit({
              type: "team_member_activity",
              teamId: opts.teamId,
              member: opts.memberName,
              status: "done",
              tool: call.name,
            });
          }
          if (!opts.teamId) events.emit({ type: "subagent_activity", id: opts.sessionId, status: "done", tool: call.name });
        },
        onUsage: events.onUsage,
        onError: events.onError,
        emit: events.emit,
        approve: events.approve,
        ask: events.ask,
      },
      signal,
      undefined,
      "build",
    );
    if (this.opts.hooks) {
      try {
        await this.opts.hooks.run("SubagentStop", undefined, {
          cwd: memberCwd,
          description: opts.description,
        });
      } catch {}
    }
    if (opts.isolatedWorkspace) {
      let changed = "Change summary unavailable (Git is not available in the isolated copy).";
      try {
        const status = execFileSync("git", ["status", "--short"], { cwd: memberCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
        changed = status || "No files changed.";
      } catch {}
      return `${text.trim()}\n\nIsolated project: ${memberCwd}\nWorking tree:\n${changed}`.trim();
    }
    return text.trim();
  }

  /**
   * Run a team of agents in parallel against one shared goal. Each member is an
   * isolated subagent with its own context and a role, and they coordinate by
   * posting to a shared board. Returns each member's result plus a board digest.
   */
  private async runTeam(opts: TeamOptions, events: AgentEvents, signal?: AbortSignal): Promise<string> {
    const roles = opts.roles.filter((r) => r && r.name && r.focus);
    if (!roles.length) return "Error: at least one role with a name and focus is required.";

    const board = new TeamBoard();
    const off = board.onPost((e) => {
      events.emit({
        type: "board_post",
        teamId: board.id,
        author: e.author,
        topic: e.topic,
        body: e.body,
      });
    });

    const leadName = "Spyro · coordinator";
    events.emit({
      type: "team_start",
      teamId: board.id,
      roles: [{ name: leadName, focus: "Coordination and final verification" }, ...roles],
    });
    let teamFatalError = "";
    const results: { name: string; output: string }[] = [];
    const planningTools = [
      "read_file", "list_dir", "glob", "grep", "webfetch", "web_search", "git_status", "git_diff",
      "lsp_definition", "lsp_references", "lsp_hover", "lsp_diagnostics", "lsp_symbols",
      "code_review", "visual_agent", "browser", "perf_profiler", "test_runner", "doctor",
      "board_post", "board_read",
    ];
    const runMemberTask = async (
      member: string,
      description: string,
      prompt: string,
      maxSteps: number,
      allowedTools?: string[],
    ): Promise<string> => {
      if (signal?.aborted) return "Not started because the request was cancelled.";
      if (teamFatalError) return "Not started because the provider stopped accepting team requests.";
      events.emit({ type: "team_member_start", teamId: board.id, member, description });
      let output = "";
      let memberError = "";
      const memberEvents: AgentEvents = {
        ...events,
        onError: (message) => {
          memberError = message;
          // A failed model request means this shared provider is unavailable
          // for the remaining team phases too. Stop scheduling specialists on
          // every provider error (including 5xx), not only quota responses.
          teamFatalError = message;
          events.emit({ type: "team_member_error", teamId: board.id, member, message });
        },
      };
      try {
        output = await this.runMember(
          {
            description,
            prompt,
            maxSteps,
            allowedTools,
            board,
            memberName: member,
            teamId: board.id,
            systemPrompt: this.opts.agents?.get(member)?.body,
          },
          memberEvents,
          signal,
        );
      } catch (err: any) {
        output = `Error: ${err?.message || String(err)}`;
      } finally {
        events.emit({
          type: "team_member_end",
          teamId: board.id,
          member,
          status: memberError ? "error" : signal?.aborted ? "cancelled" : "done",
        });
      }
      return output;
    };
    const stopForProviderError = (): string | null => {
      if (signal?.aborted) {
        off();
        events.emit({ type: "team_end", teamId: board.id, status: "cancelled", results: [] });
        return "The team stopped because the request was cancelled.";
      }
      if (!teamFatalError) return null;
      off();
      events.emit({ type: "team_end", teamId: board.id, status: "error", results: [] });
      return `The team paused because the provider rejected its requests: ${teamFatalError}. No more team requests were sent.`;
    };

    const parallel = async (work: (() => Promise<void>)[], concurrency: number): Promise<void> => {
      const queue = [...work];
      const worker = async (): Promise<void> => {
        for (;;) {
          const next = queue.shift();
          if (!next) return;
          await next();
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, worker));
    };

    // First, each specialist inspects and proposes independently. Planning
    // agents get read-only tools so no files change before the team agrees.
    events.emit({ type: "team_phase", teamId: board.id, phase: "planning" });
    await parallel(roles.map((role) => async () => {
      if (teamFatalError) return;
      const output = await runMemberTask(
        role.name,
        `${role.name} · independent plan`,
        `Team goal:\n${opts.task}\n\nYour specialty: ${role.focus}\n\nIndependently inspect the project and propose a practical approach. Do not edit files, run shell commands, install dependencies, or make external changes. Post your approach to the shared board under topic "approach" using board_post. Include relevant file areas, risks, how this fits with other specialists, and how success could be checked. This is the planning round; do not start implementation.`,
        Math.min(opts.maxSteps ?? 8, 4),
        planningTools,
      );
      results.push({ name: `${role.name} · plan`, output });
    }), Math.max(1, Math.min(opts.concurrency || 1, roles.length)));
    const planningStopped = stopForProviderError();
    if (planningStopped) return planningStopped;

    // Each specialist reviews the proposals after they are all available.
    // Sequential turns let later speakers respond to earlier comments.
    events.emit({ type: "team_phase", teamId: board.id, phase: "discussion" });
    for (const role of roles) {
      if (teamFatalError) break;
      const output = await runMemberTask(
        role.name,
        `${role.name} · team discussion`,
        `Team goal:\n${opts.task}\n\nYour specialty: ${role.focus}\n\nThe independent approaches are on the shared board. Read them, compare trade-offs, and respond to the other specialists' ideas. Post a concise discussion contribution under topic "discussion": say what you agree with, what you would change, and one useful integration point. Do not edit files or run commands.`,
        Math.min(opts.maxSteps ?? 8, 3),
        planningTools,
      );
      results.push({ name: `${role.name} · discussion`, output });
    }
    const discussionStopped = stopForProviderError();
    if (discussionStopped) return discussionStopped;

    // Spyro consolidates the discussion into one plan before any implementation.
    const plan = await runMemberTask(
      leadName,
      "Spyro · agreed plan",
      `You are coordinating the team. Goal:\n${opts.task}\n\nRead every approach and discussion post on the shared board. Choose one coherent solution, resolve disagreements with a short reason, and assign clear non-overlapping work areas to these specialists:\n${roles.map((r) => `- ${r.name}: ${r.focus}`).join("\n")}\n\nPost the agreed solution to the board under topic "agreed-plan", including assignments, integration points, risks, and validation steps. Do not edit files or run shell commands in this phase.`,
      Math.min(opts.maxSteps ?? 8, 4),
      planningTools,
    );
    results.push({ name: "Spyro · agreed plan", output: plan });
    const planStopped = stopForProviderError();
    if (planStopped) return planStopped;

    // Specialists implement against the agreed plan. They share one workspace,
    // so the prompt assigns disjoint areas and asks them to check before edits.
    events.emit({ type: "team_phase", teamId: board.id, phase: "building" });
    await parallel(roles.map((role) => async () => {
      if (teamFatalError) return;
      const output = await runMemberTask(
        role.name,
        `${role.name} · implementation`,
        `Team goal:\n${opts.task}\n\nYour assigned area: ${role.focus}\n\nRead the agreed-plan post on the shared board first. Implement only your assigned area in the shared project. Check the current files and teammates' changes before editing; avoid touching files outside your area unless the agreed plan requires it. Post meaningful progress, blockers, and handoff notes to the board under topic "progress". Do not overwrite another specialist's work.`,
        Math.min(opts.maxSteps ?? 8, 12),
      );
      results.push({ name: `${role.name} · implementation`, output });
    }), Math.max(1, Math.min(opts.concurrency || 1, roles.length)));
    const buildStopped = stopForProviderError();
    if (buildStopped) return buildStopped;

    // A final Spyro pass checks the integrated result and runs relevant project
    // checks through the same permission-gated tools available in ordinary chat.
    events.emit({ type: "team_phase", teamId: board.id, phase: "verifying" });
    const verification = await runMemberTask(
      leadName,
      "Spyro · verification",
      `Verify the team's work for this goal:\n${opts.task}\n\nInspect the changed files and integration points. Run the most relevant existing project tests or build command through the normal tools, following the user's permission settings and approvals. Do not install packages, deploy, or make unrelated changes. If a check fails, identify whether it is caused by this work and make a focused fix only when safe. Report exactly what you checked and its result.`,
      Math.min(opts.maxSteps ?? 8, 6),
    );
    results.push({ name: "Spyro · verification", output: verification });
    const verificationStopped = stopForProviderError();
    if (verificationStopped) return verificationStopped;

    off();
    events.emit({ type: "team_end", teamId: board.id, status: "done", results: results.map((r) => r.name) });

    const digest = board.render().slice(0, 9000);
    const reports = results
      .filter((r) => r.name.endsWith("implementation") || r.name === "Spyro · verification")
      .map((r) => `## ${r.name}\n${r.output.trim().slice(-2200) || "(no report)"}`)
      .join("\n\n");
    const fallback = board.size ? "" : `\n\n## Planning output\n${results
      .filter((r) => r.name.endsWith("plan"))
      .map((r) => `${r.name}: ${r.output.trim().slice(0, 900)}`)
      .join("\n")}`;

    return `# Team handoff (board had ${board.size} post(s))\n\n${digest || "(No board posts were produced.)"}${fallback}\n\n---\n\n${reports}`;
  }

  /** Snapshot of how full the context is, for /context and status displays. */
  contextInfo(): {
    messages: number;
    chars: number;
    budgetChars: number;
    summaryChars: number;
    compacted: boolean;
  } {
    const toolDefs = toToolDefs(this.visibleTools(this.currentMode));
    const chars = JSON.stringify(this.buildContext(this.currentMode)).length + JSON.stringify(toolDefs).length;
    return {
      messages: this.messages.length,
      chars,
      budgetChars: this.contextBudget(),
      summaryChars: this.summary.length,
      compacted: this.summary.length > 0,
    };
  }

  /** Public: force a context compaction now (used by /compact). */
  async forceCompact(): Promise<string> {
    const before = this.messages.length;
    await this.maybeCompact(true);
    return this.summary
      ? `Compacted ${before} messages. Summary is now ${this.summary.length} chars.`
      : "Nothing to compact yet.";
  }

  /**
   * Context budget for this model. A fixed 120k budget blows past an 8k model
   * and wastes money on a 1M one, so derive it from what we know about the
   * model, with a conservative default.
   */
  private contextBudget(): number {
    if (this.opts.compactChars) return this.opts.compactChars;
    const m = (this.provider.model || "").toLowerCase();
    const window = (): number => {
      if (/gpt-4o|gpt-4\.1|gpt-5|o[134]/.test(m)) return 128_000;
      if (/claude-3-5|claude-sonnet-4|claude-opus-4|claude-haiku/.test(m)) return 200_000;
      if (/deepseek|llama-?3|nemotron|qwen|gemma|mistral|command-r/.test(m)) return 32_000;
      if (/llama3|qwen2\.5/.test(m)) return 8_000;
      return 32_000;
    };
    // Reserve room for the reply: compact at ~70% of the window.
    return Math.floor((window() * 0.7) / 4) * 4;
  }

  /**
   * Run read-only tool calls concurrently, bounded so we never spawn a stampede.
   * Results are keyed by tool-call id and consumed by the normal loop, so the
   * conversation history order is unchanged.
   */
  private async runReadsConcurrently(
    calls: ToolCall[],
    events: AgentEvents,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (calls.length < 2) return out;

    const READONLY = new Set([
      "read_file", "list_dir", "glob", "grep", "read_pdf",
      "lsp_definition", "lsp_references", "lsp_hover", "lsp_diagnostics", "lsp_symbols",
    ]);
    if (this.planMode) return out; // plan mode changes behaviour; keep it serial

    const batch = calls.filter((c) => {
      const t = this.tools.get(c.name);
      return t && READONLY.has(c.name) && !t.requiresApproval;
    });
    if (batch.length < 2) return out;

    const LIMIT = 4;
    for (let i = 0; i < batch.length; i += LIMIT) {
      const slice = batch.slice(i, i + LIMIT);
      await Promise.all(
        slice.map(async (call) => {
          const tool = this.tools.get(call.name)!;
          try {
            events.onToolStart(call);
            const r = await tool.execute(call.arguments, this.opts as any);
            events.onToolEnd(call, r);
            out.set(call.id, r);
          } catch (err: any) {
            out.set(call.id, `Error: ${err?.message || String(err)}`);
          }
        }),
      );
    }
    return out;
  }

  private activeContextChars(toolSchemaChars = 0): number {
    // The provider receives the system prompt and tool schemas on every call;
    // neither is included in this.messages, so count them before deciding to compact.
    return JSON.stringify(this.buildContext(this.currentMode)).length + toolSchemaChars;
  }

  private async maybeCompact(force = false, events?: AgentEvents, toolSchemaChars = 0): Promise<void> {
    const budget = this.contextBudget();
    const chars = this.activeContextChars(toolSchemaChars);
    const keep = 8;
    if (this.messages.length <= keep + 2) return;
    if (!force && chars <= budget) return;

    const old = this.messages.slice(0, -keep);
    const recent = this.messages.slice(-keep);
    if (!force && JSON.stringify(old).length < 4000) return;

    if (this.opts.hooks) {
      try {
        const h = await this.opts.hooks.run("PreCompact", undefined, {
          cwd: this.opts.cwd,
          message_count: this.messages.length,
        });
        if (h.blocked) return;
      } catch {}
    }

    const s = await this.summarize(old, events);
    if (s) {
      this.summary = this.summary ? `${this.summary}\n\n${s}` : s;
      this.messages = recent;
    }
  }

  private async summarize(msgs: ChatMessage[], events?: AgentEvents): Promise<string> {
    const transcript = msgs.map(formatMsg).join("\n");
    const sys =
      "You compress an AI coding agent's conversation into a terse, factual summary. " +
      "Preserve: the user's goal, key decisions, files created/changed, commands run and their outcomes, " +
      "errors and how they were resolved, and any unfinished next steps. Do not add commentary.";
    let out = "";
    try {
      const messages: ChatMessage[] = [
        { role: "system", content: sys },
        {
          role: "user",
          content: `Summarize this conversation:\n\n${truncate(transcript, 60_000)}`,
        },
      ];
      events?.onModelRequest?.({
        step: 0,
        contextChars: JSON.stringify(messages).length,
        toolCount: 0,
        toolSchemaChars: 0,
      });
      for await (const chunk of this.provider.chat(
        messages,
        [],
      )) {
        if (chunk.type === "text") out += chunk.text;
        else if (chunk.type === "usage") events?.onUsage(chunk.usage);
      }
    } catch {
      return "";
    }
    return out.trim();
  }

  async run(
    userInput: string | ContentPart[],
    events: AgentEvents,
    signal?: AbortSignal,
    clientId?: string,
    mode: "assistant" | "build" = "assistant",
  ): Promise<void> {
    this.setMode(mode);
    this.currentTurnImages = typeof userInput === "string"
      ? []
      : userInput.filter((part): part is Extract<ContentPart, { type: "image" }> => part.type === "image");
    const userText =
      typeof userInput === "string"
        ? userInput
        : userInput.filter((p) => p.type === "text").map((p: any) => p.text).join("\n");
    this.currentUserRequest = userText;
    if (this.opts.hooks) {
      try {
        const h = await this.opts.hooks.run("UserPromptSubmit", undefined, {
          prompt: userText,
          cwd: this.opts.cwd,
        });
        if (h.blocked) {
          events.onError(`Prompt blocked by UserPromptSubmit hook: ${h.reason || "blocked"}`);
          return;
        }
      } catch {}
    }

    this.messages.push({ role: "user", content: userInput, client_id: clientId });

    await this.maybeCompact(false, events);

    const maxSteps = this.opts.maxSteps ?? 120;
    let contextRetried = false;

    for (let step = 0; step < maxSteps; step++) {
      const toolDefs = toToolDefs(this.visibleTools(mode));
      await this.maybeCompact(false, events, JSON.stringify(toolDefs).length);
      const requestMessages = this.buildContext(mode);
      events.onModelRequest?.({
        step: step + 1,
        contextChars: JSON.stringify(requestMessages).length,
        toolCount: toolDefs.length,
        toolSchemaChars: JSON.stringify(toolDefs).length,
      });
      const assistantContent: string[] = [];
      const reasoningContent: string[] = [];
      let toolCalls: ToolCall[] = [];

      try {
        for await (const chunk of this.provider.chat(requestMessages, toolDefs, signal)) {
          if (chunk.type === "text") {
            assistantContent.push(chunk.text);
            events.onText(chunk.text);
          } else if (chunk.type === "reasoning") {
            reasoningContent.push(chunk.text);
            this.lastReasoning += chunk.text;
            events.onReasoning?.(chunk.text);
          } else if (chunk.type === "tool_calls") {
            toolCalls = chunk.toolCalls;
          } else if (chunk.type === "usage") {
            events.onUsage(chunk.usage);
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        const msg = err?.message || String(err);
        // A 429 arrives before the stream starts. Try a configured fallback
        // once at this boundary, where no partial assistant reply can be lost.
        if (!assistantContent.length && !reasoningContent.length && !toolCalls.length && /\b429\b|rate.?limit/i.test(msg)) {
          try {
            const fallback = await events.onProviderFallback?.(err);
            if (fallback) {
              this.setProvider(fallback);
              events.emit({ type: "provider_fallback", provider: fallback.name, model: fallback.model });
              continue;
            }
          } catch {
            // Preserve the original provider error if failover setup itself fails.
          }
        }
        // Context overflow: shrink the history and try once more instead of
        // losing the whole turn. This is the single most common way a long
        // session dies, and it is recoverable.
        if (/context length|maximum context|too many tokens|prompt is too long|context_length_exceeded|reduce the length/i.test(msg)) {
          await this.maybeCompact(true, events);
          if (!contextRetried) {
            contextRetried = true;
            continue;
          }
        }
        events.onError(msg);
        return;
      }

      const content = assistantContent.join("");
      const reasoning = reasoningContent.join("").trim();
      if (reasoning && !this.lastReasoning.startsWith(reasoning)) this.lastReasoning = reasoning;
      this.messages.push({
        role: "assistant",
        content: content || null,
        tool_calls: toolCalls.length ? toolCalls : undefined,
      });

      if (!toolCalls.length) {
        if (this.opts.hooks) {
          try {
            await this.opts.hooks.run("Stop", undefined, { cwd: this.opts.cwd });
          } catch {}
        }
        return;
      }

      // Speculatively execute read-only calls concurrently. These touch no
      // shared state, need no approval, and produce results the model reads in
      // bulk — so five file reads no longer cost five sequential round trips.
      // Anything mutating (write/edit/bash/...) stays strictly sequential.
      const precomputed = signal?.aborted
        ? new Map<string, string>()
        : await this.runReadsConcurrently(toolCalls, events);

      // Phase enforcement: if there is an in-progress task and pending work,
      // make the model complete one mutating action before continuing.
      const phaseMode = this.shouldPhaseExecution();
      let mutatingExecuted = false;

      for (const call of toolCalls) {
        if (signal?.aborted) {
          const result = "Cancelled by user.";
          events.onToolStart(call);
          events.onToolEnd(call, result);
          this.messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.name,
            content: result,
          });
          continue;
        }
        this.rememberSearchTool(call.name);
        // tool_search is a per-agent virtual tool and is not part of the
        // filtered registry. Resolve it explicitly or subagents receive an
        // invisible tool schema and then fail with "unknown tool".
        const tool = call.name === this.toolSearchTool.name
          ? this.toolSearchTool
          : this.tools.get(call.name);
        events.onToolStart(call);

        let result: string | undefined = precomputed.get(call.id);
        if (result !== undefined) {
          events.onToolEnd(call, result);
          this.messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.name,
            content: compactToolResult(result),
          });
          continue;
        }
        if (!tool) {
          const available = this.visibleTools(mode).map((candidate) => candidate.name);
          result =
            `Tool "${call.name}" is not available in this agent run. ` +
            `Use only the tools listed for this run: ${available.join(", ")}. ` +
            `If a needed tool is missing, use tool_search only when it is listed.`;
        } else if (this.planMode && !Agent.PLAN_MODE_ALLOWED.has(call.name)) {
          result =
            "Blocked: you are in plan mode. Only read-only tools are allowed. " +
            "Use exit_plan_mode to present your plan for approval.";
        } else {
          const isReadOnly = Agent.PLAN_MODE_ALLOWED.has(call.name);
          if (phaseMode && !isReadOnly && mutatingExecuted) {
            result = "Blocked: completing current task first. Update todo status to continue.";
            events.onToolEnd(call, result);
            this.messages.push({
              role: "tool",
              tool_call_id: call.id,
              name: call.name,
              content: compactToolResult(result),
            });
            continue;
          }
          let blocked = false;
          if (this.opts.hooks) {
            try {
              const h = await this.opts.hooks.run("PreToolUse", call.name, {
                tool_name: call.name,
                tool_input: call.arguments,
                cwd: this.opts.cwd,
              });
              if (h.blocked) {
                result = `Blocked by PreToolUse hook: ${h.reason || "blocked"}`;
                blocked = true;
              }
            } catch {}
          }
          if (!blocked) {
            const decision = this.opts.permissions?.check(call.name, call.arguments) ?? "default";
            if (decision === "deny") {
              result = "Blocked by permission rule.";
            } else {
              const needsSudoPassword = call.name === "bash" && /^\s*sudo\b/.test(String(call.arguments?.command || ""));
              const needsAsk =
                needsSudoPassword ||
                decision === "ask" ||
                (decision === "default" &&
                  tool.requiresApproval &&
                  !this.autoApprovesTool(call.name, call.arguments));
              let approved = true;
              let sudoPassword: string | undefined;
              if (needsAsk) {
                const approval = await events.approve({
                  name: call.name,
                  args: call.arguments,
                  preview: await previewOf(call, this.opts.cwd),
                  requiresPassword: needsSudoPassword,
                });
                approved = approval.approved;
                sudoPassword = approval.sudoPassword;
              }
              if (!approved) {
                result = "User denied this action.";
              } else {
                try {
                  result = await tool.execute(call.arguments, { ...this.buildCtx(events, call.id, signal), sudoPassword });
                } catch (err: any) {
                  result = `Error: ${err?.message || String(err)}`;
                }
              }
            }
          }
          if (!isReadOnly) mutatingExecuted = true;
          if (this.opts.hooks) {
            try {
              await this.opts.hooks.run("PostToolUse", call.name, {
                tool_name: call.name,
                tool_input: call.arguments,
                tool_response: typeof result === "string" ? screenshotToolContent(result).display : result,
                cwd: this.opts.cwd,
              });
            } catch {}
          }
        }

        if (result === undefined) result = "Error: tool produced no result.";
        const screenshot = screenshotToolContent(result);
        events.onToolEnd(call, screenshot.display);
        this.messages.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.name,
          content: screenshot.content,
        });
      }

      // Compact between steps if the context has grown large.
      await this.maybeCompact(false, events);
    }

    events.onError(`Reached maximum of ${maxSteps} steps without finishing.`);
    if (this.opts.hooks) {
      try {
        await this.opts.hooks.run("Stop", undefined, { cwd: this.opts.cwd });
      } catch {}
    }
  }
}

/** Flatten message content (string or multimodal parts) to plain text. */
function contentToText(content: ChatMessage["content"]): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((p) => (p.type === "text" ? p.text : `[image ${p.media_type}]`))
    .join("\n");
}

function formatMsg(m: ChatMessage): string {
  const text = contentToText(m.content);
  if (m.role === "system") return `[system] ${text}`;
  if (m.role === "user") return `[user] ${text}`;
  if (m.role === "tool") return `[tool:${m.name}] ${truncate(text, 800)}`;
  const calls = (m.tool_calls || [])
    .map((c) => `${c.name}(${JSON.stringify(c.arguments)})`)
    .join(", ");
  return `[assistant] ${text}${calls ? ` → ${calls}` : ""}`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…[truncated]" : s;
}

/** Keep oversized tool output out of subsequent prompts. The original result
 * is emitted to the UI before it is compacted for conversation history. */
function compactToolResult(result: string): string {
  const limit = 12_000;
  if (result.length <= limit) return result;
  const head = Math.floor(limit * 0.65);
  const tail = Math.floor(limit * 0.25);
  const omitted = result.length - head - tail;
  return `${result.slice(0, head)}\n\n[… ${omitted} chars omitted from model context to save tokens; full output was shown in run output …]\n\n${result.slice(-tail)}`;
}

function screenshotToolContent(result: string): { display: string; content: string | ContentPart[] } {
  const markerAt = result.indexOf(SCREENSHOT_IMAGE_MARKER);
  if (markerAt < 0) return { display: result, content: compactToolResult(result) };
  const data = result.slice(markerAt + SCREENSHOT_IMAGE_MARKER.length).replace(/\]\]$/, "");
  const display = `${result.slice(0, markerAt)}\nScreenshot supplied to the model for visual inspection.`;
  if (!data || data.length > 8_000_000) return { display, content: display };
  return {
    display,
    content: [
      { type: "text", text: "Current desktop screenshot. Use this image to ground the next GUI action." },
      { type: "image", media_type: "image/png", data },
    ],
  };
}

async function previewOf(call: ToolCall, cwd: string): Promise<string> {
  if (call.name === "bash") return String(call.arguments.command || "");
  if (call.name === "write_file" || call.name === "edit_file" || call.name === "multi_edit") {
    try {
      const sim = await simulateChange(call.name, call.arguments, cwd);
      if (sim) {
        const { diff, stats, changed } = unifiedDiff(sim.before, sim.after, sim.path);
        if (changed) return `Edit ${sim.path} (+${stats.added} -${stats.removed})\n\n${diff}`;
        return `Edit ${sim.path} (no change)`;
      }
    } catch {}
    if (call.name === "write_file") return `Write ${call.arguments.path}`;
    return `Edit ${call.arguments.path}`;
  }
  if (call.name === "notebook_edit") return `Edit notebook ${call.arguments.path}`;
  if (call.name === "exit_plan_mode") return String(call.arguments.plan || "");
  return JSON.stringify(call.arguments, null, 2).slice(0, 400);
}
