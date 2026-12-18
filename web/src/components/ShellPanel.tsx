import { useState } from "react";
import type { ShellInfo } from "../types";
import { Icon } from "./Icon";
import { PtyTerminal } from "./PtyTerminal";

function when(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return `${Math.max(1, Math.floor(diff / 1000))}s`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  return `${Math.floor(diff / 3_600_000)}h`;
}

export function ShellPanel({
  shells,
  onKill,
  onStart,
  onInput,
  cwd,
  compact = false,
  pty,
}: {
  shells: ShellInfo[];
  onKill: (id: string) => void;
  onStart?: (command: string, cwd: string, terminalId: string) => void;
  onInput?: (id: string, input: string) => void;
  cwd?: string;
  compact?: boolean;
  pty?: {
    id: string;
    onStart: (id: string, cwd?: string, cols?: number, rows?: number) => void;
    onInput: (id: string, input: string) => void;
    onResize: (id: string, cols: number, rows: number) => void;
    onKill: (id: string) => void;
    onList?: () => void;
    register: (id: string, handlers: { write: (d: string) => void; reset: () => void }) => void;
    exitCode?: number | null;
    sessions?: Array<{ id: string; cwd: string; done: boolean; exitCode: number | null }>;
  };
}) {
  const [expanded, setExpanded] = useState(!compact);
  const [command, setCommand] = useState("");
  const [mode, setMode] = useState<"commands" | "pty">(() => (localStorage.getItem("spyro-shell-mode") === "pty" ? "pty" : "commands"));
  const [ptyKey, setPtyKey] = useState(0);
  const [selectedPty, setSelectedPty] = useState<string | null>(null);
  const terminalId = "chat-shell";
  const active = [...shells].reverse().find((s) => !s.done);
  const running = shells.filter((s) => !s.done).length;
  if (!shells.length && !onStart && !pty) return null;
  return (
    <div className={`shell-panel${compact ? " shell-panel-compact" : ""}${expanded ? " expanded" : " collapsed"}`}>
      <button type="button" className="todo-header shell-panel-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        <span className="shell-panel-title"><Icon name="terminal" size={14} /> Shell & commands</span>
        <span className={`shell-panel-badge${running ? " live" : ""}`}>{running ? `${running} running` : shells.length ? `${shells.length} done` : "ready"}</span>
        {compact && <span className="shell-panel-chevron" aria-hidden="true">{expanded ? "⌄" : "⌃"}</span>}
      </button>
      {expanded && <>
        {pty && <div className="shell-panel-modebar">
          <button type="button" className={`shell-mode-btn${mode === "commands" ? " active" : ""}`} onClick={() => { setMode("commands"); localStorage.setItem("spyro-shell-mode","commands"); }}>Commands</button>
          <button type="button" className={`shell-mode-btn${mode === "pty" ? " active" : ""}`} onClick={() => { setMode("pty"); localStorage.setItem("spyro-shell-mode","pty"); pty.onList?.(); }}>Terminal (PTY){pty.exitCode == null ? <span className="shell-pty-status live">live</span> : <span className="shell-pty-status">exited</span>}</button>
          {mode === "pty" && <button type="button" className="shell-mode-btn" onClick={() => { const id = selectedPty || pty.id; pty.onKill(id); setTimeout(() => { setPtyKey((k) => k + 1); pty.onList?.(); }, 150); }} title="Restart PTY">Restart</button>}
          {mode === "pty" && pty.sessions && pty.sessions.length > 0 && <span className="shell-pty-sessions" title={pty.sessions.map(s => `${s.id}${s.done ? " (done)" : ""}`).join(", ")}>{pty.sessions.filter(s=>!s.done).length}/{pty.sessions.length} sessions</span>}
        </div>}
        {mode === "pty" && pty ? (
          <div className="shell-pty-wrap">
            {(() => {
              const activeId = selectedPty || pty.id;
              const activeExit = activeId === pty.id ? pty.exitCode : pty.sessions?.find(s => s.id === activeId)?.exitCode;
              return (<>
                <div className="shell-pty-meta">
                  <span className="shell-pty-shared">Shared session: <code>{activeId}</code>{activeId === "pty-main" ? " (chat + preview)" : ""}</span>
                </div>
                {pty.sessions && pty.sessions.length > 0 && <div className="shell-pty-sessionlist">
                  {pty.sessions.map((s) => (
                    <div key={s.id} className={`shell-pty-session${s.id === activeId ? " active" : ""}`}>
                      <button type="button" className="shell-pty-session-name" onClick={() => { setSelectedPty(s.id); setPtyKey(k=>k+1); pty.onList?.(); }} title={s.cwd}>{s.id}</button>
                      <span className={`shell-pty-status ${s.done ? "" : "live"}`}>{s.done ? `exit ${s.exitCode ?? "?"}` : "live"}</span>
                      {!s.done && <button type="button" className="shell-mode-btn" onClick={() => { pty.onKill(s.id); pty.onList?.(); }}>Kill</button>}
                    </div>
                  ))}
                </div>}
                <PtyTerminal key={`${activeId}-${ptyKey}`} id={activeId} cwd={cwd} active={expanded && mode === "pty"} onStart={pty.onStart} onInput={pty.onInput} onResize={pty.onResize} register={pty.register} />
                {activeExit !== undefined && activeExit !== null && <div className="shell-pty-exit">PTY exited ({activeExit}). Click Restart to start a new shell.</div>}
              </>);
            })()}
          </div>
        ) : (
        <>
        {(onStart || onInput) && <form className="shell-panel-run" onSubmit={(e) => { e.preventDefault(); const c = command; if (!c.trim()) return; if (active && onInput) { onInput(active.id, c.endsWith("\n") ? c : c + "\n"); setCommand(""); return; } if (onStart) { onStart(c.trim(), cwd || ".", terminalId); setCommand(""); } }}>
          <span className="shell-panel-prompt">{active ? "›" : "$"}</span>
          <input aria-label={active ? "Send input to running shell" : "Run shell command"} value={command} onChange={(e) => setCommand(e.target.value)} placeholder={active ? "Send input to running command..." : "Run a command..."} spellCheck={false} autoComplete="off" />
          <button type="submit" disabled={!command.trim()}>{active ? "Send" : "Run"}</button>
        </form>}
        {shells.length > 0 && <ul className="shell-list">
          {shells.map((s) => (
            <li key={s.id} className={`shell-item${s.done ? " done" : ""}`}>
              <span className={`shell-dot${s.done ? " done" : ""}`}>●</span>
              <span className="shell-cmd" title={s.command}>{s.command}</span>
              <span className={`shell-meta${s.timedOut ? " timeout" : s.done ? " exit" : " live"}`}>
                {s.timedOut ? "Timed out" : s.done ? `Exit ${s.exitCode ?? "?"}` : `Running ${when(s.startedAt)}`}
              </span>
              {!s.done && (
                <button className="shell-kill" onClick={() => onKill(s.id)} title="Stop command">
                  <Icon name="close" size={13} />
                </button>
              )}
              <pre className={`shell-output${!s.tail ? " empty" : ""}`}>{s.tail || (s.done ? "No command output." : "Waiting for output…")}</pre>
            </li>
          ))}
        </ul>}
        </>)}
      </>}
    </div>
  );
}
