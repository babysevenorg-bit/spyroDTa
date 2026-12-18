import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentInfo, SubagentActivity } from "../types";
import { Icon } from "./Icon";

export type AgentProfile = AgentInfo & {
  tools?: string[];
  model?: string;
};

export type RunKind = "build" | "debug" | "review" | "test" | "research" | "ideas";

const RUN_COPY: Record<RunKind, { title: string; hint: string; placeholder: string; icon: "edit" | "bug" | "eye" | "terminal" | "search" | "sparkles" }> = {
  build: { title: "Build or change something", hint: "The agent inspects the project, edits its isolated copy, and reports the files and checks.", placeholder: "Describe what you want built or changed…", icon: "edit" },
  debug: { title: "Find and fix a problem", hint: "Give it the error or unexpected behavior. It will trace the cause, make a repair, and verify it.", placeholder: "What is broken? Paste the error or describe the behavior…", icon: "bug" },
  review: { title: "Review the project", hint: "The agent inspects the code and returns prioritized findings with file locations. It will not change files.", placeholder: "What should it review? Leave blank for a project review…", icon: "eye" },
  test: { title: "Run checks and tests", hint: "It discovers the project’s real check commands, runs relevant ones, and reports exact results.", placeholder: "What area should it check? Leave blank for project-wide checks…", icon: "terminal" },
  research: { title: "Research a technical question", hint: "The agent can inspect this project and use its available research tools to compare options and cite sources.", placeholder: "What should it investigate?…", icon: "search" },
  ideas: { title: "Explore and shape an idea", hint: "It grounds suggestions in the project and can turn the direction you choose into a real task.", placeholder: "What do you want to improve or explore?…", icon: "sparkles" },
};

const QUICK_PROMPTS: Record<RunKind, string[]> = {
  build: ["Add a simple feature to this project and explain the files changed.", "Improve the UI layout and make it responsive."],
  debug: ["Find why the app fails to start and fix it.", "Investigate this error and propose a concrete fix."],
  review: ["Review this project for bugs, security issues, and regressions.", "Review the most recent changes and list actionable findings."],
  test: ["Run the relevant tests/checks and report failures.", "Check build, lint, and tests for this project."],
  research: ["Compare the best implementation options for this feature and cite sources.", "Research the root cause and recommend the safest approach."],
  ideas: ["Suggest 3 high-impact improvements for this project.", "Turn this idea into a small implementation plan."],
};

const ACTIONS = Object.keys(RUN_COPY) as RunKind[];

const AGENT_WORK: Record<string, string> = {
  kiki: "Improves the full user journey, interface clarity, accessibility, and responsive states. Build runs return reviewable UI changes; review runs return prioritized findings.",
  max: "Traces bugs to their cause and delivers scoped implementation fixes, integrations, and evidence from relevant checks.",
  nexus: "Maps architecture, dependencies, technical options, and edge cases into evidence based recommendations and integration notes.",
};

