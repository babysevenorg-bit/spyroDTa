import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ChatMessage, ContentPart } from "../types.js";
import type { Todo } from "../todos.js";

export type MaxConversationStatus = "idle" | "running" | "waiting_for_input" | "paused";

export interface MaxGoalState {
  objective: string;
  max_iterations: number;
  iteration: number;
  active: boolean;
  status: "running" | "complete" | "capped" | "interrupted";
  verdict: { score: number; complete: boolean; missing: string } | null;
}

export interface MaxConversationEvent {
  id: string;
  timestamp: string;
  kind: string;
  [key: string]: unknown;
}

export interface MaxConversationRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  status: MaxConversationStatus;
  /** Product owner namespace to prevent Main/Max project collisions. */
  owner: "spyro-max";
  projectId?: string;
  /** Per-conversation model selection; credentials remain in the global config. */
  llm?: { provider: string; model: string };
  messages: ChatMessage[];
  summary: string;
  todos: Todo[];
  tags?: Record<string, string>;
  forkedFromConversationId?: string;
  forkedFromEventId?: string;
  confirmationPolicy?: Record<string, unknown>;
  goal?: MaxGoalState;
  pendingMessages?: Array<string | ContentPart[]>;
  stats?: { usage_to_metrics: Record<string, Record<string, any>> };
  events: Array<{ seq: number; event: MaxConversationEvent }>;
}

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Durable local storage for the Node-backed Max conversation adapter. */
export class MaxConversationStore {
  private readonly directory: string;
  private readonly listeners = new Map<string, Set<(event: MaxConversationEvent, seq: number) => void>>();

  constructor(directory = join(homedir(), ".claude-free", "max-conversations")) {
    this.directory = directory;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
  }

  private fileFor(id: string): string {
    if (!CONVERSATION_ID.test(id)) throw new Error("Invalid conversation id.");
    return join(this.directory, `${id}.json`);
  }

  create(cwd: string, title = "New conversation", tags: Record<string, string> = {}): MaxConversationRecord {
    const now = Date.now();
    const projectId = randomUUID();
    const record: MaxConversationRecord = {
      id: randomUUID(),
      title,
      createdAt: now,
      updatedAt: now,
      cwd,
      status: "idle",
      owner: "spyro-max",
      projectId,
      messages: [],
      summary: "",
      todos: [],
      tags: { owner: "spyro-max", product: "max", ...tags },
      events: [],
    };
    this.save(record);
    return record;
  }

  get(id: string): MaxConversationRecord | undefined {
    try {
      const raw = JSON.parse(readFileSync(this.fileFor(id), "utf8")) as MaxConversationRecord;
      if (raw.id !== id || !Array.isArray(raw.events) || !Array.isArray(raw.messages)) return undefined;
      // Backward compat: older Max records had no owner/projectId.
      if (!raw.owner) raw.owner = "spyro-max";
      if (!raw.projectId) raw.projectId = raw.id;
      if (!raw.tags) raw.tags = { owner: "spyro-max", product: "max" };
      return raw;
    } catch {
      return undefined;
    }
  }

  list(options: { limit?: number; offset?: number; pageId?: string; query?: string; status?: string; tags?: string[]; sortOrder?: string } = {}): MaxConversationRecord[] {
    const records = this.listAll();
    const query = options.query?.trim().toLocaleLowerCase();
    const status = options.status?.toLocaleLowerCase();
    const tags = options.tags?.filter(Boolean) || [];
    const filtered = records
      .filter((record) => !query || record.title.toLocaleLowerCase().includes(query))
      .filter((record) => !status || (record.status === "waiting_for_input" ? "waiting_for_confirmation" : record.status) === status)
      .filter((record) => tags.length === 0 || tags.some((tag) => record.tags?.[tag] === "true" || Object.values(record.tags || {}).includes(tag)))
      .sort((a, b) => {
        const created = options.sortOrder?.startsWith("CREATED_AT");
        const direction = options.sortOrder?.endsWith("_DESC") || !options.sortOrder ? -1 : 1;
        const primary = direction * ((created ? a.createdAt : a.updatedAt) - (created ? b.createdAt : b.updatedAt));
        return primary || a.id.localeCompare(b.id);
      });
    const pageOffset = Number(options.pageId);
    const offset = Math.max(0, Math.floor(options.offset ?? (Number.isFinite(pageOffset) ? pageOffset : 0)));
    const limit = Math.min(200, Math.max(1, Math.floor(options.limit || 50)));
    return filtered.slice(offset, offset + limit);
  }

