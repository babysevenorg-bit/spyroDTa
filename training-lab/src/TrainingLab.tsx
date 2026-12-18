import { useEffect, useMemo, useState } from "react";

type Challenge = { id: string; agent: string; title: string; category: string; goal?: string };
type Run = { id: string; challengeId: string; agent: string; startedAt: string; durationMs: number; passed: boolean; score: number; status?: "complete" | "cancelled"; checks: { name: string; passed: boolean; detail?: string }[]; output: string; workspace: string; lessons: string[]; revisions?: { label: string; commitHash: string; summary: string }[] };
type SkillDraft = { id: string; agent: string; name: string; content: string; status: "draft" | "promoted"; sourceRuns: string[]; createdAt?: string; path?: string };
type Metric = { runs: number; averageScore: number; passRate: number; baseline?: number; latest?: number; improvement?: number };
type Status = { provider: string; model: string; dataDir: string; database: string; agents: { name: string; title?: string; description: string; traits?: string[] }[]; challenges: Challenge[]; runs: Run[]; metrics: Record<string, { overall: Metric; challenges: Record<string, Metric> }>; skills: SkillDraft[]; mode: string };
type WorkspaceView = { files: { path: string; directory: boolean; size: number }[]; content?: string };

export function TrainingLab() {
  const [status, setStatus] = useState<Status | null>(null);
  const [selected, setSelected] = useState("");
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [saved, setSaved] = useState(false);
  const [promotionMessage, setPromotionMessage] = useState("");
  const [selectedChallenges, setSelectedChallenges] = useState<string[]>([]);
  const [queue, setQueue] = useState<{ done: number; total: number; current: string; stopped: boolean; complete: boolean } | null>(null);
  const [effort, setEffort] = useState<"focused" | "standard" | "deep">("standard");
  const [useCoaching, setUseCoaching] = useState(true);
  const [activeRunId, setActiveRunId] = useState("");
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [compareRun, setCompareRun] = useState<Run | null>(null);

  const refresh = async () => {
    const response = await fetch("/api/status", { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "Could not load the training lab.");
    setStatus(value);
    setSelected((current) => current || value.agents[0]?.name || "");
  };
  useEffect(() => { void refresh().catch((reason) => setError(reason.message)); }, []);

  const challenges = useMemo(() => status?.challenges.filter((challenge) => challenge.agent === selected) || [], [status, selected]);
  const agentRuns = status?.runs.filter((run) => run.agent === selected) || [];

  const run = async (challenge: Challenge, options: { retain?: boolean } = {}): Promise<Run | null> => {
    setBusy(true); setError(""); setSaved(false); setFeedback("");
    if (!options.retain) setActiveRun(null);
    const runId = crypto.randomUUID();
    setActiveRunId(runId);
    try {
      const response = await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challengeId: challenge.id, effort, useCoaching }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Training round failed.");
      setActiveRun(value);
      await refresh();
      return value;
    } catch (reason: any) { setError(reason.message || "Training round failed."); return null; }
    finally { setActiveRunId(""); setBusy(false); }
  };

  const runBatch = async () => {
    const pending = challenges.filter((challenge) => selectedChallenges.includes(challenge.id));
    if (!pending.length) return;
    setBusy(true); setError(""); setActiveRun(null);
    const nextQueue = { done: 0, total: pending.length, current: pending[0].title, stopped: false, complete: false };
    setQueue(nextQueue);
    for (const challenge of pending) {
      if (nextQueue.stopped) break;
      nextQueue.current = challenge.title; setQueue({ ...nextQueue });
      const result = await run(challenge, { retain: true });
      nextQueue.done += 1; setQueue({ ...nextQueue });
      if (!result || result.status === "cancelled") nextQueue.stopped = true;
      if (nextQueue.stopped) break;
    }
    nextQueue.complete = true; setQueue({ ...nextQueue });
    setBusy(false); setActiveRunId("");
    await refresh();
  };

  const stopBatch = async () => {
    if (activeRunId) await fetch("/api/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId: activeRunId }) }).catch(() => {});
    setQueue((current) => current ? { ...current, stopped: true } : null);
  };

  const openWorkspace = async (run: Run) => {
    setWorkspacePath(run.workspace); setWorkspaceView(null);
    try {
      const response = await fetch(`/api/workspace?path=${encodeURIComponent(run.workspace)}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not read the workspace.");
      setWorkspaceView(value);
    } catch (reason: any) { setError(reason.message || "Could not read the workspace."); }
  };

  const readWorkspaceFile = async (file: string) => {
    try {
      const response = await fetch(`/api/workspace?path=${encodeURIComponent(workspacePath)}&file=${encodeURIComponent(file)}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not read the file.");
      setWorkspaceView(value);
    } catch (reason: any) { setError(reason.message || "Could not read the file."); }
  };

  const saveFeedback = async () => {
    if (!activeRun || !feedback.trim()) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId: activeRun.id, feedback }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not save feedback.");
      setActiveRun(value); setSaved(true); setFeedback(""); await refresh();
    } catch (reason: any) { setError(reason.message || "Could not save feedback."); }
    finally { setBusy(false); }
  };

  const selectedAgent = status?.agents.find((agent) => agent.name === selected);
  const selectedMetrics = status?.metrics[selected];
  const draftEligible = challenges.length > 0 && challenges.every((challenge) => {
    const attempts = agentRuns.filter((run) => run.challengeId === challenge.id);
    return attempts.length >= 2 && attempts.every((run) => run.passed);
  });
  const draftSkill = async () => {
    if (!selected || !agentRuns.length) return;
    setBusy(true); setError(""); setPromotionMessage("");
    try {
      const response = await fetch("/api/skills/draft", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent: selected, runIds: agentRuns.map((run) => run.id) }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not draft a skill.");
      setPromotionMessage(`Review the draft below. It uses evidence from ${value.sourceRuns.length} runs.`);
      await refresh();
    } catch (reason: any) { setError(reason.message || "Could not draft a skill."); }
    finally { setBusy(false); }
  };
  const promoteSkill = async (draftId: string) => {
    setBusy(true); setError(""); setPromotionMessage("");
    try {
      const response = await fetch("/api/skills/promote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ draftId }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not promote this skill.");
      setPromotionMessage(`Promoted as a Spyro skill at ${value.path}. Restart/reload skills to use it in agent runs.`);
      await refresh();
    } catch (reason: any) { setError(reason.message || "Could not promote this skill."); }
    finally { setBusy(false); }
  };

  return <div className="lab-shell">
    <header className="lab-top"><a href="/" className="lab-brand"><span className="brand-mark">S</span><span>SPYRO <b>TRAINING LAB</b></span></a><span className="lab-live"><i /> ISOLATED RUNTIME</span></header>
    <main>
      <section className="hero"><div className="eyebrow">AGENT DEVELOPMENT · EVALUATION · FEEDBACK</div><h1>Make every run<br /><em>teach the next one.</em></h1><p>Train Kiki, Max, and Nexus on realistic tasks using Spyro’s agent runtime. Workspaces are disposable copies; your main project stays untouched.</p><div className="model-chip"><span>ACTIVE MODEL</span><strong>{status ? `${status.provider} / ${status.model}` : "Loading model…"}</strong></div></section>
      {error && <div className="error-banner">{error}</div>}
      <section className="lab-layout">
        <aside className="roster"><div className="section-label">SPECIALISTS</div>{status?.agents.map((agent) => <button key={agent.name} className={`agent-tab ${selected === agent.name ? "active" : ""}`} onClick={() => { setSelected(agent.name); setActiveRun(null); }}><span className="agent-orb">{agent.name[0]}</span><span><b>{agent.name}</b><small>{agent.title || agent.description}</small></span><span className="agent-score">{status.runs.filter((run) => run.agent === agent.name && run.passed).length}/{status.runs.filter((run) => run.agent === agent.name).length}</span></button>)}<div className="roster-note">Scores count only completed challenge checks. Feedback is added to later prompts for that specialist.</div></aside>
        <div className="workbench">
          {selectedAgent && <div className="agent-heading"><div><div className="section-label">TRAINING {selectedAgent.name.toUpperCase()}</div><h2>{selectedAgent.title || selectedAgent.name}</h2><p>{selectedAgent.description}</p></div><div className="traits">{selectedAgent.traits?.map((trait) => <span key={trait}>{trait}</span>)}</div></div>}
          <div className="lab-controls"><label>EFFORT<select value={effort} onChange={(event) => setEffort(event.target.value as typeof effort)}><option value="focused">Focused · 10 steps</option><option value="standard">Standard · 18 steps</option><option value="deep">Deep · 28 steps</option></select></label><label className="coaching-toggle"><input type="checkbox" checked={useCoaching} onChange={(event) => setUseCoaching(event.target.checked)} /> Apply prior coaching</label><button className="batch-button" disabled={busy || !selectedChallenges.length} onClick={() => void runBatch()}>RUN SELECTED ({selectedChallenges.length})</button>{busy && <button className="stop-button" onClick={() => void stopBatch()}>STOP QUEUE</button>}</div>
          {queue && <div className="queue-progress"><div><b>{queue.complete ? queue.stopped ? `Queue stopped · ${queue.done}/${queue.total} finished` : `Queue complete · ${queue.done}/${queue.total}` : queue.stopped ? "Stopping after current run" : `Training queue · ${queue.done}/${queue.total}`}</b><span>{queue.current}</span></div><progress value={queue.done} max={queue.total} />{queue.complete && <button onClick={() => setQueue(null)}>DISMISS</button>}</div>}
          <div className="challenge-grid">{challenges.map((challenge, index) => { const attempts = agentRuns.filter((run) => run.challengeId === challenge.id); const isSelected = selectedChallenges.includes(challenge.id); return <article className={`challenge-card ${isSelected ? "queued" : ""}`} key={challenge.id}><label className="challenge-select"><input type="checkbox" checked={isSelected} onChange={(event) => setSelectedChallenges((current) => event.target.checked ? [...current, challenge.id] : current.filter((id) => id !== challenge.id))} /><span className="challenge-number">0{index + 1}<small>{challenge.category}</small></span></label><h3>{challenge.title}</h3>{challenge.goal && <details className="challenge-brief"><summary>VIEW TRAINING BRIEF</summary><p>{challenge.goal}</p></details>}<div className="challenge-bottom"><span className="best-result">{attempts.length ? `${Math.max(...attempts.map((run) => run.score))}% BEST · ${attempts.length} RUNS` : "NO ATTEMPTS"}</span><button onClick={() => void run(challenge)} disabled={busy}>{busy ? "RUNNING…" : "RUN ↗"}</button></div></article>; })}</div>
          {activeRun && <section className="result-card">
            <div className="result-head"><div><div className="section-label">ROUND RESULT</div><h3>{activeRun.passed ? "Challenge passed" : "More practice needed"}</h3></div><span className={`result-badge ${activeRun.passed ? "pass" : "fail"}`}>{activeRun.score}% · {activeRun.passed ? "PASS" : "RETRY"} · {(activeRun.durationMs / 1000).toFixed(1)}s</span></div>
            <div className="check-list">{activeRun.checks.map((check) => <div className="check-row" key={check.name}><span>{check.passed ? "✓" : "×"}</span><b>{check.name}</b>{check.detail && <pre>{check.detail}</pre>}</div>)}</div>
            <div className="result-actions"><button onClick={() => void openWorkspace(activeRun)}>BROWSE ISOLATED FILES</button>{activeRun.output.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+[^\s]*/g)?.filter((url) => !url.includes(":8791") && !url.includes(":5173")).map((url) => <a className="preview-link" href={url.replace(/[),.;]+$/, "")} target="_blank" rel="noreferrer" key={url}>OPEN PREVIEW ↗</a>)}{agentRuns.filter((run) => run.challengeId === activeRun.challengeId && run.id !== activeRun.id).length > 0 && <select aria-label="Compare with run" onChange={(event) => setCompareRun(agentRuns.find((run) => run.id === event.target.value) || null)} value={compareRun?.id || ""}><option value="">Compare with earlier run…</option>{agentRuns.filter((run) => run.challengeId === activeRun.challengeId && run.id !== activeRun.id).map((run) => <option key={run.id} value={run.id}>{run.score}% · {new Date(run.startedAt).toLocaleString()}</option>)}</select>}</div>
            {activeRun.revisions?.length ? <div className="revision-list"><div className="section-label">SAVED VERSIONS</div>{activeRun.revisions.map((revision) => <div key={revision.commitHash}><b>{revision.label}</b><code>{revision.commitHash.slice(0, 8)}</code><span>{revision.summary}</span></div>)}</div> : null}
            {compareRun && <div className="comparison"><b>{compareRun.score}% → {activeRun.score}%</b><span>{activeRun.score - compareRun.score > 0 ? "+" : ""}{activeRun.score - compareRun.score} points since selected run</span><button onClick={() => setCompareRun(null)}>CLEAR</button></div>}
            <details className="output-details"><summary>Inspect agent handoff</summary><pre>{activeRun.output || "No final response was returned."}{"\n\nIsolated workspace: "}{activeRun.workspace}</pre></details><div className="lesson-box"><b>LESSONS CARRIED FORWARD</b>{activeRun.lessons.map((lesson) => <p key={lesson}>{lesson}</p>)}</div>
            <label className="feedback-label">COACH THIS AGENT<textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="What should this agent repeat or improve? Feedback informs future rounds." rows={3} /></label><div className="feedback-actions"><span>{saved ? "Coaching saved for future rounds." : "Your coaching is added to later prompts for this specialist."}</span><button onClick={() => void saveFeedback()} disabled={busy || !feedback.trim()}>{busy ? "SAVING…" : "SAVE COACHING"}</button></div>
          </section>}
          {workspaceView && <section className="workspace-browser"><div className="section-label">ISOLATED WORKSPACE FILES</div><div className="workspace-files">{workspaceView.files.map((file) => <button key={file.path} disabled={file.directory} onClick={() => void readWorkspaceFile(file.path)}>{file.directory ? "▸" : "·"} {file.path}</button>)}</div>{workspaceView.content !== undefined && <pre>{workspaceView.content}</pre>}</section>}
          {!activeRun && agentRuns.length > 0 && <section className="history"><div className="section-label">RECENT ROUNDS</div>{agentRuns.slice(0, 5).map((run) => <button key={run.id} onClick={() => setActiveRun(run)}><span className={run.passed ? "history-pass" : "history-fail"}>{run.passed ? "PASS" : "RETRY"}</span><span>{status?.challenges.find((challenge) => challenge.id === run.challengeId)?.title || run.challengeId}</span><small>{new Date(run.startedAt).toLocaleString()}</small></button>)}</section>}
        </div>
      </section>
      <section className="data-panel"><div className="data-head"><div><div className="section-label">MEASURED IMPROVEMENT</div><h2>Training data</h2><p>Per-challenge first score versus latest score. Scores are based on automated checks.</p></div><div className="data-actions"><span>{status?.database}</span><button onClick={() => void draftSkill()} disabled={busy || !draftEligible}>DRAFT SKILL FROM {selected.toUpperCase()} RUNS</button></div></div><div className="metric-strip"><div><small>ROUNDS</small><b>{selectedMetrics?.overall.runs || 0}</b></div><div><small>AVERAGE SCORE</small><b>{selectedMetrics?.overall.averageScore || 0}%</b></div><div><small>PASS RATE</small><b>{selectedMetrics?.overall.passRate || 0}%</b></div>{Object.entries(selectedMetrics?.challenges || {}).map(([id, metric]) => <div className="challenge-metric" key={id}><small>{status?.challenges.find((challenge) => challenge.id === id)?.title || id}</small><b>{metric.baseline}% <i>→</i> {metric.latest}%</b><em className={metric.improvement && metric.improvement > 0 ? "up" : metric.improvement && metric.improvement < 0 ? "down" : "flat"}>{metric.improvement && metric.improvement > 0 ? "+" : ""}{metric.improvement || 0} points · {metric.runs} runs</em></div>)}</div><p className="eligibility-note">{draftEligible ? "Every selected challenge passed twice; a skill draft is available for review." : "To draft a skill: pass each challenge for this agent at least twice, and resolve any failed runs first."}</p>{promotionMessage && <div className="promotion-message">{promotionMessage}</div>}{status?.skills.filter((skill) => skill.agent === selected).map((skill) => <details className="skill-draft" key={skill.id}><summary><b>{skill.name}</b><span>{skill.status.toUpperCase()}</span><small>{skill.sourceRuns.length} source runs</small></summary><pre>{skill.content}</pre>{skill.status === "draft" && <button disabled={busy} onClick={() => void promoteSkill(skill.id)}>REVIEWED · PROMOTE INTO SPYRO</button>}</details>)}</section>
      <footer className="lab-footer"><span>Runs use isolated fixture copies. Failed workspaces stay available for review.</span><span>Feedback informs prompts; promotion creates a skill under ~/.claude-free/skills for Spyro to load. Model weights are unchanged.</span><span>Stored in {status?.dataDir || "local lab data"}</span></footer>
    </main>
  </div>;
}
