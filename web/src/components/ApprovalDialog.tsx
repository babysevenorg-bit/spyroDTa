import { useState } from "react";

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
  return (
    <div className="approval-bar">
      <div className="approval-text">
        <strong>Permission required</strong>
        <span> The agent wants to run </span>
        <code>{name}</code>
        {preview && <pre className="approval-preview">{preview}</pre>}
        {requiresPassword && (
          <div className="approval-password">
            <p>This command will run with administrator privileges and outside the workspace filesystem sandbox.</p>
            <label>Administrator password
              <input
                type="password"
                value={sudoPassword}
                onChange={(e) => setSudoPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
          </div>
        )}
      </div>
      <div className="approval-actions">
        <button className="btn-danger" onClick={() => onDecision(false)}>
          Deny
        </button>
        <button className="btn-primary" disabled={requiresPassword && !sudoPassword} onClick={() => onDecision(true, requiresPassword ? sudoPassword : undefined)}>
          Allow
        </button>
      </div>
    </div>
  );
}
