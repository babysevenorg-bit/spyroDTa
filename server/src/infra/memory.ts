import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve, basename } from "node:path";
import { createHash } from "node:crypto";
import type { SessionData } from "./sessions.js";

export interface MemoryFile {
  path: string;
  content: string;
}

const MEMORY_NAMES = ["CLAUDE.md", "CLAUDE.local.md", "SPYRO.md", "SPYRO.local.md"];
const MAX_PROJECT_MEMORIES = 500;
const MAX_MEMORY_CHARS = 1400;

type ProjectMemory = {
  sessionId: string;
  projectKey: string;
  workspace: string;
  title: string;
  summary: string;
  updatedAt: number;
};

type ProjectMemoryFile = { version: 1; enabled: boolean; entries: ProjectMemory[] };

export type BrainFact = { id: string; scope: "global" | "project"; projectKey?: string; text: string; createdAt: number; updatedAt: number };
export type BrainProfile = { name?: string; role?: string; preferences?: string; notes?: string; updatedAt?: number };
type BrainFile = { version: 1; profile: BrainProfile; facts: BrainFact[] };

function plainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part: any) => part?.type === "text").map((part: any) => String(part.text || "")).join("\n");
}

function memorySafeText(value: string): string {
  return value
    .replace(/<private(?:\s[^>]*)?>[\s\S]*?(?:<\/private\s*>|$)/gi, " ")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g, "[redacted secret]")
    .replace(/\b(api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s,;"']{8,}/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .trim();
}

function projectRoot(cwd: string): string {
  const absolute = resolve(cwd);
  const parent = dirname(absolute);
  return basename(parent) === ".spyro-builds" ? dirname(parent) : absolute;
}

function queryTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().match(/[a-z0-9_+-]{2,}/g) || [])].filter((word) => !STOP_WORDS.has(word)).slice(0, 24);
}

const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "then", "please", "help", "make", "want", "can", "you", "use", "our", "project", "app", "build"]);

/**
 * Loads project + user memory files (CLAUDE.md, SPYRO.md) into the agent's context.
 * Search order: user-global memory, then each directory from an ancestor
 * boundary down to the working directory (closest last, so it takes precedence).
 */
export class MemoryLoader {
  private files: MemoryFile[] = [];
  private readonly projectMemoryPath = join(homedir(), ".claude-free", "memory", "project-memory.json");
  private readonly brainPath = join(homedir(), ".claude-free", "memory", "brain.json");
  private projectMemories: ProjectMemoryFile = { version: 1, enabled: true, entries: [] };
  private brain: BrainFile = { version: 1, profile: {}, facts: [] };
  private projectKey = "";
  private currentSessionId = "";
  private clearedSessions = new Set<string>();

  constructor() {
    this.readProjectMemories();
    this.readBrain();
  }

