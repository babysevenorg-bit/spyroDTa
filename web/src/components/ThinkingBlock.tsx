import { DragonMark } from "./DragonMark";
import { Icon } from "./Icon";

function fmtMs(ms: number): string {
  if (!ms) return "";
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

/**
 * A compact, user-facing activity indicator. Internal reasoning text is never
 * presented as a transcript or progress ticker.
 */
export function ThinkingBlock({
  text,
  ms,
  live,
  agent,
}: {
  text: string;
  ms?: number;
  /** True while the model is still thinking: open and updating. */
  live?: boolean;
  agent?: { name: string; avatar?: string };
}) {
  if (!text?.trim() && !live) return null;

  return (
    <div className={`thinking-status${live ? " live" : " complete"}`} role={live ? "status" : undefined} aria-live={live ? "polite" : undefined}>
      {live && agent ? (
          <span className="beta-agent-thinking-avatar" aria-hidden="true">
            {agent.avatar ? <img src={agent.avatar} alt="" /> : agent.name.slice(0, 1).toUpperCase()}
          </span>
      ) : live ? <span className="thinking-dragon" aria-hidden="true"><DragonMark size={17} /></span> : <span className="thinking-complete-mark" aria-hidden="true"><Icon name="check" size={13} /></span>}
      <span className="thinking-label">{live ? agent ? `${agent.name} is working` : "Working on your request" : ms ? `Thought for ${fmtMs(ms)}` : "Ready"}</span>
      {live && <span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span>}
    </div>
  );
}
