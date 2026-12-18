import { useState } from "react";
import { Icon } from "./Icon";

export function ApprovalDialog({
  name,
  args,
  preview,
  requiresPassword = false,
  onDecision,
}: {
  name: string;
  args: Record<string, any>;
  preview?: string;
  requiresPassword?: boolean;
  onDecision: (approved: boolean, sudoPassword?: string) => void;
}) {
  const [sudoPassword, setSudoPassword] = useState("");
  const command = typeof args?.command === "string" ? args.command : "";
  const target = typeof args?.path === "string" ? args.path : typeof args?.cwd === "string" ? args.cwd : "";

  return (
    <section className="approval-card" aria-label="Permission request" role="group">
      <div className="approval-heading">
        <span className={`approval-mark${requiresPassword ? " elevated" : ""}`}><Icon name={requiresPassword ? "warning" : "lock"} size={17} /></span>
        <div className="approval-heading-copy">
          <strong>{requiresPassword ? "Administrator permission requested" : "Permission requested"}</strong>
          <span>{requiresPassword ? "This action runs outside the workspace sandbox." : "Review the action, then choose whether Spyro can continue."}</span>
        </div>
        <span className="approval-badge">WAITING</span>
      </div>
      <div className="approval-detail">
        <div><span>Action</span><code>{name}</code></div>
        {target && <div><span>Location</span><code title={target}>{target}</code></div>}
        {command && <div><span>Command</span><code>{command}</code></div>}
        {preview && <pre className="approval-preview">{preview}</pre>}
      </div>
      {requiresPassword && (
        <div className="approval-password">
          <label>Administrator password
            <input
              type="password"
              value={sudoPassword}
              onChange={(event) => setSudoPassword(event.target.value)}
              autoComplete="current-password"
            />
          </label>
        </div>
      )}
      <div className="approval-footer">
        <span>Spyro will wait for your decision.</span>
        <div className="approval-actions">
          <button type="button" className="approval-deny" onClick={() => onDecision(false)}>Deny</button>
          <button type="button" className="approval-allow" disabled={requiresPassword && !sudoPassword} onClick={() => onDecision(true, requiresPassword ? sudoPassword : undefined)}>
            Allow once
          </button>
        </div>
      </div>
    </section>
  );
}
