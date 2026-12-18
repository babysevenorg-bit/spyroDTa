import os from "node:os";

export interface PtySession {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
  proc: any;
  output: string;
  done: boolean;
  exitCode: number | null;
  createdAt: number;
  lastOutputAt: number;
}

export class PtyManager {
  private sessions = new Map<string, PtySession>();
  private ptyMod: any = null;

  private async load() {
    if (this.ptyMod) return this.ptyMod;
    this.ptyMod = await import("node-pty");
    return this.ptyMod;
  }

  private cleanup() {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (!s.done && now - s.lastOutputAt > 20 * 60_000) {
        try { s.proc.kill(); } catch {}
        s.done = true; s.exitCode = s.exitCode ?? 124;
      }
      if (s.done && now - s.lastOutputAt > 30 * 60_000) this.sessions.delete(id);
    }
    const all = [...this.sessions.values()].sort((a,b)=>b.lastOutputAt-a.lastOutputAt);
    if (all.length > 20) for (const s of all.slice(20)) if (s.done) this.sessions.delete(s.id);
  }

  async start(id: string, cwd: string, cols = 120, rows = 30): Promise<{ session: PtySession; created: boolean }> {
    this.cleanup();
    const existing = this.sessions.get(id);
    if (existing && !existing.done) return { session: existing, created: false };
    const pty = await this.load();
    const shell = process.env.SHELL || (os.platform() === "win32" ? "powershell.exe" : "bash");
    const proc = pty.spawn(shell, [], {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" } as any,
    });
    const session: PtySession = { id, cwd, cols, rows, proc, output: "", done: false, exitCode: null, createdAt: Date.now(), lastOutputAt: Date.now() };
    this.sessions.set(id, session);
    proc.onData((data: string) => { session.output += data; session.lastOutputAt = Date.now(); if (session.output.length > 200_000) session.output = session.output.slice(-200_000); });
    proc.onExit(({ exitCode }: { exitCode: number }) => { session.done = true; session.exitCode = exitCode; session.lastOutputAt = Date.now(); });
    return { session, created: true };
  }

  write(id: string, data: string): boolean {
    const s = this.sessions.get(id);
    if (!s || s.done) return false;
    try { s.proc.write(data); return true; } catch { return false; }
  }

  resize(id: string, cols: number, rows: number): boolean {
    const s = this.sessions.get(id);
    if (!s || s.done) return false;
    try { s.proc.resize(Math.max(20, Math.floor(cols)), Math.max(10, Math.floor(rows))); s.cols = cols; s.rows = rows; return true; } catch { return false; }
  }

  kill(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s || s.done) return false;
    try { s.proc.kill(); } catch {}
    return true;
  }

  read(id: string, sinceOffset = 0): { output: string; offset: number; done: boolean; exitCode: number | null } | null {
    const s = this.sessions.get(id);
    if (!s) return null;
    const offset = Math.max(0, Math.floor(sinceOffset));
    return { output: s.output.slice(offset), offset: s.output.length, done: s.done, exitCode: s.exitCode };
  }

  list() {
    this.cleanup();
    return [...this.sessions.values()].map((s) => ({ id: s.id, cwd: s.cwd, done: s.done, exitCode: s.exitCode, createdAt: s.createdAt, lastOutputAt: s.lastOutputAt, cols: s.cols, rows: s.rows }));
  }

  get(id: string) { return this.sessions.get(id); }
}
