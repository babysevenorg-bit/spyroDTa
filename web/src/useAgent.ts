import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentInfo,
  AgentWorkspace,
  AttachedImage,
  AttachedDocument,
  ChatItem,
  Checkpoint,
  CommandInfo,
  ContextInfo,
  CronJob,
  HooksInfo,
  McpServerInfo,
  McpToolInfo,
  InstalledPlugin,
  MarketplaceInfo,
  ModelConfig,
  OutputStyleInfo,
  PermissionRules,
  SessionMeta,
  ShellInfo,
  SkillInfo,
  StoredMessage,
  Task,
  Todo,
  UsageInfo,
  UserQuestionAnswer,
  CollabState,
  SubagentActivity,
} from "./types";

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatContext(
  c: ContextInfo | null,
  usage: UsageInfo,
  cost: number,
): string {
  if (!c) return "Context: no information available yet.";
  const pct = c.budgetChars ? Math.min(999, Math.round((c.chars / c.budgetChars) * 100)) : 0;
  return [
    "Context window",
    `  messages: ${c.messages}`,
    `  size: ${fmtNum(c.chars)} chars (${pct}% of ${fmtNum(c.budgetChars)} budget)`,
    c.summaryChars
      ? `  compacted summary: ${fmtNum(c.summaryChars)} chars`
      : "  not compacted",
    `  tokens this session: ${fmtNum(usage.totalTokens)} (in ${fmtNum(usage.promptTokens)} / out ${fmtNum(usage.completionTokens)})`,
    cost > 0 ? `  cost: $${cost.toFixed(4)}` : "  cost: free / not reported",
  ].join("\n");
}

function formatHooks(hooks: HooksInfo): string {
  const events = Object.keys(hooks || {});
  if (!events.length) {
    return 'No hooks configured. Add them under "hooks" in ~/.claude-free/settings.json or .claude/settings.json.';
  }
  return [
    "Hooks:",
    ...events.map(
      (ev) =>
        `  ${ev}\n` +
        (hooks[ev] || [])
          .map((h) => `    ${h.matcher || "*"} → ${h.command}`)
          .join("\n"),
    ),
  ].join("\n");
}

function formatMcp(servers: McpServerInfo[], tools: McpToolInfo[]): string {
  if (!servers.length) {
    return "No MCP servers configured. Add one to .mcp.json or ~/.claude-free/mcp.json, then connect or restart the workspace.";
  }
  const lines = ["MCP servers:"];
  for (const s of servers) {
    const where = s.command || s.url || "";
    lines.push(`  ${s.connected ? "●" : "○"} ${s.name} (${s.connected ? `${s.transport}, ${s.tools} tool${s.tools === 1 ? "" : "s"}` : "configured, unavailable"})${where ? `\n    ${where}` : ""}${s.error ? `\n    Connection error: ${s.error}` : ""}`);
    for (const t of tools.filter((x) => x.server === s.name)) {
      lines.push(`      • ${t.name.replace(/^mcp__[^_]+__/, "")}${t.description ? ` — ${t.description.slice(0, 80)}` : ""}`);
    }
  }
  return lines.join("\n");
}

function formatAskAnswers(answers: UserQuestionAnswer[]): string {
  if (!answers || !answers.length) return "(no answer)";
  return answers
    .map((a) => {
      const label = a.header || a.question.slice(0, 40);
      const text = a.answers?.length ? a.answers.join(", ") : "(no answer)";
      return `${label}: ${text}`;
    })
    .join("\n");
}

