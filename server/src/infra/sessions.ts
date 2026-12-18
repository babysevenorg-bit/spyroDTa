import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import type { ChatMessage } from "../types.js";
import type { Todo } from "../todos.js";

export interface DiffStats {
  added: number;
  removed: number;
}

export type SessionStatus = "idle" | "running" | "needs_input";
export type SessionWorkspace = "ask" | "build" | "ide" | "legacy";

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  messageCount: number;
  /** Missing workspace values belong to the legacy bucket until explicitly moved. */
  workspace?: SessionWorkspace;
  /** Live status for the current session; "idle" for others. */
  status?: SessionStatus;
  /** Cumulative line additions/removals across the session's edits. */
  diffStats?: DiffStats;
}

export interface SessionState {
  messages: ChatMessage[];
  summary: string;
  todos: Todo[];
  diffStats?: DiffStats;
}

export interface SessionData extends SessionMeta, SessionState {}

const MAX_SESSIONS = 200;

function sessionWorkspace(value: unknown): SessionWorkspace {
  return value === "ask" || value === "build" || value === "ide" ? value : "legacy";
}

/** Persists agent conversations under ~/.claude-free/sessions/<id>.json. */
export class SessionStore {
  private dir: string;
  private activeFile: string;
  private lastPrunedAt = 0;

  constructor(dir = join(homedir(), ".claude-free", "sessions")) {
    this.dir = dir;
    this.activeFile = join(this.dir, "active.json");
    try {
      if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    } catch {
      // ignore
    }
  }

  private pathFor(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  create(cwd: string, workspace: Exclude<SessionWorkspace, "legacy"> = "ask"): SessionData {
    const now = Date.now();
    const session: SessionData = {
      id: `sess_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      title: "New session",
      createdAt: now,
      updatedAt: now,
      cwd,
      messageCount: 0,
      workspace,
      messages: [],
      summary: "",
      todos: [],
      diffStats: { added: 0, removed: 0 },
    };
    this.save(session);
    return session;
  }

  save(session: SessionData, persistEmpty = false): void {
    session.messageCount = session.messages.length;
    session.updatedAt = Date.now();
    // Don't persist a session until something was actually said in it —
    // otherwise every app launch leaves a stray empty session on disk.
    if (session.messages.length === 0 && !persistEmpty) return;
    if (!session.title || session.title === "New session") {
      session.title = deriveTitle(session.messages) || "New session";
    }
    try {
      const tmp = this.pathFor(session.id) + ".tmp";
      writeFileSync(tmp, JSON.stringify(session), "utf8");
      renameSync(tmp, this.pathFor(session.id));
      this.markActive(session);
    } catch {
      // ignore write failures (read-only fs, etc.)
    }
    if (Date.now() - this.lastPrunedAt > 60_000) {
      this.lastPrunedAt = Date.now();
      this.prune();
    }
  }

  /** Persist an intentionally empty session too, so refresh keeps its project folder. */
  activate(session: SessionData): void {
    this.save(session, true);
  }

  /** Last selected session per surface, plus the last active surface. */
  active(workspace: Exclude<SessionWorkspace, "legacy">): SessionData | undefined {
    try {
      const raw = JSON.parse(readFileSync(this.activeFile, "utf8"));
      const id = raw?.workspaces?.[workspace]?.id;
      return typeof id === "string" ? this.load(id) : undefined;
    } catch {
      return undefined;
    }
  }

  private markActive(session: SessionData): void {
    const workspace = sessionWorkspace(session.workspace);
    if (workspace === "legacy") return;
    let raw: any = { workspaces: {} };
    try { raw = JSON.parse(readFileSync(this.activeFile, "utf8")); } catch {}
    raw.workspaces ||= {};
    raw.lastWorkspace = workspace;
    raw.workspaces[workspace] = { id: session.id, cwd: session.cwd };
    try {
      const tmp = `${this.activeFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(raw), { mode: 0o600 });
      renameSync(tmp, this.activeFile);
    } catch {
      // The session itself is still safely saved if the active pointer cannot be updated.
    }
  }

  activeWorkspace(): Exclude<SessionWorkspace, "legacy"> | undefined {
    try {
      const value = JSON.parse(readFileSync(this.activeFile, "utf8"))?.lastWorkspace;
      return value === "ask" || value === "build" || value === "ide" ? value : undefined;
    } catch {
      return undefined;
    }
  }

  restoreLast(): { workspace: Exclude<SessionWorkspace, "legacy">; session: SessionData } | undefined {
    const preferred = this.activeWorkspace();
    const candidates: Exclude<SessionWorkspace, "legacy">[] = preferred
      ? [preferred, ...(["ask", "build", "ide"] as const).filter((value) => value !== preferred)]
      : ["ask", "build", "ide"];
    for (const workspace of candidates) {
      const session = this.active(workspace);
      if (session) return { workspace, session };
    }
    // Older Spyro releases did not keep an active-session pointer. Resume the
    // most recently updated non-empty conversation once, then future saves
    // keep an explicit pointer.
    const mostRecent = this.list().find((item) => item.messageCount > 0);
    const session = mostRecent ? this.load(mostRecent.id) : undefined;
    if (session) {
      // Sessions saved before workspace labels existed belong to the original
      // Ask surface. Keep their transcript available instead of abandoning it.
      if (session.workspace === "legacy") session.workspace = "ask";
      return { workspace: session.workspace || "ask", session };
    }
    return undefined;
  }

  load(id: string): SessionData | undefined {
    const p = this.pathFor(id);
    if (!existsSync(p)) return undefined;
    try {
      const data = JSON.parse(readFileSync(p, "utf8")) as SessionData;
      if (!data.id) return undefined;
      return {
        ...data,
        workspace: sessionWorkspace(data.workspace),
        messages: data.messages || [],
        summary: data.summary || "",
        todos: data.todos || [],
      };
    } catch {
      return undefined;
    }
  }

  list(): SessionMeta[] {
    if (!existsSync(this.dir)) return [];
    const out: SessionMeta[] = [];
    for (const name of readdirSync(this.dir)) {
      if (name === "active.json" || !name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      try {
        const data = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as SessionData;
        out.push({
          id: data.id || id,
          title: data.title || "Untitled",
          createdAt: data.createdAt || 0,
          updatedAt: data.updatedAt || 0,
          cwd: data.cwd || "",
          messageCount: data.messageCount ?? (data.messages?.length || 0),
          workspace: sessionWorkspace(data.workspace),
          diffStats: data.diffStats || { added: 0, removed: 0 },
        });
      } catch {
        // skip corrupt files
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  delete(id: string): boolean {
    const p = this.pathFor(id);
    if (!existsSync(p)) return false;
    try {
      unlinkSync(p);
      return true;
    } catch {
      return false;
    }
  }

  /** Keep the newest MAX_SESSIONS; remove the oldest extras. */
  private prune(): void {
    const all = this.list();
    if (all.length <= MAX_SESSIONS) return;
    for (const s of all.slice(MAX_SESSIONS)) this.delete(s.id);
  }
}

function deriveTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user" && typeof m.content === "string");
  if (!first || typeof first.content !== "string") return "";
  const text = first.content.replace(/\s+/g, " ").trim();
  return text.length > 60 ? text.slice(0, 57) + "…" : text;
}
