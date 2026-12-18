import { useState } from "react";
import { Icon } from "./Icon";

const SLIDES = [
  {
    eyebrow: "Reference to project",
    title: "Build from a feature you admire",
    body: "REA helps Spyro investigate how a reference app or website behaves, then use those findings to build a comparable feature in your project.",
    bullets: ["Describe the feature you want to understand", "Inspect supported websites, apps, or files", "Keep the investigation and build in your Spyro workspace"],
  },
  {
    eyebrow: "Evidence first",
    title: "See what the investigation found",
    body: "REA returns observations with evidence and notes about analysis limits. Spyro can use that material to explain the behavior and shape an implementation plan.",
    bullets: ["Findings guide the implementation", "You can review the plan before building", "The reference is a guide, not a source-code copy"],
  },
  {
    eyebrow: "Optional connector",
    title: "Connect REA when you need it",
    body: "Add the official REA MCP connector to Spyro. Its package runs locally through npx; deeper native analysis may need separate tools such as Ghidra.",
    bullets: ["You can keep building without REA", "REA is maintained separately from Spyro", "Use apps and data you are authorized to inspect"],
  },
];

export function ReaGuide({ onClose, connected, configured, onRefresh }: { onClose: () => void; connected: boolean; configured: boolean; onRefresh: () => void }) {
  const [slide, setSlide] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);
  const current = SLIDES[slide];

  const connect = async () => {
    if (configured || added) {
      onRefresh();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/mcp/catalog/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "rea" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not add REA.");
      setAdded(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add REA.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay rea-guide-overlay" onClick={onClose}>
      <section className="modal rea-guide" role="dialog" aria-modal="true" aria-labelledby="rea-guide-title" onClick={(event) => event.stopPropagation()}>
        <header className="rea-guide-header">
          <span className="rea-guide-mark"><Icon name="search" size={18} /></span>
          <div><small>OPTIONAL BUILD TOOL · {slide + 1} OF {SLIDES.length}</small><button type="button" className="icon-btn" onClick={onClose} aria-label="Close REA guide">×</button></div>
        </header>
        <div className="rea-guide-progress" aria-hidden="true"><span style={{ width: `${((slide + 1) / SLIDES.length) * 100}%` }} /></div>
        <div className="rea-guide-content">
          <span className="rea-guide-eyebrow">{current.eyebrow}</span>
          <h2 id="rea-guide-title">{current.title}</h2>
          <p>{current.body}</p>
          <ul>{current.bullets.map((bullet) => <li key={bullet}><Icon name="check" size={15} />{bullet}</li>)}</ul>
        </div>
        <footer className="rea-guide-footer">
          <a href="https://github.com/morluto/rea" target="_blank" rel="noreferrer">REA project ↗</a>
          <div>
            {slide > 0 && <button type="button" className="composer-chip" onClick={() => setSlide((value) => value - 1)}>Back</button>}
            {slide < SLIDES.length - 1 ? <button type="button" className="btn-send" onClick={() => setSlide((value) => value + 1)}>Next <Icon name="arrow" size={14} /></button> : (
              <button type="button" className="btn-send" onClick={() => void connect()} disabled={busy || connected}>
                {busy ? "Connecting…" : connected ? "REA connected" : added ? "REA added · refresh if needed" : configured ? "Refresh REA connection" : "Connect REA"}
              </button>
            )}
          </div>
        </footer>
        {error && <p className="rea-guide-error" role="alert">{error}</p>}
        <p className="rea-guide-note">Connection downloads and runs the official <code>rea-agents</code> package through npx and saves its MCP entry in Spyro settings. It needs internet for the initial download and Node.js 22.23.4+, 24.22.1+, or 26.12.1+. Native analysis tools are optional.</p>
      </section>
    </div>
  );
}
