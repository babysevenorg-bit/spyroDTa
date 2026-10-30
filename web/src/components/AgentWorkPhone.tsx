import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AgentInfo, SubagentActivity } from "../types";

export function AgentWorkPhone({
  work,
  open,
  onClose,
  onReopen,
  onSend,
  onOpenWorkspace,
  onStop,
  busy,
  profile,
}: {
  work: SubagentActivity | null;
  open: boolean;
  onClose: () => void;
  onReopen: () => void;
  onSend: (message: string) => void;
  onOpenWorkspace?: (path: string) => void;
  onStop: () => void;
  busy: boolean;
  profile?: AgentInfo;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [work?.text]);
  if (!work) return null;
  if (!open) {
    return <button className="agent-phone-reopen" onClick={onReopen}>
      <span className={work.status === "working" ? "agent-live-dot" : "agent-idle-dot"} />
      {work.name} {work.status === "working" ? "is working" : "work log"}
    </button>;
  }
  const status = work.status === "working" ? "Thinking and working" : work.status === "complete" ? "Finished" : work.status === "cancelled" ? "Stopped" : "Paused";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || busy || work.status === "working") return;
    setDraft("");
    onSend(message);
  };
  return (
    <aside className="agent-phone" aria-label={`${work.name} isolated work chat`}>
      <header className="agent-phone-head">
        <div className="agent-phone-avatar">
          {profile?.avatar ? <img src={profile.avatar} alt="" /> : work.name.slice(0, 1).toUpperCase()}
        </div>
        <div className="agent-phone-heading">
          <strong>{work.name}</strong>
          <span>{profile?.title ? `${profile.title} · ` : ""}<i className={work.status === "working" ? "agent-live-dot" : "agent-idle-dot"} />{status}</span>
        </div>
        <span className="agent-beta-pill">BETA</span>
        {work.status === "working" && <button className="agent-phone-stop" onClick={onStop} title={`Stop ${work.name}'s run`}><span>■</span> Stop</button>}
        <button className="agent-phone-close" onClick={onClose} aria-label="Close agent work chat">×</button>
      </header>
      <div className="agent-phone-task">{work.description}</div>
      {work.workspaceDir && (
        <button className="agent-phone-workspace" onClick={() => onOpenWorkspace?.(work.workspaceDir!)} disabled={work.status === "working"} title={work.status === "working" ? "Available when the agent finishes so you can review its changes" : "Open the agent's separate project copy"}>
          <span><b>Isolated project</b><small title={work.workspaceDir}>{work.workspaceDir}</small></span>
          <span>Open project ↗</span>
        </button>
      )}
      {work.activity?.status === "running" && (
        <div className="agent-phone-activity"><b>{work.activity.tool}</b>{work.activity.detail ? ` · ${work.activity.detail}` : " · running"}</div>
      )}
      <div ref={bodyRef} className="agent-phone-body" aria-live="polite">
        {work.text ? <div className="agent-phone-message">{work.text}</div> : (
          <div className="agent-phone-thinking"><span className="agent-live-dot" />{work.name} is thinking…</div>
        )}
      </div>
      <form className="agent-phone-input" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={work.status === "working" ? `${work.name} is working · you can stop the run above` : `Continue with ${work.name}…`}
          aria-label={`Message ${work.name}`}
          disabled={busy || work.status === "working"}
        />
        <button disabled={!draft.trim() || busy || work.status === "working"} aria-label="Send follow-up">↗</button>
      </form>
      <footer className="agent-phone-foot">Live work status · stop a run · review its project copy · continue when it finishes</footer>
    </aside>
  );
}