  listAll(): MaxConversationRecord[] {
    const records: MaxConversationRecord[] = [];
    for (const name of readdirSafe(this.directory)) {
      if (!name.endsWith(".json")) continue;
      const record = this.get(name.slice(0, -5));
      if (record) records.push(record);
    }
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  count(options: { status?: string; tags?: string[] } = {}): number {
    const status = options.status?.toLocaleLowerCase();
    const tags = options.tags?.filter(Boolean) || [];
    return this.listAll().filter((record) =>
      (!status || (record.status === "waiting_for_input" ? "waiting_for_confirmation" : record.status) === status) &&
      (tags.length === 0 || tags.some((tag) => record.tags?.[tag] === "true" || Object.values(record.tags || {}).includes(tag))),
    ).length;
  }

  save(record: MaxConversationRecord): void {
    const path = this.fileFor(record.id);
    record.updatedAt = Date.now();
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 });
    renameSync(temporary, path);
  }

  update(id: string, changes: { title?: string; tags?: Record<string, string> }): MaxConversationRecord | undefined {
    const record = this.get(id);
    if (!record) return undefined;
    if (changes.title !== undefined) record.title = changes.title;
    if (changes.tags !== undefined) record.tags = changes.tags;
    this.save(record);
    return record;
  }

  fork(id: string, options: { id?: string; title?: string; tags?: Record<string, string>; resetMetrics?: boolean } = {}): MaxConversationRecord | undefined {
    const source = this.get(id);
    if (!source) return undefined;
    const now = Date.now();
    const fork: MaxConversationRecord = {
      ...source,
      id: options.id || randomUUID(),
      title: options.title || `Fork of ${source.title}`,
      createdAt: now,
      updatedAt: now,
      status: "idle",
      messages: source.messages.map((message) => structuredClone(message)),
      events: source.events.map((entry) => structuredClone(entry)),
      todos: source.todos.map((todo) => structuredClone(todo)),
      tags: options.tags ? { ...options.tags } : { ...source.tags },
      forkedFromConversationId: source.id,
      forkedFromEventId: source.events.at(-1)?.event.id,
    };
    delete fork.pendingMessages;
    if (options.resetMetrics) delete fork.stats;
    this.save(fork);
    return fork;
  }

  appendEvent(id: string, event: MaxConversationEvent): number {
    const record = this.get(id);
    if (!record) throw new Error("Conversation not found.");
    const seq = (record.events.at(-1)?.seq || 0) + 1;
    record.events.push({ seq, event });
    this.save(record);
    for (const listener of this.listeners.get(id) || []) listener(event, seq);
    return seq;
  }

  events(id: string, afterSeq = 0): Array<{ seq: number; event: MaxConversationEvent }> {
    const record = this.get(id);
    if (!record) throw new Error("Conversation not found.");
    return record.events.filter(({ seq }) => seq > Math.max(0, afterSeq));
  }

  subscribe(id: string, listener: (event: MaxConversationEvent, seq: number) => void): () => void {
    const listeners = this.listeners.get(id) || new Set();
    listeners.add(listener);
    this.listeners.set(id, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(id);
    };
  }

  delete(id: string): boolean {
    const path = this.fileFor(id);
    if (!existsSync(path)) return false;
    unlinkSync(path);
    this.listeners.delete(id);
    return true;
  }
}

function readdirSafe(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}
