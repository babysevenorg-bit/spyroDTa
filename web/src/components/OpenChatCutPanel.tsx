import { useEffect, useState } from "react";
import type { McpServerInfo, McpToolInfo } from "../types";
import { Icon } from "./Icon";

const EDITOR_URL = "http://127.0.0.1:5199/";

export function OpenChatCutPanel({
  cwd,
  servers,
  tools,
  onBack,
  onRefresh,
  onSendPrompt,
}: {
  cwd: string;
  servers: McpServerInfo[];
  tools: McpToolInfo[];
  onBack: () => void;
  onRefresh: () => void;
  onSendPrompt: (prompt: string) => void;
}) {
  const [editorUp, setEditorUp] = useState(false);
  const [request, setRequest] = useState("Inspect the open video project and summarize its tracks, clips, and current export settings. Don't make changes yet.");
  const server = servers.find((item) => item.name === "openchatcut");
  const videoTools = tools.filter((item) => item.server === "openchatcut");

  useEffect(() => {
    let alive = true;
    const probe = () => {
      fetch(`/api/probe?url=${encodeURIComponent(EDITOR_URL)}`)
        .then((response) => response.json())
        .then((result) => { if (alive) setEditorUp(Boolean(result?.up)); })
        .catch(() => { if (alive) setEditorUp(false); });
    };
    probe();
    const timer = window.setInterval(probe, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  const send = () => {
    const task = request.trim();
    if (!task || !server?.connected) return;
    onSendPrompt(
      `Use the OpenChatCut MCP tools for this video-editing request. Work on the currently open OpenChatCut project. ${task} ` +
      "For any export, save the MP4 or WebM inside my selected Spyro workspace and include its full path so it appears in chat."
    );
  };

  return (
    <section className="openchatcut-page">
      <div className="openchatcut-heading">
        <button className="icon-btn" onClick={onBack} title="Back to chat"><Icon name="arrow" size={17} /></button>
        <div>
          <div className="openchatcut-eyebrow">VIDEO WORKSPACE</div>
          <h1>OpenChatCut</h1>
          <p>Use Spyro chat to direct edits. OpenChatCut keeps the editable timeline and preview.</p>
        </div>
      </div>

      <div className="openchatcut-layout">
        <div className="openchatcut-main">
          <div className="openchatcut-status-card">
            <div className={`openchatcut-status-dot${server?.connected ? " connected" : editorUp ? " editor-up" : ""}`} />
            <div className="openchatcut-status-copy">
              <strong>{server?.connected ? "Spyro is connected" : editorUp ? "Editor is running" : "Editor is not running"}</strong>
              <span>{server?.connected
                ? `MCP ready · ${server.tools} tools available`
                : editorUp
                  ? "Click Connect / refresh to load its MCP editing tools."
                  : "Start OpenChatCut, then use Connect / refresh to load its editing tools."}</span>
            </div>
            {editorUp && <button className="btn-send" onClick={() => window.open(EDITOR_URL, "_blank", "noopener,noreferrer")}>Open editor ↗</button>}
            {!server?.connected && <button className="composer-chip" onClick={onRefresh}>Connect / refresh</button>}
          </div>

          {!server?.connected && (
            <div className="openchatcut-connect-help">
              <strong>Connect OpenChatCut to Spyro</strong>
              <ol>
                <li>Start OpenChatCut and open a copy of your video project.</li>
                <li>Make sure <code>~/.claude-free/mcp.json</code> contains the <code>openchatcut</code> MCP entry.</li>
                <li>Click <strong>Connect / refresh</strong>. This page will show the tools when the connection is ready.</li>
              </ol>
            </div>
          )}

          <div className="openchatcut-request-card">
            <label htmlFor="openchatcut-request">What should Spyro do with the video?</label>
            <textarea
              id="openchatcut-request"
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              rows={5}
              placeholder="Describe an edit, or ask Spyro to inspect the current timeline…"
            />
            <div className="openchatcut-request-footer">
              <span>Start with inspection; review edits in OpenChatCut before exporting.</span>
              <button className="btn-send" disabled={!server?.connected || !request.trim()} onClick={send}>
                Send to Spyro chat <Icon name="arrow" size={14} />
              </button>
            </div>
          </div>
        </div>

        <aside className="openchatcut-side">
          <div className="openchatcut-side-card">
            <div className="openchatcut-side-title"><Icon name="folder" size={16} /> Spyro workspace</div>
            <code title={cwd}>{cwd || "No workspace selected"}</code>
            <p>Export videos into this folder to preview them directly in Spyro chat.</p>
          </div>
          <div className="openchatcut-side-card">
            <div className="openchatcut-side-title"><Icon name="video" size={16} /> Editing tools</div>
            {videoTools.length ? (
              <ul>{videoTools.slice(0, 8).map((tool) => <li key={tool.name}>{tool.name.replace(/^mcp__openchatcut__/, "")}</li>)}</ul>
            ) : <p>Available tools will appear here after MCP connects.</p>}
            {videoTools.length > 8 && <small>and {videoTools.length - 8} more</small>}
          </div>
          <div className="openchatcut-side-card openchatcut-flow-card">
            <div className="openchatcut-side-title">Workflow</div>
            <span>Inspect project</span><b>↓</b><span>Describe changes in chat</span><b>↓</b><span>Review timeline</span><b>↓</b><span>Export and preview here</span>
          </div>
        </aside>
      </div>
    </section>
  );
}
