export interface ModelConfig {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
}

export interface Todo {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
}

export interface WebImageResult {
  imageUrl: string;
  thumbnailUrl: string;
  title: string;
  sourceUrl: string;
  description?: string;
}

export interface VideoResult {
  videoId: string;
  title: string;
  channel: string;
  url: string;
  thumbnailUrl: string;
  description?: string;
}

export type TaskStatus = "pending" | "in_progress" | "completed" | "failed" | "cancelled";

export interface Task {
  id: string;
  subject: string;
  description?: string;
  status: TaskStatus;
  owner?: string;
  result?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CronJob {
  id: string;
  schedule: string;
  prompt: string;
  createdAt: number;
  nextRun: number;
  runCount: number;
}

export interface SkillInfo {
  name: string;
  description: string;
}

export interface CommandInfo {
  name: string;
  description: string;
  argumentHint?: string;
}

export interface AgentInfo {
  name: string;
  description: string;
  title?: string;
  traits?: string[];
  avatar?: string;
  beta?: boolean;
  tools?: string[];
  model?: string;
}

export interface SubagentActivity {
  id: string;
  name: string;
  description: string;
  text: string;
  status: "working" | "complete" | "error" | "cancelled";
  activity?: { tool: string; detail?: string; status: "running" | "done" };
  workspaceDir?: string;
  sourceDir?: string;
}

export interface UserQuestionOption {
  label: string;
  description?: string;
}

export interface UserQuestion {
  question: string;
  header?: string;
  options?: UserQuestionOption[];
  multiple?: boolean;
}

export interface UserQuestionAnswer {
  header?: string;
  question: string;
  answers: string[];
}

export interface MarketplacePluginEntry {
  name: string;
  source?: string;
  description?: string;
  version?: string;
}

export interface MarketplaceInfo {
  name: string;
  repo: string;
  path: string;
  description?: string;
  plugins: MarketplacePluginEntry[];
}

export interface PluginComponents {
  commands?: string;
  agents?: string;
  skills?: string;
  hooks?: string;
  mcp?: string;
}

export interface InstalledPlugin {
  name: string;
  path: string;
  version?: string;
  description?: string;
  marketplace?: string;
  enabled: boolean;
  components: PluginComponents;
}

export type NotifyLevel = "info" | "success" | "warning" | "error";

export interface ChatAttachment {
  name: string;
  kind: "image" | "video" | "pdf" | "text" | "file";
  mediaType?: string;
  /** data URL for inline preview (images / small videos). */
  dataUrl?: string;
  size?: number;
}

export type ChatItem =
  | { kind: "user"; text: string; id?: string; edited?: boolean; attachments?: ChatAttachment[] }
  | {
      kind: "assistant";
      text: string;
      usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
      cost?: number;
      /** Chain-of-thought for this turn, with how long it took. */
      reasoning?: string;
      reasoningMs?: number;
    }
  | { kind: "system"; text: string }
  | { kind: "artifact"; path: string; name: string; mime: string; size: number }
  | { kind: "images"; id: string; query: string; images: WebImageResult[] }
  | { kind: "videos"; id: string; query: string; videos: VideoResult[] }
  | { kind: "suggestions"; id: string; query: string; suggestions: string[] }
  | {
      kind: "tool";
      id: string;
      name: string;
      args: Record<string, any>;
      result?: string;
      status: "running" | "done" | "denied";
      progress?: string;
      diff?: string;
      images?: WebImageResult[];
      videos?: VideoResult[];
    }
  | { kind: "error"; text: string }
  | { kind: "notification"; title: string; body?: string; level: NotifyLevel }
  | { kind: "plan"; plan: string }
  | {
      kind: "approval";
      id: string;
      name: string;
      args: Record<string, any>;
      preview?: string;
      requiresPassword?: boolean;
    }
  | {
      kind: "ask";
      id: string;
      questions: UserQuestion[];
    }
  | {
      kind: "team";
      id: string;
      phase: "working" | "complete" | "error" | "cancelled";
      stage: "planning" | "discussion" | "building" | "verifying" | "complete" | "error" | "cancelled";
      members: {
        name: string;
        focus?: string;
        status: "queued" | "running" | "done" | "error" | "cancelled";
        round?: string;
        output: string;
        activity?: { tool: string; detail?: string; status: "running" | "done" };
      }[];
      discussion: { id: string; author: string; topic: string; body: string }[];
    };

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  cwd: string;
  workspace?: AgentWorkspace;
  status?: "idle" | "running" | "needs_input";
  diffStats?: { added: number; removed: number };
}

export type AgentWorkspace = "ask" | "build" | "ide" | "legacy";

export interface UsageInfo {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ContextInfo {
  messages: number;
  chars: number;
  budgetChars: number;
  summaryChars: number;
  compacted: boolean;
}

export interface HookDefInfo {
  matcher?: string;
  command: string;
  timeout?: number;
}

export type HooksInfo = Partial<Record<string, HookDefInfo[]>>;

export interface McpServerInfo {
  name: string;
  transport: "stdio" | "sse" | "http";
  command?: string;
  url?: string;
  connected: boolean;
  tools: number;
  error?: string;
}

export interface McpToolInfo {
  name: string;
  server: string;
  description?: string;
}

export interface ShellInfo {
  id: string;
  command: string;
  cwd: string;
  done: boolean;
  exitCode: number | null;
  timedOut?: boolean;
  startedAt: number;
  lastOutputAt: number;
  finishedAt?: number;
  tail: string;
}

export interface PermissionRules {
  allow: string[];
  deny: string[];
  ask: string[];
}

export interface RemoteModel {
  id: string;
  name?: string;
  context?: number;
  free?: boolean;
}

export type ProviderHealth = "ok" | "needs-key" | "down";

export interface ProviderStatus {
  id: string;
  baseUrl: string;
  health: ProviderHealth;
  models?: number;
  latencyMs: number;
  error?: string;
}

export interface DetectedServer {
  id: string;
  label: string;
  provider: "ollama" | "openai-compatible";
  baseUrl: string;
  hint: string;
  reachable: boolean;
  models: RemoteModel[];
  error?: string;
}

export interface StoredMessage {
  role: string;
  content: string | null;
  name?: string;
  tool_calls?: { id: string; name: string; arguments: Record<string, any> }[];
}

export interface PlanModeState {
  enabled: boolean;
}

export interface Checkpoint {
  id: string;
  sessionId: string;
  createdAt: number;
  label: string;
  fileCount?: number;
  messageCount?: number;
}

export interface OutputStyleInfo {
  name: string;
  description: string;
}

export interface AttachedImage {
  media_type: string;
  data: string;
  name: string;
  size?: number;
}

export interface AttachedPdf {
  name: string;
  data: string;
  size: number;
}

export interface AttachedDocument extends AttachedPdf {
  kind: "pdf" | "docx" | "text" | "video";
}

export interface CollabMember {
  id: string;
  name: string;
  color: string;
  role: "owner" | "editor" | "viewer";
  local: boolean;
  file: string | null;
  line: number | null;
  joinedAt: number;
  lastSeen: number;
}

export interface CollabState {
  room: string | null;
  readOnly: boolean;
  members: CollabMember[];
  url: string | null;
  lan: string | null;
  port: number;
}
