import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type TrainingCheck = { name: string; passed: boolean; detail?: string };
export type TrainingRun = {
  id: string;
  challengeId: string;
  agent: string;
  startedAt: string;
  durationMs: number;
  passed: boolean;
  checks: TrainingCheck[];
  output: string;
  workspace: string;
  lessons: string[];
  score: number;
  status?: "complete" | "cancelled";
};

export class TrainingDatabase {
  private db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
      INSERT INTO schema_version(version) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM schema_version);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        challenge_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        started_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        passed INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'complete',
        score REAL NOT NULL,
        output TEXT NOT NULL,
        workspace TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS runs_agent_challenge_date ON runs(agent, challenge_id, started_at);
      CREATE TABLE IF NOT EXISTS checks (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        name TEXT NOT NULL,
        passed INTEGER NOT NULL,
        detail TEXT,
        PRIMARY KEY(run_id, ordinal)
      );
      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
        agent TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS feedback_agent_date ON feedback(agent, created_at);
      CREATE TABLE IF NOT EXISTS skill_drafts (
        id TEXT PRIMARY KEY,
        agent TEXT NOT NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft', 'promoted')) DEFAULT 'draft',
        source_runs TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        promoted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS promoted_skill_sources (
        draft_id TEXT NOT NULL REFERENCES skill_drafts(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        PRIMARY KEY(draft_id, run_id)
      );
      CREATE TABLE IF NOT EXISTS revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        commit_hash TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const runColumns = this.db.prepare("PRAGMA table_info(runs)").all() as { name: string }[];
    if (!runColumns.some((column) => column.name === "status")) {
      this.db.exec("ALTER TABLE runs ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'");
    }
  }

  insertRun(run: TrainingRun): void {
    const insert = this.db.prepare("INSERT INTO runs(id, challenge_id, agent, started_at, duration_ms, passed, status, score, output, workspace) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const insertCheck = this.db.prepare("INSERT INTO checks(run_id, ordinal, name, passed, detail) VALUES (?, ?, ?, ?, ?)");
    const insertFeedback = this.db.prepare("INSERT INTO feedback(run_id, agent, note) VALUES (?, ?, ?)");
    const transaction = this.db.createSession();
    try {
      this.db.exec("BEGIN IMMEDIATE");
      insert.run(run.id, run.challengeId, run.agent, run.startedAt, run.durationMs, Number(run.passed), run.status || "complete", run.score, run.output, run.workspace);
      run.checks.forEach((check, index) => insertCheck.run(run.id, index, check.name, Number(check.passed), check.detail || null));
      run.lessons.forEach((lesson) => insertFeedback.run(run.id, run.agent, lesson));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      transaction.close();
    }
  }

  listRuns(): TrainingRun[] {
    const rows = this.db.prepare("SELECT * FROM runs ORDER BY started_at DESC LIMIT 250").all() as any[];
    return rows.map((row) => this.readRun(row));
  }

  countRuns(): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS count FROM runs").get() as any).count);
  }

  hasRun(id: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM runs WHERE id = ?").get(id));
  }

  run(id: string): TrainingRun | undefined {
    const row = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as any;
    return row ? this.readRun(row) : undefined;
  }

  private readRun(row: any): TrainingRun {
    const checks = this.db.prepare("SELECT name, passed, detail FROM checks WHERE run_id = ? ORDER BY ordinal").all(row.id) as any[];
    const lessons = this.db.prepare("SELECT note FROM feedback WHERE run_id = ? ORDER BY id").all(row.id) as any[];
    return { id: row.id, challengeId: row.challenge_id, agent: row.agent, startedAt: row.started_at, durationMs: row.duration_ms, passed: Boolean(row.passed), status: row.status || "complete", score: row.score, checks: checks.map((check) => ({ name: check.name, passed: Boolean(check.passed), ...(check.detail ? { detail: check.detail } : {}) })), output: row.output, workspace: row.workspace, lessons: lessons.map((lesson) => lesson.note) };
  }

  lessons(agent: string, limit = 24): string[] {
    return (this.db.prepare("SELECT note FROM feedback WHERE agent = ? ORDER BY id DESC LIMIT ?").all(agent, limit) as any[]).map((row) => row.note);
  }

  addFeedback(runId: string, agent: string, note: string): void {
    this.db.prepare("INSERT INTO feedback(run_id, agent, note) VALUES (?, ?, ?)").run(runId, agent, note);
  }

  addRevision(runId: string, label: string, commitHash: string, summary: string): void {
    this.db.prepare("INSERT INTO revisions(run_id, label, commit_hash, summary) VALUES (?, ?, ?, ?)")
      .run(runId, label.slice(0, 120), commitHash.slice(0, 80), summary.slice(0, 2000));
  }

  revisions(runId: string): { label: string; commitHash: string; summary: string; createdAt: string }[] {
    return this.db.prepare("SELECT label, commit_hash AS commitHash, summary, created_at AS createdAt FROM revisions WHERE run_id = ? ORDER BY id")
      .all(runId) as { label: string; commitHash: string; summary: string; createdAt: string }[];
  }

  saveSkillDraft(draft: { id: string; agent: string; name: string; content: string; sourceRuns: string[] }): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO skill_drafts(id, agent, name, content, source_runs) VALUES (?, ?, ?, ?, ?)")
        .run(draft.id, draft.agent, draft.name, draft.content, JSON.stringify(draft.sourceRuns));
      const insertSource = this.db.prepare("INSERT INTO promoted_skill_sources(draft_id, run_id) VALUES (?, ?)");
      draft.sourceRuns.forEach((runId) => insertSource.run(draft.id, runId));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  listSkillDrafts(): any[] {
    return (this.db.prepare("SELECT * FROM skill_drafts ORDER BY created_at DESC").all() as any[]).map((row) => ({ id: row.id, agent: row.agent, name: row.name, content: row.content, status: row.status, sourceRuns: JSON.parse(row.source_runs), createdAt: row.created_at, promotedAt: row.promoted_at }));
  }

  skillDraft(id: string): any | undefined {
    return this.listSkillDrafts().find((draft) => draft.id === id);
  }

  promoteSkill(id: string, skillsRoot: string): string {
    const draft = this.skillDraft(id);
    if (!draft) throw new Error("Skill draft not found.");
    const safeName = draft.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
    if (!safeName) throw new Error("Skill name is invalid.");
    const dir = join(skillsRoot, safeName);
    if (this.db.prepare("SELECT 1 FROM skill_drafts WHERE name = ? AND status = 'promoted' AND id != ?").get(draft.name, id)) {
      throw new Error("A skill with this name is already promoted. Create a new draft with a new name after collecting more evidence.");
    }
    mkdirSync(dir, { recursive: true });
    const skillPath = join(dir, "SKILL.md");
    writeFileSync(skillPath, draft.content, { encoding: "utf8", flag: "wx" });
    this.db.prepare("UPDATE skill_drafts SET status = 'promoted', promoted_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    return skillPath;
  }

  metrics(): Record<string, { overall: { runs: number; averageScore: number; passRate: number }; challenges: Record<string, { runs: number; averageScore: number; passRate: number; baseline: number; latest: number; improvement: number }> }> {
    const rows = this.db.prepare("SELECT agent, challenge_id, score, passed, started_at FROM runs ORDER BY started_at").all() as any[];
    const grouped = new Map<string, any[]>();
    for (const row of rows) {
      const key = `${row.agent}\0${row.challenge_id}`;
      grouped.set(key, [...(grouped.get(key) || []), row]);
    }
    const output: Record<string, any> = {};
    for (const [key, attempts] of grouped) {
      const [agent, challengeId] = key.split("\0");
      const scores = attempts.map((row) => Number(row.score));
      const average = scores.reduce((sum, value) => sum + value, 0) / scores.length;
      const baseline = scores[0];
      const latest = scores.at(-1)!;
      const metric = { runs: scores.length, averageScore: Math.round(average), passRate: Math.round(attempts.filter((row) => row.passed).length / scores.length * 100), baseline, latest, improvement: latest - baseline };
      output[agent] ||= { overall: { runs: 0, averageScore: 0, passRate: 0 }, challenges: {} };
      output[agent].challenges[challengeId] = metric;
    }
    for (const [agent, data] of Object.entries(output) as [string, any][]) {
      const attempts = rows.filter((row) => row.agent === agent);
      data.overall.runs = attempts.length;
      data.overall.averageScore = attempts.length ? Math.round(attempts.reduce((sum, row) => sum + Number(row.score), 0) / attempts.length) : 0;
      data.overall.passRate = attempts.length ? Math.round(attempts.filter((row) => row.passed).length / attempts.length * 100) : 0;
    }
    return output;
  }

  close(): void { this.db.close(); }
}