export function AgentStudio({
  cwd,
  onBack,
  onLaunch,
  work,
  onOpenWorkspace,
  busy,
}: {
  cwd: string;
  onBack: () => void;
  onLaunch: (profile: AgentProfile, kind: RunKind, request: string) => void;
  work?: SubagentActivity | null;
  onOpenWorkspace?: (path: string) => void;
  busy: boolean;
}) {
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [availableTools, setAvailableTools] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedName, setSelectedName] = useState("");
  const [kind, setKind] = useState<RunKind>("build");
  const [request, setRequest] = useState("");
  const [workFiles, setWorkFiles] = useState<{ path: string; status: string; supported: boolean; diff: string }[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [workMessage, setWorkMessage] = useState("");
  const [workLoading, setWorkLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const selectedRunRef = useRef("");

  const loadWorkFiles = async () => {
    if (!work?.workspaceDir) return;
    setWorkLoading(true);
    try {
      const response = await fetch(`/api/agent-workspace?workspace=${encodeURIComponent(work.workspaceDir)}&source=${encodeURIComponent(work.sourceDir || cwd)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not inspect agent changes.");
      const files = Array.isArray(data.files) ? data.files : [];
      setWorkFiles(files);
      setSelectedFiles((current) => {
        if (selectedRunRef.current !== work.id) {
          selectedRunRef.current = work.id;
          return files.filter((file: any) => file.supported).map((file: any) => file.path);
        }
        return current.filter((path) => files.some((file: any) => file.path === path));
      });
    } catch (error: any) {
      setWorkMessage(error?.message || "Could not inspect agent changes.");
    } finally {
      setWorkLoading(false);
    }
  };

  useEffect(() => {
    if (work?.status === "complete" && work.workspaceDir) void loadWorkFiles();
  }, [work?.id, work?.status, work?.workspaceDir]);

  const applySelected = async () => {
    if (!work?.workspaceDir || !selectedFiles.length || applying) return;
    setApplying(true);
    setWorkMessage("");
    try {
      const response = await fetch(`/api/agent-workspace?workspace=${encodeURIComponent(work.workspaceDir)}&source=${encodeURIComponent(work.sourceDir || cwd)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: selectedFiles }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not apply agent changes.");
      const applied = Array.isArray(data.applied) ? data.applied : [];
      const conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      setSelectedFiles((current) => current.filter((path) => !applied.includes(path)));
      await loadWorkFiles();
      setWorkMessage(`${applied.length} file${applied.length === 1 ? "" : "s"} applied${conflicts.length ? ` · ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} skipped because the original changed` : ""}${skipped.length ? ` · ${skipped.length} unsupported change${skipped.length === 1 ? "" : "s"} skipped` : ""}.`);
    } catch (error: any) {
      setWorkMessage(error?.message || "Could not apply agent changes.");
    } finally {
      setApplying(false);
    }
  };

  const refresh = async (select?: string) => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/agent-profiles", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load agent profiles.");
      const next: AgentProfile[] = Array.isArray(data.agents) ? data.agents : [];
      setProfiles(next);
      setAvailableTools(Array.isArray(data.availableTools) ? data.availableTools : []);
      setSelectedName((current) => select || (next.some((p) => p.name === current) ? current : next[0]?.name || ""));
    } catch (error: any) {
      setLoadError(error?.message || "Could not load agent profiles.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const selected = profiles.find((profile) => profile.name === selectedName) || null;
  const workSummary = selected ? AGENT_WORK[selected.name.toLowerCase()] : undefined;
  const selectedTools = useMemo(() => selected?.tools?.length ? selected.tools : availableTools, [selected, availableTools]);

  const capabilities = useMemo(() => {
    const has = (...tools: string[]) => tools.some((tool) => selectedTools.includes(tool));
    return [
      has("read_file", "grep", "glob") && { icon: "file" as const, label: "Inspect project files" },
      has("write_file", "edit_file", "multi_edit") && { icon: "edit" as const, label: "Create and edit files" },
      has("bash", "test_runner") && { icon: "terminal" as const, label: "Run commands and checks" },
      has("web_search", "webfetch", "browser") && { icon: "search" as const, label: "Research docs and the web" },
      has("code_review", "git_diff", "git_status") && { icon: "eye" as const, label: "Review code and changes" },
      has("generate_image", "edit_image") && { icon: "image" as const, label: "Create visual assets" },
    ].filter(Boolean) as { icon: "file" | "edit" | "terminal" | "search" | "eye" | "image"; label: string }[];
  }, [selectedTools]);

  const getLaunchRequest = () => {
    if (request.trim()) return request.trim();
    if (kind === "test") return "Inspect the project, identify its real test and check commands, run the relevant checks, and report each result and failure clearly.";
    if (kind === "review") return "Review the active project for correctness, security, maintainability, and likely regressions. Do not modify files. Return only actionable findings, ordered by severity, with file and line references. If you find no issues, say what you inspected and the limits of the review.";
    return "";
  };

  const launch = () => {
    const task = getLaunchRequest();
    if (!selected || busy || !task) return;
    onLaunch(selected, kind, task);
  };

  return (
    <section className="agent-studio">
      <div className="agent-studio-glow" />
      <header className="agent-studio-topline">
        <button className="agent-studio-back" onClick={onBack}><Icon name="arrow" size={15} /> Back to workspace</button>
        <span className="agent-studio-live"><i /> BETA AGENT STUDIO</span>
        <button className="agent-studio-refresh" onClick={() => void refresh()} disabled={loading} title="Refresh agent profiles">↻</button>
      </header>

      <div className="agent-studio-heading">
        <div>
          <div className="agent-studio-eyebrow">SPYRO · SPECIALIST WORKSPACES</div>
          <h1>Meet your agents.</h1>
          <p>Pick a specialist, give it a real task, and watch the run in chat. Build/debug run in an isolated copy; review stays read-only.</p>
        </div>
        <div className="agent-studio-project"><span>ACTIVE PROJECT</span><strong title={cwd}>{cwd || "Choose a project"}</strong></div>
      </div>

      {loadError && <div className="agent-studio-error">{loadError} <button onClick={() => void refresh()}>Retry</button></div>}

      <div className="agent-studio-layout">
        <aside className="agent-studio-roster">
          <div className="agent-studio-roster-head"><span>AVAILABLE AGENTS</span></div>
          {loading ? <div className="agent-studio-empty small">Loading real agent profiles…</div> : profiles.length === 0 ? (
            <div className="agent-studio-empty"><div className="agent-studio-empty-mark"><Icon name="sparkles" size={20} /></div><strong>No agent profiles found</strong><p>Add an agent profile under <code>.claude/agents</code> in this project or <code>~/.claude-free/agents</code>.</p></div>
          ) : profiles.map((profile) => (
            <button key={profile.name} className={`agent-studio-agent${profile.name === selectedName ? " active" : ""}`} onClick={() => setSelectedName(profile.name)}>
              <span className="agent-studio-avatar">{profile.avatar ? <img src={profile.avatar} alt="" /> : profile.name.slice(0, 1).toUpperCase()}</span>
              <span className="agent-studio-agent-copy"><strong>{profile.name}</strong><small>{profile.title || profile.description}</small></span>
              <Icon name="chevron" size={14} />
            </button>
          ))}
          <div className="agent-studio-roster-foot"><span className="agent-studio-lock"><Icon name="lock" size={13} /> Configured profiles</span><small>Loaded from project, Spyro, and plugins</small></div>
        </aside>

        <main className="agent-studio-main">
          {selected ? (
            <>
              <div className="agent-studio-profile-head">
                <div className="agent-studio-avatar large">{selected.avatar ? <img src={selected.avatar} alt="" /> : selected.name.slice(0, 1).toUpperCase()}</div>
                <div className="agent-studio-profile-title"><div><span className="agent-beta-pill">BETA</span>{selected.model && <span className="agent-studio-model">{selected.model}</span>}</div><h2>{selected.name}</h2><p>{selected.title || selected.description}</p><div className="agent-studio-traits">{(selected.traits || []).map((trait) => <span key={trait}>{trait}</span>)}</div></div>
              </div>
              <div className="agent-studio-workspace">
                <div className="agent-studio-brief"><div className="agent-studio-orbit"><span>{selected.name.slice(0, 1).toUpperCase()}</span><i /><b /></div><div><span>WHAT {selected.name.toUpperCase()} DELIVERS</span><p>{workSummary || selected.description}</p></div></div>
                <div className="agent-studio-capability-list" aria-label={`${selected.name} capabilities`}>
                  {capabilities.map((capability) => <span key={capability.label}><Icon name={capability.icon} size={14} />{capability.label}</span>)}
                </div>
                <div className="agent-studio-run-card">
                  <div className="agent-studio-section-head"><div><span>CHOOSE AN ACTION</span><h3>{RUN_COPY[kind].title}</h3></div><span className="agent-studio-scope"><Icon name="lock" size={13} /> {cwd ? "Separate project copy" : "Choose a project first"}</span></div>
                  <div className="agent-studio-run-tabs">{ACTIONS.map((option) => <button key={option} className={kind === option ? "active" : ""} onClick={() => setKind(option)}><Icon name={RUN_COPY[option].icon} size={14} />{RUN_COPY[option].title.replace(" something", "").replace(" the project", "")}</button>)}</div>
                  <p>{RUN_COPY[kind].hint}</p>
                  <div className="agent-studio-quick-prompts" aria-label="Quick prompts">
                    {QUICK_PROMPTS[kind].map((prompt) => (
                      <button key={prompt} type="button" onClick={() => setRequest(prompt)}>{prompt}</button>
                    ))}
                  </div>
                  <textarea value={request} onChange={(e) => setRequest(e.target.value)} placeholder={RUN_COPY[kind].placeholder} rows={3} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) launch(); }} />
                  <div className="agent-studio-run-foot"><small>⌘/Ctrl + Enter to start · progress and tool activity appear in chat</small><button disabled={busy || !cwd || !getLaunchRequest()} onClick={launch}>{busy ? "Spyro is busy" : "Start " + RUN_COPY[kind].title.toLowerCase()}<Icon name="arrow" size={14} /></button></div>
                </div>
              </div>
            </>
          ) : loading ? <div className="agent-studio-loading"><span /><span /><span />Loading your agents</div> : <div className="agent-studio-empty main-empty"><Icon name="sparkles" size={26} /><h2>Beta agents are not available yet</h2><p>Check back when the developer-managed roster is ready.</p></div>}
        </main>
      </div>
      {work?.workspaceDir && work.status !== "working" && (
        <section className="agent-studio-review" aria-label="Review agent work">
          <div className="agent-studio-section-head"><div><span>AGENT WORK</span><h3>{work.name}: {work.status === "complete" ? "Review and use the result" : work.status === "cancelled" ? "Run stopped" : "Run ended"}</h3></div>
            <div className="agent-studio-review-actions"><button onClick={() => onOpenWorkspace?.(work.workspaceDir!)}>Open isolated project</button><button onClick={() => void loadWorkFiles()} disabled={workLoading}>Refresh</button></div>
          </div>
          <p className="agent-studio-review-copy">Choose completed files to copy into the active project. Spyro skips files whose originals have changed since the agent started. Deleted files are shown for review but are not copied.</p>
          {workLoading ? <p>Loading changed files…</p> : workFiles.length ? <>
            <div className="agent-studio-changed-files">{workFiles.map((file) => <details key={file.path}>
              <summary><label onClick={(event) => event.stopPropagation()}><input type="checkbox" disabled={!file.supported} checked={selectedFiles.includes(file.path)} onChange={(event) => setSelectedFiles((current) => event.target.checked ? [...current, file.path] : current.filter((path) => path !== file.path))} /> <code>{file.path}</code></label><span>{file.supported ? file.status : "deleted · review only"}</span></summary>
              {file.diff && <pre>{file.diff}</pre>}
            </details>)}</div>
            <div className="agent-studio-review-foot"><span>{selectedFiles.length} of {workFiles.length} files selected{workMessage ? ` · ${workMessage}` : ""}</span><button disabled={!selectedFiles.length || applying} onClick={() => void applySelected()}>{applying ? "Applying…" : "Apply selected files to project"}</button></div>
          </> : <p className="agent-studio-review-copy">No uncommitted file changes were found in this run.</p>}
          {workMessage && !workFiles.length && <p className="agent-studio-review-copy">{workMessage}</p>}
        </section>
      )}
      {work && (
        <div className={`agent-studio-live-run ${work.status}`}>
          <span className="agent-studio-live-dot" />
          <strong>{work.name}</strong>
          <span>{work.status === "working" ? (work.activity?.detail || work.description || "Working…") : work.status}</span>
          {work.workspaceDir && <button onClick={() => onOpenWorkspace?.(work.workspaceDir!)}>Open workspace</button>}
        </div>
      )}
      <footer className="agent-studio-footer"><span><Icon name="lock" size={13} /> Runs use Spyro’s existing tool permissions and approval flow.</span><span>Beta agents may use additional model tokens.</span></footer>
    </section>
  );
}