  private readProjectMemories(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.projectMemoryPath, "utf8")) as Partial<ProjectMemoryFile>;
      this.projectMemories = {
        version: 1,
        enabled: parsed.enabled !== false,
        entries: Array.isArray(parsed.entries) ? parsed.entries.filter((entry): entry is ProjectMemory =>
          !!entry && typeof entry.sessionId === "string" && typeof entry.projectKey === "string" && typeof entry.summary === "string",
        ).slice(-MAX_PROJECT_MEMORIES) : [],
      };
    } catch {
      this.projectMemories = { version: 1, enabled: true, entries: [] };
    }
  }

  private saveProjectMemories(): void {
    mkdirSync(dirname(this.projectMemoryPath), { recursive: true, mode: 0o700 });
    const temp = `${this.projectMemoryPath}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.projectMemories, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(temp, this.projectMemoryPath);
  }

  private readBrain(): void {
    try {
      const parsed = JSON.parse(readFileSync(this.brainPath, "utf8")) as Partial<BrainFile>;
      this.brain = {
        version: 1,
        profile: parsed.profile && typeof parsed.profile === "object" ? {
          name: typeof parsed.profile.name === "string" ? memorySafeText(parsed.profile.name).slice(0, 120) : undefined,
          role: typeof parsed.profile.role === "string" ? memorySafeText(parsed.profile.role).slice(0, 160) : undefined,
          preferences: typeof parsed.profile.preferences === "string" ? memorySafeText(parsed.profile.preferences).slice(0, 800) : undefined,
          notes: typeof parsed.profile.notes === "string" ? memorySafeText(parsed.profile.notes).slice(0, 1200) : undefined,
          updatedAt: typeof parsed.profile.updatedAt === "number" ? parsed.profile.updatedAt : undefined,
        } : {},
        facts: Array.isArray(parsed.facts) ? parsed.facts.filter((f): f is BrainFact => !!f && typeof f.text === "string").map((f): BrainFact => ({
          id: typeof f.id === "string" ? f.id : createHash("sha256").update(String(f.text)+String(f.createdAt||"")).digest("hex").slice(0,16),
          scope: f.scope === "project" ? "project" : "global",
          projectKey: typeof f.projectKey === "string" ? f.projectKey : undefined,
          text: memorySafeText(String(f.text)).slice(0, 500),
          createdAt: typeof f.createdAt === "number" ? f.createdAt : Date.now(),
          updatedAt: typeof f.updatedAt === "number" ? f.updatedAt : Date.now(),
        })).slice(-1000) : [],
      };
    } catch {
      this.brain = { version: 1, profile: {}, facts: [] };
    }
  }

  private saveBrain(): void {
    mkdirSync(dirname(this.brainPath), { recursive: true, mode: 0o700 });
    const temp = `${this.brainPath}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.brain, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(temp, this.brainPath);
  }

  getBrain() {
    return {
      profile: { ...this.brain.profile },
      facts: this.brain.facts.map((f) => ({ ...f })).slice(-200).reverse(),
      storage: this.brainPath,
    };
  }

  rememberFact(text: string, scope: "global" | "project" = "project"): BrainFact {
    const clean = memorySafeText(text).slice(0, 500);
    if (!clean) throw new Error("Memory text is required.");
    const now = Date.now();
    const fact: BrainFact = {
      id: createHash("sha256").update(clean + now + Math.random()).digest("hex").slice(0, 16),
      scope,
      projectKey: scope === "project" ? (this.projectKey || undefined) : undefined,
      text: clean,
      createdAt: now,
      updatedAt: now,
    };
    this.brain.facts = [...this.brain.facts.filter((f) => !(f.text.toLowerCase() === clean.toLowerCase() && f.scope === fact.scope && f.projectKey === fact.projectKey)), fact].slice(-1000);
    this.saveBrain();
    return fact;
  }

  forgetFact(id: string): boolean {
    const before = this.brain.facts.length;
    this.brain.facts = this.brain.facts.filter((f) => f.id !== id);
    if (this.brain.facts.length !== before) { this.saveBrain(); return true; }
    return false;
  }

  clearBrain(): void {
    this.brain = { version: 1, profile: {}, facts: [] };
    this.saveBrain();
  }

  updateProfile(patch: Partial<BrainProfile>): BrainProfile {
    const next: BrainProfile = { ...this.brain.profile };
    if (patch.name !== undefined) next.name = memorySafeText(String(patch.name)).slice(0, 120) || undefined;
    if (patch.role !== undefined) next.role = memorySafeText(String(patch.role)).slice(0, 160) || undefined;
    if (patch.preferences !== undefined) next.preferences = memorySafeText(String(patch.preferences)).slice(0, 800) || undefined;
    if (patch.notes !== undefined) next.notes = memorySafeText(String(patch.notes)).slice(0, 1200) || undefined;
    next.updatedAt = Date.now();
    this.brain.profile = next;
    this.saveBrain();
    return next;
  }

  setCurrentSession(sessionId: string): void {
    this.currentSessionId = sessionId;
  }

  setProject(cwd: string): void {
    this.projectKey = cwd ? createHash("sha256").update(projectRoot(cwd)).digest("hex").slice(0, 24) : "";
  }

  setEnabled(enabled: boolean): void {
    this.projectMemories.enabled = enabled;
    this.saveProjectMemories();
  }

  clear(): void {
    this.projectMemories.entries = [];
    if (this.currentSessionId) this.clearedSessions.add(this.currentSessionId);
    this.saveProjectMemories();
  }

  status(): { enabled: boolean; entries: number; projects: number; storage: "local" } {
    return {
      enabled: this.projectMemories.enabled,
      entries: this.projectMemories.entries.length,
      projects: new Set(this.projectMemories.entries.map((entry) => entry.projectKey)).size,
      storage: "local",
    };
  }

  search(query: string, limit = 10): Omit<ProjectMemory, "projectKey">[] {
    if (!this.projectKey) return [];
    const terms = queryTerms(query);
    if (!terms.length) return [];
    return this.projectMemories.entries
      .filter((entry) => entry.projectKey === this.projectKey)
      .map((entry) => {
        const haystack = `${entry.title} ${entry.summary}`.toLowerCase();
        const score = terms.reduce((total, term) => total + (haystack.includes(term) ? (entry.title.toLowerCase().includes(term) ? 2 : 1) : 0), 0);
        return { entry, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt)
      .slice(0, Math.max(1, Math.min(20, limit)))
      .map(({ entry }) => ({ sessionId: entry.sessionId, workspace: entry.workspace, title: entry.title, summary: entry.summary.slice(0, 360), updatedAt: entry.updatedAt }));
  }

  get(sessionId: string): Omit<ProjectMemory, "projectKey"> | undefined {
    if (!this.projectKey) return undefined;
    const entry = this.projectMemories.entries.find((item) => item.projectKey === this.projectKey && item.sessionId === sessionId);
    if (!entry) return undefined;
    return { sessionId: entry.sessionId, workspace: entry.workspace, title: entry.title, summary: entry.summary, updatedAt: entry.updatedAt };
  }

  captureSession(session: SessionData): void {
    if (!this.projectMemories.enabled || !session.id || this.clearedSessions.has(session.id) || !session.cwd || session.messages.length < 2) return;
    const userMessages = session.messages.filter((message) => message.role === "user").map((message) => memorySafeText(plainText(message.content))).filter(Boolean);
    const assistantMessages = session.messages.filter((message) => message.role === "assistant").map((message) => memorySafeText(plainText(message.content))).filter(Boolean);
    const latestUser = userMessages.at(-1) || "";
    const latestAssistant = assistantMessages.at(-1) || "";
    if (!latestUser || !latestAssistant) return;
    const savedSummary = memorySafeText(session.summary || "");
    const summary = (savedSummary || `User request: ${latestUser}\nOutcome: ${latestAssistant}`).slice(0, MAX_MEMORY_CHARS);
    if (summary.length < 40) return;
    const root = projectRoot(session.cwd);
    const entry: ProjectMemory = {
      sessionId: session.id,
      projectKey: createHash("sha256").update(root).digest("hex").slice(0, 24),
      workspace: String(session.workspace || "ask"),
      title: memorySafeText(session.title || latestUser).slice(0, 120),
      summary,
      updatedAt: session.updatedAt || Date.now(),
    };
    this.projectMemories.entries = [
      ...this.projectMemories.entries.filter((existing) => existing.sessionId !== entry.sessionId),
      entry,
    ].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_PROJECT_MEMORIES);
    try { this.saveProjectMemories(); } catch {}
  }

  async load(cwd: string): Promise<MemoryFile[]> {
    this.files = [];
    this.setProject(cwd);
    const seen = new Set<string>();

    const add = async (p: string) => {
      if (seen.has(p) || !existsSync(p)) return;
      seen.add(p);
      try {
        const content = (await readFile(p, "utf8")).trim();
        if (content) this.files.push({ path: p, content });
      } catch {
        // ignore unreadable files
      }
    };

    // 1. User-global memory (applies to every project).
    await add(join(homedir(), ".claude", "CLAUDE.md"));
    await add(join(homedir(), ".claude-free", "CLAUDE.md"));

    // 2. Project memory: walk up from cwd, stopping at home (or filesystem root
    //    if cwd is outside home), then add files root-most → cwd-most.
    const home = resolve(homedir());
    const chain: string[] = [];
    let dir = resolve(cwd);
    for (let i = 0; i < 64; i++) {
      chain.unshift(dir);
      const parent = dirname(dir);
      if (parent === dir) break;
      if (dir === home) break; // don't traverse above the home dir
      dir = parent;
    }
    for (const d of chain) {
      for (const name of MEMORY_NAMES) await add(join(d, name));
    }

    return this.list();
  }

  list(): MemoryFile[] {
    return this.files.map((f) => ({ ...f }));
  }

  /** Project notes plus a few locally stored, request-relevant past sessions. */
  combine(query = ""): string {
    const parts = this.files.map((f) => `## ${this.displayPath(f.path)}\n${f.content}`);
    const profile = this.brain.profile;
    const profileLines = [
      profile.name ? `- Name: ${profile.name}` : "",
      profile.role ? `- Role: ${profile.role}` : "",
      profile.preferences ? `- Preferences: ${profile.preferences}` : "",
      profile.notes ? `- Notes: ${profile.notes}` : "",
    ].filter(Boolean);
    const relevantFacts = this.brain.facts
      .filter((f) => f.scope === "global" || (f.scope === "project" && f.projectKey === this.projectKey))
      .slice(-12);
    if (profileLines.length || relevantFacts.length) {
      parts.push(`## Spyro Brain (local durable memory)\n${profileLines.join("\n")}${profileLines.length && relevantFacts.length ? "\n" : ""}${relevantFacts.length ? "Facts:\n" + relevantFacts.map((f) => `- [${f.scope}] ${f.text}`).join("\n") : ""}`);
    }
    if (this.projectMemories.enabled && this.projectKey && query.trim().length >= 3) {
      const terms = queryTerms(query);
      if (terms.length) {
        const matches = this.projectMemories.entries
          .filter((entry) => entry.projectKey === this.projectKey && entry.sessionId !== this.currentSessionId)
          .map((entry) => {
            const haystack = `${entry.title} ${entry.summary}`.toLowerCase();
            const score = terms.reduce((total, term) => total + (haystack.includes(term) ? (entry.title.toLowerCase().includes(term) ? 2 : 1) : 0), 0);
            return { entry, score };
          })
          .filter((item) => item.score >= Math.min(2, terms.length))
          .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt)
          .slice(0, 3);
        if (matches.length) {
          parts.push("## Relevant past project work (local memory)\nThese are short notes from earlier Spyro sessions. Verify them against the current files before relying on them.\n" + matches.map(({ entry }) => `- ${new Date(entry.updatedAt).toISOString().slice(0, 10)} · ${entry.workspace} · session ${entry.sessionId}\n  ${entry.title}: ${entry.summary.slice(0, 420)}`).join("\n"));
        }
      }
    }
    return parts.join("\n\n");
  }

  private displayPath(p: string): string {
    const home = homedir();
    if (p.startsWith(home + "/")) return "~" + p.slice(home.length);
    return p;
  }
}