export function useAgent() {
  const [connected, setConnected] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [model, setModel] = useState<ModelConfig | null>(null);
  const [presets, setPresets] = useState<ModelConfig[]>([]);
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({});
  const [autoApprove, setAutoApprove] = useState(true);
  const [cwd, setCwd] = useState("");
  /** Bumped whenever the server reports the workspace changed on disk. */
  const [fsTick, setFsTick] = useState(0);
  /** The paths from the most recent change, for live-reveal and flashing. */
  const [fsChange, setFsChange] = useState<{ paths: string[]; at: number }>({ paths: [], at: 0 });
  // Live output for the IDE terminal, keyed by terminal instance id.
  const [shellOutput, setShellOutput] = useState<Record<string, string>>({});
  const shellOutputRef = useRef<Record<string, string>>({});
  /**
   * The shell process currently running in each terminal, keyed by terminal id.
   * Ctrl+C needs this to know *what* to interrupt; null means the prompt is idle.
   */
  const [shellRunning, setShellRunning] = useState<Record<string, string | null>>({});
  /** The working directory each terminal is in, so `cd` sticks between commands. */
  const [shellCwd, setShellCwd] = useState<Record<string, string>>({});
  const ptyHandlersRef = useRef<Record<string, { write: (d: string) => void; reset: () => void; onExit?: (code: number | null) => void }>>({});
  const [ptyExits, setPtyExits] = useState<Record<string, number | null>>({});
  const [ptySessions, setPtySessions] = useState<Array<{ id: string; cwd: string; done: boolean; exitCode: number | null; createdAt: number; lastOutputAt: number; cols: number; rows: number }>>([]);
  const [plugins, setPlugins] = useState<string[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [crons, setCrons] = useState<CronJob[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [compactNote, setCompactNote] = useState<string | null>(null);
  const [subagent, setSubagent] = useState<SubagentActivity | null>(null);
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string>("");
  const [workspace, setWorkspace] = useState<AgentWorkspace>("ask");
  const [permissions, setPermissionsState] = useState<PermissionRules>({ allow: [], deny: [], ask: [] });
  const [usage, setUsage] = useState<UsageInfo>({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [collab, setCollab] = useState<CollabState | null>(null);
  const collabRef = useRef(collab);
  collabRef.current = collab;
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [marketplaces, setMarketplaces] = useState<MarketplaceInfo[]>([]);
  const [installedPlugins, setInstalledPlugins] = useState<InstalledPlugin[]>([]);
  const [planMode, setPlanMode] = useState(false);
  // Reasoning belongs to ONE turn. It must not accumulate across the session
  // or it ends up floating above unrelated later messages.
  const [reasoning, setReasoning] = useState("");
  const reasoningStart = useRef(0);
  const [, setReasoningMs] = useState(0);
  const [extraDirs, setExtraDirs] = useState<string[]>([]);
  const [reasoningEffort, setReasoningEffortState] = useState<"auto" | "low" | "medium" | "high">("auto");
  const [permissionMode, setPermissionModeState] = useState<
    "default" | "acceptEdits" | "plan" | "bypass"
  >("default");
  const [providers, setProviders] = useState<Record<string, string>>({});
  const [freeProviders, setFreeProviders] = useState<Record<string, any>>({});
  const [needsSetup, setNeedsSetup] = useState(false);
  const [team, setTeam] = useState<{ id: string; done: string[] } | null>(null);
  const [mcpOauthServers, setMcpOauthServers] = useState<{ server: string; url: string; authenticated: boolean }[]>([]);
  const [mcpOauthUrl, setMcpOauthUrl] = useState<{ server: string; url: string } | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [outputStyles, setOutputStyles] = useState<OutputStyleInfo[]>([]);
  const [outputStyle, setOutputStyle] = useState("");
  const [cost, setCost] = useState(0);
  const [contextInfo, setContextInfo] = useState<ContextInfo | null>(null);
  const [hooks, setHooks] = useState<HooksInfo>({});
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([]);
  const [mcpTools, setMcpTools] = useState<McpToolInfo[]>([]);
  const [statusLine, setStatusLine] = useState("");
  const [statusLineCommand, setStatusLineCommand] = useState("");
  const [statusLineError, setStatusLineError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const localConnectionRef = useRef(false);
  const pendingOutbound = useRef<Record<string, any>[]>([]);
  const workspaceWaiters = useRef(new Map<AgentWorkspace, () => void>());
  const sessionWaiter = useRef<(() => void) | null>(null);
  const seenToolIds = useRef<Set<string>>(new Set());

  const push = useCallback((item: ChatItem) => {
    setItems((prev) => [...prev, item]);
  }, []);

  const updateTool = useCallback(
    (id: string, patch: Partial<Extract<ChatItem, { kind: "tool" }>>) => {
      setItems((prev) =>
        prev.map((it) => (it.kind === "tool" && it.id === id ? { ...it, ...patch } : it)),
      );
    },
    [],
  );

  useEffect(() => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryAttempt = 0;

    const connect = () => {
      if (stopped) return;
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        retryAttempt = 0;
        setConnected(true);
        const queued = pendingOutbound.current.splice(0);
        for (const message of queued) ws.send(JSON.stringify(message));
      };
      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setConnected(false);
          // A run may have ended while the socket was down, so the matching
          // run_end event can no longer arrive to release the composer.
          setRunning(false);
        }
        if (!stopped) {
          // Retry quickly after a short interruption, then back off to avoid
          // hammering a server that is still starting or unavailable.
          const delay = Math.min(1000 * 2 ** retryAttempt, 15000);
          retryAttempt += 1;
          retryTimer = setTimeout(connect, delay);
        }
      };
      ws.onerror = () => ws.close();

      ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      switch (msg.type) {
        case "hello":
          localConnectionRef.current = msg.isLocal === true;
          setModel(msg.model);
          setPresets(msg.presets || []);
          setAutoApprove(msg.autoApprove);
          setCwd(msg.cwd);
          setPlugins(msg.plugins || []);
          setApiKeys(msg.apiKeys || {});
          if (msg.tasks) setTasks(msg.tasks);
          if (msg.crons) setCrons(msg.crons);
          if (msg.skills) setSkills(msg.skills);
          if (msg.sessions) setSessions(msg.sessions);
          if (msg.currentSessionId) setCurrentSessionId(msg.currentSessionId);
          if (msg.workspace) setWorkspace(msg.workspace);
          setRunning(Boolean(msg.running));
          if (msg.permissions) setPermissionsState(msg.permissions);
          if (msg.shells) setShells(msg.shells);
          if (msg.commands) setCommands(msg.commands);
          if (msg.agents) setAgents(msg.agents);
          if (msg.providers) setProviders(msg.providers);
          if (msg.freeProviders) setFreeProviders(msg.freeProviders);
          if (typeof msg.needsSetup === "boolean") setNeedsSetup(msg.needsSetup);
          if (msg.permissionMode) setPermissionModeState(msg.permissionMode);
          if (msg.reasoningEffort) setReasoningEffortState(msg.reasoningEffort);
          if (msg.extraDirs) setExtraDirs(msg.extraDirs);
          if (msg.outputStyles) setOutputStyles(msg.outputStyles);
          if (msg.outputStyle !== undefined) setOutputStyle(msg.outputStyle);
          if (msg.context) setContextInfo(msg.context);
          if (msg.hooks) setHooks(msg.hooks);
          if (msg.mcpServers) setMcpServers(msg.mcpServers);
          if (msg.usage) setUsage(msg.usage);
          if (typeof msg.cost === "number") setCost(msg.cost);
          if (typeof msg.statusLine === "string") setStatusLineCommand(msg.statusLine);
          if (msg.isLocal === true) {
            if (msg.workspace === "ide") {
              // Migrate installs whose last active workspace was the retired
              // IDE into Build, keeping the old IDE session saved on disk.
              ws.send(JSON.stringify({ type: "swap_surface", surface: "build" }));
            } else {
              // The server owns the active session and may have restored a
              // newer build after a restart. Use browser storage only as a
              // fallback for servers that do not announce one.
              const savedSessionId = msg.currentSessionId || localStorage.getItem("cf-active-session");
              if (savedSessionId) ws.send(JSON.stringify({ type: "load_session", id: savedSessionId }));
            }
          }
          break;
        case "fs_change":
          // The workspace changed underneath us. Carry the paths, not just a
          // counter: the IDE needs to know *which* file to point at so it can
          // reveal and flash it while the agent is still writing.
          setFsTick((t) => t + 1);
          setFsChange({ paths: Array.isArray(msg.paths) ? msg.paths : [], at: Date.now() });
          break;
        case "shell_output": {
          // Append streamed output for the IDE terminal that asked for it.
          const t = msg.terminalId;
          const patch: Record<string, string> = {};
          if (t) {
            const prev = shellOutputRef.current[t] || "";
            const next = prev + (msg.output || "");
            shellOutputRef.current[t] = next;
            // Keep the buffer bounded so long builds don't grow without limit.
            if (next.length > 200_000) {
              shellOutputRef.current[t] = next.slice(-150_000);
            }
            patch[t] = shellOutputRef.current[t];
          }
          setShellOutput((o) => ({ ...o, ...patch }));
          if (t) {
            setShellRunning((r) => {
              const next = msg.done ? null : msg.id || r[t] || null;
              return r[t] === next ? r : { ...r, [t]: next };
            });
          }
          break;
        }
        case "shell_cwd":
          if (msg.terminalId && msg.cwd) {
            setShellCwd((c) => ({ ...c, [msg.terminalId]: msg.cwd }));
          }
          break;
        case "pty_started": {
          setPtyExits((p) => ({ ...p, [msg.id]: null }));
          const h = ptyHandlersRef.current[msg.id];
          if (h && msg.replay) { h.reset(); h.write(msg.replay); }
          break;
        }
        case "pty_output": {
          const h = ptyHandlersRef.current[msg.id];
          if (h && typeof msg.data === "string") h.write(msg.data);
          break;
        }
        case "pty_exit": {
          setPtyExits((p) => ({ ...p, [msg.id]: msg.exitCode ?? null }));
          const h = ptyHandlersRef.current[msg.id];
          if (h?.onExit) h.onExit(msg.exitCode ?? null);
          break;
        }
        case "pty_sessions": {
          if (Array.isArray(msg.sessions)) setPtySessions(msg.sessions);
          break;
        }
        case "state":
          if (msg.cwd) setCwd(msg.cwd);
          if (msg.workspace) setWorkspace(msg.workspace);
          if (msg.tasks) setTasks(msg.tasks);
          if (msg.crons) setCrons(msg.crons);
          if (msg.skills) setSkills(msg.skills);
          if (msg.sessions) setSessions(msg.sessions);
          if (msg.currentSessionId) setCurrentSessionId(msg.currentSessionId);
          if (msg.permissions) setPermissionsState(msg.permissions);
          if (msg.shells) setShells(msg.shells);
          if (msg.commands) setCommands(msg.commands);
          if (msg.agents) setAgents(msg.agents);
          if (msg.providers) setProviders(msg.providers);
          if (msg.freeProviders) setFreeProviders(msg.freeProviders);
          if (typeof msg.needsSetup === "boolean") setNeedsSetup(msg.needsSetup);
          if (msg.context) setContextInfo(msg.context);
          if (msg.hooks) setHooks(msg.hooks);
          if (msg.mcpServers) setMcpServers(msg.mcpServers);
          if (msg.usage) setUsage(msg.usage);
          if (typeof msg.cost === "number") setCost(msg.cost);
          if (typeof msg.statusLine === "string") setStatusLineCommand(msg.statusLine);
          break;
        case "context":
          setContextInfo(msg.context || null);
          if (msg.usage) setUsage(msg.usage);
          if (typeof msg.cost === "number") setCost(msg.cost);
          push({
            kind: "system",
            text: formatContext(
              msg.context || null,
              msg.usage || usage,
              typeof msg.cost === "number" ? msg.cost : cost,
            ),
          });
          break;
        case "hooks":
          setHooks(msg.hooks || {});
          push({ kind: "system", text: formatHooks(msg.hooks || {}) });
          break;
        case "mcp":
          setMcpServers(msg.servers || []);
          setMcpTools(msg.tools || []);
          push({ kind: "system", text: formatMcp(msg.servers || [], msg.tools || []) });
          break;
        case "statusline":
          setStatusLine(msg.text || "");
          setStatusLineError(msg.error || null);
          break;
        case "statusline_config":
          setStatusLineCommand(msg.command || "");
          break;
        case "sessions":
          setSessions(msg.sessions || []);
          break;
        case "shells":
          setShells(msg.shells || []);
          break;
        case "commands":
          setCommands(msg.commands || []);
          break;
        case "agents":
          setAgents(msg.agents || []);
          break;
        case "plugins_state":
          setMarketplaces(msg.marketplaces || []);
          setInstalledPlugins(msg.installed || []);
          break;
        case "plan_mode":
          setPlanMode(msg.enabled);
          break;
        case "checkpoints":
          setCheckpoints(msg.checkpoints || []);
          break;
        case "mcp_oauth_status":
          setMcpOauthServers(msg.servers || []);
          break;
        case "mcp_oauth_url":
          setMcpOauthUrl({ server: msg.server, url: msg.url });
          break;
        case "mcp_oauth_need_client":
          push({ kind: "system", text: `MCP server ${msg.server} needs a client_id for OAuth (no dynamic registration). Set a client_id in Settings to continue.` });
          break;
        case "mcp_oauth_done":
          setMcpOauthUrl(null);
          push({ kind: "system", text: `Signed in to MCP server ${msg.server}.` });
          break;
        case "output_styles":
          if (msg.styles) setOutputStyles(msg.styles);
          if (msg.active !== undefined) setOutputStyle(msg.active);
          break;
        case "ask_request":
          push({ kind: "ask", id: msg.id, questions: msg.questions || [] });
          break;
        case "usage": {
          const u = msg.usage || {};
          const prompt = Number(u.prompt_tokens ?? u.promptTokens ?? 0);
          const completion = Number(u.completion_tokens ?? u.completionTokens ?? 0);
          const total = Number(u.total_tokens ?? u.totalTokens ?? prompt + completion);
          setUsage((prev) => ({
            promptTokens: prev.promptTokens + prompt,
            completionTokens: prev.completionTokens + completion,
            totalTokens: prev.totalTokens + total,
          }));
          if (typeof msg.cost === "number") setCost(msg.cost);
          break;
        }
        case "cost_reset":
          setCost(0);
          break;
        case "reset_done":
          break;
        case "permissions":
          setPermissionsState(msg.permissions || { allow: [], deny: [], ask: [] });
          break;
        case "session_loaded": {
          setSessionLoading(false);
          setCurrentSessionId(msg.id);
          if (msg.workspace) setWorkspace(msg.workspace);
          if (msg.cwd) setCwd(msg.cwd);
          if (localConnectionRef.current && msg.id) {
            localStorage.setItem("cf-active-session", msg.id);
            localStorage.setItem("cf-active-workspace", msg.workspace || msg.surface || "ask");
          }
          seenToolIds.current.clear();
          const converted = (msg.messages || [])
            .map((m: StoredMessage): ChatItem | null => {
              if (m.role === "user") return { kind: "user", text: String(m.content || "") };
              if (m.role === "assistant" && m.content) return { kind: "assistant", text: m.content };
              return null;
            })
            .filter((x: ChatItem | null): x is ChatItem => x !== null);
          setItems((prev) => {
            const pending = msg.preserveClientId
              ? prev.filter((it) => it.kind === "user" && it.id === msg.preserveClientId)
              : [];
            return [...pending, ...converted];
          });
          setTodos(msg.todos || []);
          setUsage({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
          setCost(0);
          const switchKey = msg.surface || msg.workspace || "legacy";
          const switchDone = workspaceWaiters.current.get(switchKey);
          if (switchDone) {
            workspaceWaiters.current.delete(switchKey);
            switchDone();
          }
          sessionWaiter.current?.();
          sessionWaiter.current = null;
          break;
        }
        case "model_updated":
          setModel(msg.model);
          if (msg.apiKeys) setApiKeys(msg.apiKeys);
          setNeedsSetup(false);
          break;
        case "auto_approve_updated":
          setAutoApprove(msg.value);
          break;
        case "cwd_updated":
          setCwd(msg.cwd);
          break;
        case "surface":
          if (msg.surface) setWorkspace(msg.surface);
          if (msg.cwd) setCwd(msg.cwd);
          break;
        case "todos":
          setTodos(msg.todos || []);
          break;
        case "tasks":
          setTasks(msg.tasks || []);
          break;
        case "crons":
          setCrons(msg.crons || []);
          break;
        case "skills":
          setSkills(msg.skills || []);
          break;
        case "notification":
          push({
            kind: "notification",
            title: msg.title || "Notification",
            body: msg.body,
            level: msg.level || "info",
          });
          break;
        case "plan_ready":
          push({ kind: "plan", plan: msg.plan || "" });
          break;
        case "subagent_start":
          setSubagent({
            id: String(msg.id || `${Date.now()}`),
            name: String(msg.agentName || "Subagent"),
            description: String(msg.description || "Working on a task"),
            text: "",
            status: "working",
          });
          break;
        case "subagent_workspace":
          setSubagent((current) => current && current.id === String(msg.id || "") ? {
            ...current,
            workspaceDir: String(msg.workspaceDir || ""),
            sourceDir: String(msg.sourceDir || ""),
          } : current);
          break;
        case "subagent_text":
          setSubagent((current) => current ? {
            ...current,
            text: (current.text + String(msg.text || "")).slice(-24000),
          } : current);
          break;
        case "subagent_activity":
          setSubagent((current) => current ? {
            ...current,
            activity: {
              tool: String(msg.tool || "Working"),
              detail: msg.detail ? String(msg.detail).slice(0, 180) : undefined,
              status: msg.status === "done" ? "done" : "running",
            },
          } : current);
          break;
        case "team_start": {
          const members = (msg.roles || []).map((role: string | { name: string; focus?: string }) => ({
            name: typeof role === "string" ? role : role.name,
            focus: typeof role === "string" ? undefined : role.focus,
            status: "queued" as const,
            output: "",
          }));
          setTeam({ id: msg.teamId, done: [] });
          push({ kind: "team", id: msg.teamId, phase: "working", stage: "planning", members, discussion: [] });
          break;
        }
        case "team_phase": {
          const stage = ["planning", "discussion", "building", "verifying"].includes(msg.phase)
            ? msg.phase
            : "building";
          setItems((prev) => prev.map((it) => it.kind === "team" && it.id === msg.teamId
            ? { ...it, stage }
            : it));
          break;
        }
        case "team_member_start": {
          setItems((prev) => prev.map((it) =>
            it.kind === "team" && it.id === msg.teamId
              ? {
                  ...it,
                  members: it.members.map((m) => m.name === msg.member
                    ? {
                        ...m,
                        status: "running",
                        round: String(msg.description || "Working"),
                        output: m.status === "done" && m.output ? `${m.output}\n\n` : m.output,
                        activity: undefined,
                      }
                    : m),
                }
              : it,
          ));
          break;
        }
        case "team_member_message": {
          setItems((prev) => prev.map((it) => {
            if (it.kind !== "team" || it.id !== msg.teamId) return it;
            return {
              ...it,
              members: it.members.map((m) => m.name === msg.member
                ? { ...m, output: (m.output + String(msg.text || "")).slice(-12000) }
                : m),
            };
          }));
          break;
        }
        case "team_member_activity": {
          setItems((prev) => prev.map((it) => {
            if (it.kind !== "team" || it.id !== msg.teamId) return it;
            return {
              ...it,
              members: it.members.map((m) => m.name === msg.member
                ? { ...m, activity: { tool: String(msg.tool || "tool"), detail: msg.detail, status: msg.status === "done" ? "done" : "running" } }
                : m),
            };
          }));
          break;
        }
        case "team_member_end": {
          setItems((prev) => prev.map((it) =>
            it.kind === "team" && it.id === msg.teamId
              ? { ...it, members: it.members.map((m) => (m.name === msg.member ? { ...m, status: msg.status === "error" ? "error" : msg.status === "cancelled" ? "cancelled" : "done" } : m)) }
              : it,
          ));
          setTeam((prev) => (prev && prev.id === msg.teamId ? { ...prev, done: [...prev.done, msg.member] } : prev));
          break;
        }
        case "team_member_error": {
          setItems((prev) => prev.map((it) => it.kind === "team" && it.id === msg.teamId
            ? { ...it, members: it.members.map((m) => m.name === msg.member
                ? { ...m, status: "error", output: `${m.output}\n\n⚠ ${String(msg.message || "Agent paused.").slice(0, 500)}`.slice(-12000) }
                : m) }
            : it));
          break;
        }
        case "board_post":
          setItems((prev) => prev.map((it) => it.kind === "team" && it.id === msg.teamId
            ? {
                ...it,
                discussion: [...it.discussion, {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                  author: String(msg.author || "Agent"),
                  topic: String(msg.topic || "Update"),
                  body: String(msg.body || ""),
                }].slice(-60),
              }
            : it));
          break;
        case "team_end":
          setItems((prev) => prev.map((it) => it.kind === "team" && it.id === msg.teamId
            ? {
                ...it,
                phase: msg.status === "error" ? "error" : msg.status === "cancelled" ? "cancelled" : "complete",
                stage: msg.status === "error" ? "error" : msg.status === "cancelled" ? "cancelled" : "complete",
              }
            : it));
          setTeam(null);
          break;
        case "subagent_end":
          setSubagent((current) => current ? {
            ...current,
            status: msg.status === "error" ? "error" : msg.status === "cancelled" ? "cancelled" : "complete",
          } : current);
          break;
        case "peer_message":
          // A remote participant (or another window) sent a prompt — show it
          // inline so everyone sees the conversation, not just the reply.
          if (msg.member) {
            push({ kind: "user", text: msg.text, id: msg.id || undefined });
          }
          break;
        case "collab_state":
          setCollab(msg);
          break;
        case "compact_done":
          setCompactNote(msg.note || "Compacted.");
          push({ kind: "system", text: msg.note || "Context compacted." });
          break;
        case "run_start":
          setRunning(true);
          setLastError(null);
          setReasoning("");
          setReasoningMs(0);
          reasoningStart.current = 0;
          break;
        case "run_end":
          setRunning(false);
          setReasoningMs(reasoningStart.current ? Date.now() - reasoningStart.current : 0);
          if (msg.usage || reasoningStart.current) {
            // Freeze this turn's thinking onto the message it belongs to.
            setItems((prev) => {
              const i = prev.map((x) => x).reverse().findIndex((x) => x.kind === "assistant");
              if (i === -1) return prev;
              const at = prev.length - 1 - i;
              const hit = prev[at] as Extract<ChatItem, { kind: "assistant" }>;
              const next = [...prev];
              next[at] = { ...hit, reasoning, reasoningMs: reasoningStart.current ? Date.now() - reasoningStart.current : 0 };
              return next;
            });
          }
          setReasoning("");
          if (msg.usage) {
            // Attach this turn's numbers to the assistant message that just ended.
            setItems((prev) => {
              for (let i = prev.length - 1; i >= 0; i--) {
                if (prev[i].kind === "assistant") {
                  const hit = prev[i] as Extract<ChatItem, { kind: "assistant" }>;
                  const next = [...prev];
                  next[i] = { ...hit, usage: msg.usage, cost: msg.cost };
                  return next;
                }
              }
              return prev;
            });
          }
          // Refresh the custom status line now that cost/context moved.
          try {
            ws.send(JSON.stringify({ type: "get_statusline" }));
          } catch {
            /* socket closing */
          }
          break;
        case "cancelled":
          setRunning(false);
          break;
        case "assistant_text":
          setItems((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.kind === "assistant") {
              const copy = prev.slice();
              copy[copy.length - 1] = { ...last, text: last.text + msg.text };
              return copy;
            }
            return [...prev, { kind: "assistant", text: msg.text }];
          });
          break;
        case "tool_start":
          if (msg.name === "ask_user") break;
          if (!seenToolIds.current.has(msg.id)) {
            seenToolIds.current.add(msg.id);
            push({ kind: "tool", id: msg.id, name: msg.name, args: msg.args, status: "running" });
          }
          break;
        case "tool_end":
          updateTool(msg.id, { result: msg.result, status: "done" });
          break;
        case "tool_progress":
          if (msg.id && typeof msg.text === "string") updateTool(msg.id, { progress: msg.text });
          break;
        case "artifact":
          if (typeof msg.path === "string" && typeof msg.name === "string" &&
              !msg.path.startsWith("/") && !msg.path.split(/[\\/]/).includes("..")) {
            const artifact = { kind: "artifact" as const, path: msg.path, name: msg.name, mime: String(msg.mime || "application/octet-stream"), size: Number(msg.size) || 0 };
            setItems((prev) => {
              const existing = prev.findIndex((item) => item.kind === "artifact" && (
                item.path === artifact.path || (item.name === artifact.name && item.name.toLowerCase().endsWith(".xlsx"))
              ));
              if (existing < 0) return [...prev, artifact];
              return prev.map((item, index) => index === existing ? artifact : item);
            });
          }
          break;
        case "diff":
          if (msg.callId) updateTool(msg.callId, { diff: msg.diff });
          break;
        case "web_image_results":
          if (typeof msg.callId === "string" && Array.isArray(msg.images)) {
            const images = msg.images.filter((image: any) => {
              try { return [image.imageUrl, image.thumbnailUrl, image.sourceUrl].every((value) => { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:"; }); }
              catch { return false; }
            });
            updateTool(msg.callId, { images });
          }
          break;
        case "web_images":
          if (typeof msg.id === "string" && Array.isArray(msg.images)) {
            const images = msg.images.filter((image: any) => {
              try { return [image.imageUrl, image.thumbnailUrl, image.sourceUrl].every((value) => { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:"; }); }
              catch { return false; }
            });
            if (images.length) {
              const item: ChatItem = { kind: "images", id: msg.id, query: String(msg.query || ""), images };
              setItems((prev) => {
                const existing = prev.findIndex((entry) => entry.kind === "images" && entry.id === item.id);
                if (existing < 0) return [...prev, item];
                return prev.map((entry, index) => index === existing ? item : entry);
              });
            }
          }
          break;
        case "web_video_results":
          if (typeof msg.callId === "string" && Array.isArray(msg.videos)) {
            updateTool(msg.callId, { videos: msg.videos });
          }
          break;
        case "web_suggestions":
          if (typeof msg.id === "string" && Array.isArray(msg.suggestions)) {
            const item: ChatItem = { kind: "suggestions", id: msg.id, query: String(msg.query || ""), suggestions: msg.suggestions.map((value: any) => String(value)) };
            setItems((prev) => {
              const existing = prev.findIndex((entry) => entry.kind === "suggestions" && entry.id === item.id);
              if (existing < 0) return [...prev, item];
              return prev.map((entry, index) => (index === existing ? item : entry));
            });
          }
          break;
        case "approval_request":
          push({ kind: "approval", id: msg.id, name: msg.name, args: msg.args, preview: msg.preview, requiresPassword: msg.requiresPassword === true });
          break;
        case "extra_dirs":
          setExtraDirs(msg.dirs);
          break;

        case "reasoning_effort":
          setReasoningEffortState(msg.effort);
          break;

        case "assistant_reasoning":
          if (!reasoningStart.current) reasoningStart.current = Date.now();
          setReasoning((prev) => prev + msg.text);
          break;

        case "error":
          if (localConnectionRef.current && /session not found/i.test(String(msg.message || ""))) {
            localStorage.removeItem("cf-active-session");
            localStorage.removeItem("cf-active-workspace");
          }
          setLastError(msg.message);
          push({ kind: "error", text: msg.message });
          break;
      }
      };
    };

    connect();

    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [push, updateTool]);

  const send = useCallback((msg: Record<string, any>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
      return true;
    }
    if (msg.type === "user_message" || msg.type === "load_session" || msg.type === "new_session") {
      pendingOutbound.current.push(msg);
      return false;
    }
    return false;
  }, []);

  const submit = useCallback(
    (
      text: string,
      images?: AttachedImage[],
      mode: "assistant" | "build" = "assistant",
      documents?: AttachedDocument[],
      targetWorkspace?: Exclude<AgentWorkspace, "legacy">,
      newWorkspaceSession = false,
    ) => {
      if ((!text.trim() && !images?.length && !documents?.length) || running || sessionLoading) return;
      const mid = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const attachments = [
        ...(images || []).map((image) => ({
          name: image.name,
          kind: "image" as const,
          mediaType: image.media_type,
          dataUrl: `data:${image.media_type};base64,${image.data}`,
          size: image.size,
        })),
        ...(documents || []).map((file) => {
          const isVideo = file.kind === "video";
          const isPdf = file.kind === "pdf";
          const mediaType = isPdf ? "application/pdf" : isVideo ? (file.name.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4") : "text/plain";
          // Only keep dataUrl for video preview (needed for playback). PDFs/txt show as cards.
          const dataUrl = isVideo && file.data ? `data:${mediaType};base64,${file.data}` : undefined;
          return {
            name: file.name,
            kind: (isVideo ? "video" : isPdf ? "pdf" : file.kind === "text" ? "text" : "file") as "video" | "pdf" | "text" | "file",
            mediaType,
            dataUrl,
            size: file.size,
          };
        }),
      ];
      const displayText = text.trim() || (attachments.length ? "Please review the attached file(s)." : "");
      push({ kind: "user", text: displayText, id: mid, attachments });
      const sent = send({
        type: "user_message",
        text,
        images: images?.map((i) => ({ media_type: i.media_type, data: i.data })),
        clientId: mid,
        mode,
        workspace: targetWorkspace || workspace,
        newWorkspaceSession,
        documents: documents?.map(({ name, data, kind }) => ({ name, data, kind })),
      });
      if (!sent) push({ kind: "system", text: "Connection interrupted. Your message is queued and will send automatically when Spyro reconnects." });
    },
    [running, sessionLoading, push, send, workspace],
  );

  const approve = useCallback(
    (id: string, approved: boolean, sudoPassword?: string) => {
      send({ type: "approval_response", id, approved, ...(sudoPassword !== undefined ? { sudoPassword } : {}) });
      setItems((prev) => prev.filter((it) => !(it.kind === "approval" && it.id === id)));
    },
    [send],
  );

  const cancel = useCallback(() => send({ type: "cancel" }), [send]);

  const setReasoningEffort = useCallback(
    (effort: "auto" | "low" | "medium" | "high") => {
      setReasoningEffortState(effort);
      send({ type: "set_reasoning_effort", effort });
    },
    [send],
  );

  const addDir = useCallback((path: string) => send({ type: "add_dir", path }), [send]);
  const getContext = useCallback(() => send({ type: "get_context" }), [send]);
  const listHooks = useCallback(() => send({ type: "hooks_list" }), [send]);
  const listMcp = useCallback(() => send({ type: "mcp_list" }), [send]);
  const reloadMcp = useCallback(() => send({ type: "mcp_reload" }), [send]);
  const refreshStatusLine = useCallback(() => send({ type: "get_statusline" }), [send]);
  const updateStatusLine = useCallback(
    (command: string) => send({ type: "set_statusline", command }),
    [send],
  );
  /** Start a command in a real shell and stream its output back. */
  const shellStart = useCallback(
    (command: string, cwd: string, terminalId: string, sudoPassword?: string) =>
      send({ type: "shell_start", command, cwd, terminalId, ...(sudoPassword !== undefined ? { sudoPassword } : {}) }),
    [send],
  );
  const shellKill = useCallback(
    (id: string, signal?: "SIGINT" | "SIGKILL" | "SIGTERM") => send({ type: "shell_kill", id, signal }),
    [send],
  );
  const shellInput = useCallback(
    (id: string, input: string) => send({ type: "shell_input", id, input }),
    [send],
  );
  const ptyStart = useCallback(
    (id: string, cwd?: string, cols?: number, rows?: number) => send({ type: "pty_start", id, cwd, cols, rows }),
    [send],
  );
  const ptyInput = useCallback((id: string, input: string) => send({ type: "pty_input", id, input }), [send]);
  const ptyResize = useCallback((id: string, cols: number, rows: number) => send({ type: "pty_resize", id, cols, rows }), [send]);
  const ptyKill = useCallback((id: string) => send({ type: "pty_kill", id }), [send]);
  const ptyList = useCallback(() => send({ type: "pty_list" }), [send]);
  const registerPty = useCallback((id: string, handlers: { write: (d: string) => void; reset: () => void; onExit?: (code: number | null) => void }) => {
    ptyHandlersRef.current[id] = handlers;
  }, []);

  /** Park/restore the other surface's conversation (chat <-> ide). */
  const swapSurface = useCallback((surface: Exclude<AgentWorkspace, "legacy">) => {
    if (workspace === surface) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        workspaceWaiters.current.delete(surface);
        reject(new Error(`Timed out switching to ${surface}.`));
      }, 15_000);
      workspaceWaiters.current.set(surface, () => { clearTimeout(timer); resolve(); });
      send({ type: "swap_surface", surface });
    });
  }, [send, workspace]);
  const removeDir = useCallback((path: string) => send({ type: "remove_dir", path }), [send]);

  const setPermissionMode = useCallback(
    (mode: "default" | "acceptEdits" | "plan" | "bypass") => {
      setPermissionModeState(mode);
      send({ type: "set_permission_mode", mode });
    },
    [send],
  );

  /** Edit an earlier message: server truncates history and re-runs from there. */
  const editMessage = useCallback(
    (messageId: string, text: string) => {
      setItems((prev) => {
        const i = prev.findIndex((it) => it.kind === "user" && it.id === messageId);
        if (i === -1) return prev;
        return [...prev.slice(0, i), { kind: "user", text, id: messageId, edited: true }];
      });
      send({ type: "edit_message", messageId, text });
    },
    [send],
  );
  const reset = useCallback(() => {
    send({ type: "reset" });
    setItems([]);
    setTodos([]);
    setUsage({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
          setCost(0);
    seenToolIds.current.clear();
  }, [send]);

  const forceCompact = useCallback(() => send({ type: "force_compact" }), [send]);

  const setWorkspaceCwd = useCallback(
    (path: string) => {
      send({ type: "set_cwd", path });
    },
    [send],
  );

  const pushSystem = useCallback((text: string) => {
    setItems((prev) => [...prev, { kind: "system", text }]);
  }, []);

  const setModelConfig = useCallback(
    (cfg: ModelConfig) => {
      send({ type: "set_model", model: cfg });
    },
    [send],
  );

  const toggleAutoApprove = useCallback(
    (value: boolean) => {
      setAutoApprove(value);
      send({ type: "set_auto_approve", value });
    },
    [send],
  );

  const listSessions = useCallback(() => send({ type: "list_sessions" }), [send]);

  const newSession = useCallback(async (targetWorkspace?: Exclude<AgentWorkspace, "legacy">, preserveCwd = false) => {
    setItems([]);
    setTodos([]);
    setUsage({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
          setCost(0);
    seenToolIds.current.clear();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        sessionWaiter.current = null;
        reject(new Error("Timed out creating the new session."));
      }, 15_000);
      sessionWaiter.current = () => { clearTimeout(timer); resolve(); };
      send({ type: "new_session", ...(targetWorkspace ? { workspace: targetWorkspace } : {}), ...(preserveCwd ? { preserveCwd: true } : {}) });
    });
  }, [send]);

  const loadSession = useCallback(
    (id: string) => {
      setSessionLoading(true);
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          sessionWaiter.current = null;
          setSessionLoading(false);
          reject(new Error("Timed out loading the selected chat."));
        }, 20_000);
        sessionWaiter.current = () => { clearTimeout(timer); resolve(); };
        if (!send({ type: "load_session", id })) {
          push({ kind: "system", text: "Connection interrupted. Your chat switch is queued and will continue when Spyro reconnects." });
        }
      });
    },
    [send, push],
  );

  const deleteSession = useCallback(
    (id: string) => {
      send({ type: "delete_session", id });
    },
    [send],
  );

  const setPermissions = useCallback(
    (rules: PermissionRules) => {
      setPermissionsState(rules);
      send({ type: "set_permissions", permissions: rules });
    },
    [send],
  );

  const killShell = useCallback(
    (id: string) => {
      send({ type: "kill_shell", id });
    },
    [send],
  );

  const answer = useCallback(
    (id: string, answers: UserQuestionAnswer[]) => {
      send({ type: "ask_response", id, answers });
      setItems((prev) =>
        prev.map((it) =>
          it.kind === "ask" && it.id === id
            ? { kind: "user", text: formatAskAnswers(answers) }
            : it,
        ),
      );
    },
    [send],
  );

  const runCommand = useCallback(
    (name: string, args: string) => {
      const raw = "/" + name + (args ? " " + args : "");
      push({ kind: "user", text: raw });
      send({ type: "run_command", name, args });
    },
    [send, push],
  );

  const pluginList = useCallback(() => send({ type: "plugin_list" }), [send]);
  const pluginAddMarketplace = useCallback(
    (repo: string) => send({ type: "plugin_add_marketplace", repo }),
    [send],
  );
  const pluginRemoveMarketplace = useCallback(
    (name: string) => send({ type: "plugin_remove_marketplace", name }),
    [send],
  );
  const pluginInstall = useCallback(
    (name: string, marketplace?: string) => send({ type: "plugin_install", name, marketplace }),
    [send],
  );
  const pluginUninstall = useCallback(
    (name: string) => send({ type: "plugin_uninstall", name }),
    [send],
  );
  const pluginToggle = useCallback(
    (name: string, enabled: boolean) => send({ type: "plugin_toggle", name, enabled }),
    [send],
  );
  const pluginUpdate = useCallback(
    (name?: string) => send({ type: "plugin_update", name }),
    [send],
  );

  const togglePlanMode = useCallback(
    (enabled: boolean) => {
      setPlanMode(enabled);
      send({ type: "set_plan_mode", enabled });
    },
    [send],
  );

  const mcpOauthStatus = useCallback(() => send({ type: "mcp_oauth_status" }), [send]);
  const mcpOauthStart = useCallback((server: string) => send({ type: "mcp_oauth_start", server }), [send]);
  const mcpOauthSubmit = useCallback(
    (server: string, code: string) => send({ type: "mcp_oauth_callback", server, code }),
    [send],
  );
  const mcpOauthDisconnect = useCallback(
    (server: string) => send({ type: "mcp_oauth_disconnect", server }),
    [send],
  );

  const listCheckpoints = useCallback(() => send({ type: "checkpoint_list" }), [send]);
  const rewindCheckpoint = useCallback(
    (id: string) => send({ type: "checkpoint_rewind", id }),
    [send],
  );
  const setActiveOutputStyle = useCallback(
    (name: string) => send({ type: "set_output_style", name }),
    [send],
  );

  return {
    connected,
    sessionLoading,
    fsTick,
    fsChange,
    running,
    items,
    model,
    presets,
    apiKeys,
    autoApprove,
    cwd,
    plugins,
    lastError,
    todos,
    tasks,
    crons,
    skills,
    compactNote,
    subagent,
    dismissSubagent: () => setSubagent(null),
    sessions,
    currentSessionId,
    workspace,
    permissions,
    usage,
    cost,
    shells,
    extraDirs,
    addDir,
    getContext,
    listHooks,
    listMcp,
    refreshStatusLine,
    updateStatusLine,
    removeDir,
    swapSurface,
    shellStart,
    shellKill,
    shellInput,
    shellOutput,
    shellRunning,
    shellCwd,
    ptyStart,
    ptyInput,
    ptyResize,
    ptyKill,
    ptyList,
    registerPty,
    ptyExits,
    ptySessions,
    reasoning,
    reasoningEffort,
    setReasoningEffort,
    clearReasoning: () => setReasoning(""),
    commands,
    agents,
    permissionMode,
    setPermissionMode,
    editMessage,
    providers,
    freeProviders,
    needsSetup,
    marketplaces,
    installedPlugins,
    submit,
    approve,
    answer,
    runCommand,
    cancel,
    reset,
    forceCompact,
    pushSystem,
    setCwd,
    setWorkspaceCwd,
    setModelConfig,
    toggleAutoApprove,
    listSessions,
    newSession,
    loadSession,
    deleteSession,
    setPermissions,
    killShell,
    pluginList,
    pluginAddMarketplace,
    pluginRemoveMarketplace,
    pluginInstall,
    pluginUninstall,
    pluginToggle,
    pluginUpdate,
    planMode,
    togglePlanMode,
    team,
    mcpOauthServers,
    mcpOauthUrl,
    mcpOauthStatus,
    mcpOauthStart,
    mcpOauthSubmit,
    mcpOauthDisconnect,
    checkpoints,
    listCheckpoints,
    rewindCheckpoint,
    outputStyles,
    outputStyle,
    contextInfo,
    hooks,
    mcpServers,
    mcpTools,
    reloadMcp,
    statusLine,
    statusLineCommand,
    statusLineError,
    setActiveOutputStyle,
    collab,
    collabCreateRoom: () => send({ type: "collab_create_room" }),
    collabCloseRoom: () => send({ type: "collab_close_room" }),
    collabSetReadOnly: (value: boolean) => send({ type: "collab_set_readonly", value }),
    collabSetRole: (id: string, role: "editor" | "viewer") => send({ type: "collab_set_role", id, role }),
    collabRename: (id: string, name: string) => send({ type: "collab_rename", id, name }),
  };
}
