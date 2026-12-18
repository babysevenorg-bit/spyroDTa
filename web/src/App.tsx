import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { AgentWorkspace, AttachedDocument, AttachedImage, ChatItem, McpServerInfo, SessionMeta } from "./types";
import { useAgent } from "./useAgent";
import { decideRestore } from "./lib/onboarding";
import { Markdown } from "./components/Markdown";
import { ArtifactCard } from "./components/ArtifactCard";
import { OpenChatCutPanel } from "./components/OpenChatCutPanel";
import { ToolCard } from "./components/ToolCard";
import { WebImageGallery, WebVideoGallery } from "./components/WebImages";
import { ApprovalDialog } from "./components/ApprovalDialog";
import { AskDialog } from "./components/AskDialog";
import { TodoPanel } from "./components/TodoPanel";
import { TaskPanel } from "./components/TaskPanel";
import { ShellPanel } from "./components/ShellPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { PluginsPanel } from "./components/PluginsPanel";
import { CheckpointsPanel } from "./components/CheckpointsPanel";
import { DragonMark } from "./components/DragonMark";
import { McpOAuthPanel } from "./components/McpOAuthPanel";
import { Onboarding } from "./components/Onboarding";
import { GuidePanel } from "./components/GuidePanel";
import { ErrorDialog, classifyError, type ErrorInfo } from "./components/ErrorDialog";
import { HomeScreen, type HomeTemplate } from "./components/HomeScreen";
import { UrlCards, useFoundUrls } from "./components/UrlCards";
import { PreviewPanel } from "./components/PreviewPanel";
import { Welcome, AccountScreen } from "./components/Welcome";
import { ThreeWays, ModeIntro, SpyroExperienceChoice, cardFor, type Mode } from "./components/OnboardingFlow";
import { MentionMenu, detectMention, filterFiles, type FileHit } from "./components/MentionMenu";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { ProjectPicker } from "./components/ProjectPicker";
import { ThinkingBlock } from "./components/ThinkingBlock";
import { IdeShell } from "./components/IdeShell";
import { IdeOpenFolder } from "./components/IdeOpenFolder";
import { useIdeSettings, IdeSettingsPanel } from "./components/IdeSettings";
import { IdeTitleBar } from "./components/IdeTitleBar";
import { FolderPicker } from "./components/FolderPicker";
import { FileTree } from "./components/FileTree";
import { FileViewer } from "./components/FileViewer";
import { Icon } from "./components/Icon";
import { AgentWorkPhone } from "./components/AgentWorkPhone";
import { AgentStudio, type AgentProfile, type RunKind } from "./components/AgentStudio";
import { PublishPanel } from "./components/PublishPanel";
import { ChatModelPicker } from "./components/ChatModelPicker";
import { ReaGuide } from "./components/ReaGuide";
import { looksLikeWorkflowRequest, WorkflowStarter } from "./components/WorkflowStarter";

function TeamLiveChat({ name, text }: { name: string; text: string }) {
  const chatRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useEffect(() => {
    const chat = chatRef.current;
    if (chat && following.current) chat.scrollTop = chat.scrollHeight;
  }, [text]);
  return (
    <div
      ref={chatRef}
      className="team-member-output"
      aria-label={`${name} live chat`}
      onScroll={(event) => {
        const chat = event.currentTarget;
        following.current = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 24;
      }}
    >
      {text}
    </div>
  );
}

function BuildProjectsDrawer({
  onClose,
  onOpen,
  onResume,
  recentBuilds,
  onNew,
  busy,
}: {
  onClose: () => void;
  onOpen: (path: string) => void;
  onResume: (id: string) => void;
  recentBuilds: SessionMeta[];
  onNew: () => void;
  busy: boolean;
}) {
  const [projects, setProjects] = useState<Array<{ name: string; path: string; fileCount?: number; cover?: string }>>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    fetch("/api/projects").then((response) => response.json()).then((data) => {
      if (live) setProjects(data.projects || []);
    }).catch(() => undefined).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  const visible = projects.filter((project) => project.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <aside className="build-projects-drawer" aria-label="Projects">
      <div className="build-projects-head">
        <button type="button" className="build-projects-close" onClick={onClose} aria-label="Close projects">×</button>
        <h2>Projects</h2>
        <button type="button" className="build-projects-new" onClick={onNew} disabled={busy}><Icon name="plus" size={14} /> New</button>
      </div>
      <label className="build-projects-search"><Icon name="search" size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects…" /></label>
      <div className="build-projects-list">
        {recentBuilds.length > 0 && <section className="build-projects-recent">
          <h3>Continue a build</h3>
          {recentBuilds.slice(0, 5).map((session) => (
            <button type="button" className="build-project-card" key={session.id} onClick={() => onResume(session.id)} disabled={busy}>
              <span className="build-project-cover"><span>↻</span></span>
              <strong>{session.title || "Untitled build"}</strong>
              <small>{session.messageCount} messages · {new Date(session.updatedAt).toLocaleDateString()}</small>
            </button>
          ))}
        </section>}
        {loading ? <p className="build-projects-empty">Loading projects…</p> : visible.length ? visible.map((project) => (
          <button type="button" className="build-project-card" key={project.path} onClick={() => onOpen(project.path)} title={project.path}>
            <span className="build-project-cover">{project.cover ? <img src={`/preview/?path=${encodeURIComponent(project.cover)}`} alt="" loading="lazy" /> : <span>{(project.name.trim().match(/[a-z0-9]/i)?.[0] || "?").toUpperCase()}</span>}</span>
            <strong>{project.name}</strong>
            <small>{project.fileCount ? `${project.fileCount} files` : "Project"}</small>
          </button>
        )) : <p className="build-projects-empty">{projects.length ? "No matching projects." : "No projects in this workspace yet."}</p>}
      </div>
    </aside>
  );
}

function ScraplingCard() {
  const [scrapling, setScrapling] = useState<{ enabled: boolean; status: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = () => fetch("/api/scrapling").then((response) => response.json()).then(setScrapling).catch(() => {});
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, []);
  const toggle = async () => {
    if (!scrapling) return;
    setBusy(true);
    try {
      const response = await fetch("/api/scrapling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !scrapling.enabled }),
      });
      const result = await response.json();
      if (response.ok) setScrapling(result);
      else setScrapling({ ...scrapling, error: result.error || "Could not update Scrapling." });
    } catch {
      setScrapling({ ...scrapling, error: "Could not reach Spyro's local server." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="connector-card">
      <div className="connector-card-main">
        <span className="connector-card-icon"><Icon name="network" size={20} /></span>
        <div className="connector-card-copy">
          <strong>Scrapling · web research</strong>
          <span>Extract information from public websites, including JavaScript-rendered pages.</span>
        </div>
        <span className={`connector-status${scrapling?.status === "ready" ? " connected" : scrapling?.status === "error" ? " unavailable" : ""}`}>
          <i />{!scrapling ? "Checking" : !scrapling.enabled ? "Off" : scrapling.status === "ready" ? "Ready" : scrapling.status === "installing" ? "Setting up · first run" : scrapling.status === "error" ? "Setup failed" : "Preparing"}
        </span>
      </div>
      <p className="connector-card-help">
          {scrapling && !scrapling.enabled
          ? "Scrapling is off. Turn it on to enable website research and crawling."
          : scrapling?.error
          ? `Setup error: ${scrapling.error}. Check that Python 3.10+ and network access are available, then restart Spyro.`
          : scrapling?.status === "installing"
            ? "Spyro is installing Scrapling and its browser in a separate local environment. This may take a few minutes the first time."
            : scrapling?.status === "ready"
              ? "Available in chat and Build by default. Spyro installs and runs it locally; requests go to the websites you ask it to research."
              : "Enabled by default. Spyro will set up Scrapling locally so you can use it without adding a connector."}
      </p>
      <div className="connector-card-actions">
        <button className="composer-chip" disabled={busy || !scrapling} onClick={() => void toggle()}>
          {busy ? "Saving…" : scrapling?.enabled ? "Turn off Scrapling" : "Turn on Scrapling"}
        </button>
      </div>
    </article>
  );
}

function HomeView({
  screen,
  onOpenMaxBuilder,
  onOpenInChat,
  onCreateNew,
  onStartIdea,
  onUseTemplate,
  onFiles,
  attachments,
  onRemoveAttachment,
  uploadsPending,
  onOpenSettings,
  busy,
  provider,
  folder,
  mcpServers,
  onOpenVideo,
  onRefreshMcp,
  onOpenMcpOAuth,
  onOpenAgents,
}: {
  screen: "choose" | "build";
  /** Open the OpenHands-powered Spyro Max Beta workspace. */
  onOpenMaxBuilder: () => void;
  onOpenInChat: (path: string) => void;
  onCreateNew: () => void;
  onStartIdea: (text: string, mode: "idea" | "chat", template?: HomeTemplate, referenceUrl?: string) => void;
  onUseTemplate: (template: HomeTemplate) => void;
  onFiles: (files: FileList | File[]) => void;
  attachments: string[];
  onRemoveAttachment: (index: number) => void;
  uploadsPending: boolean;
  onOpenSettings: () => void;
  busy: boolean;
  provider: string;
  folder?: string;
  mcpServers: McpServerInfo[];
  onOpenVideo: () => void;
  onRefreshMcp: () => void;
  onOpenMcpOAuth: () => void;
  onOpenAgents: () => void;
}) {
  const [tab, setTab] = useState<"idea" | "projects" | "connectors" | "apps" | "automations">("idea");
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [projects, setProjects] = useState<any[]>([]);
  const [maxProjects, setMaxProjects] = useState<any[]>([]);
  const [projectOwnerFilter, setProjectOwnerFilter] = useState<"all"|"main"|"max">("all");
  const [root, setRoot] = useState("");
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [installingConnector, setInstallingConnector] = useState<string | null>(null);
  const [connectorError, setConnectorError] = useState("");
  const [n8nUrl, setN8nUrl] = useState("http://127.0.0.1:5678/mcp-server/http");
  const [n8nApiKey, setN8nApiKey] = useState("");
  const [n8nBusy, setN8nBusy] = useState(false);
  const [n8nMessage, setN8nMessage] = useState("");
  const [showN8nPanel, setShowN8nPanel] = useState(false);
  const [customMcpName, setCustomMcpName] = useState("");
  const [customMcpJson, setCustomMcpJson] = useState(`{
  "type": "stdio",
  "command": "npx",
  "args": ["-y", "@modelcontextprotocol/server-example"]
}`);
  const [customMcpBusy, setCustomMcpBusy] = useState(false);
  const [customMcpMsg, setCustomMcpMsg] = useState("");
  const [spyroNodeToken, setSpyroNodeToken] = useState("");
  const [spyroNodeEndpoint, setSpyroNodeEndpoint] = useState("");

  useEffect(() => {
    if (screen === "build") setTab("idea");
  }, [screen]);

  const installConnector = async (id: string) => {
    setInstallingConnector(id);
    setConnectorError("");
    try {
      const response = await fetch("/api/mcp/catalog/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not add connector.");
      onRefreshMcp();
    } catch (error) {
      setConnectorError(error instanceof Error ? error.message : "Could not add connector.");
    } finally {
      setInstallingConnector(null);
    }
  };

  const addCustomMcp = async () => {
    setCustomMcpBusy(true); setCustomMcpMsg(""); setConnectorError("");
    try {
      const name = customMcpName.trim();
      let config: any;
      try { config = JSON.parse(customMcpJson); } catch { throw new Error("Config must be valid JSON."); }
      // allow pasting full {mcpServers:{...}} or {"name":{...}} or a single server config
      const body = config?.mcpServers
        ? { mcpServers: config.mcpServers }
        : (config?.type || config?.command || config?.url || config?.args)
          ? (name ? { name, config } : (() => { throw new Error("MCP name is required for a single server config."); })())
          : { mcpServers: config }; // map of name->config
      const r = await fetch("/api/mcp/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not add MCP.");
      setCustomMcpMsg(`Added: ${(d.added || [name || "mcp"]).join(", ")}. Reloading…`);
      setCustomMcpName("");
      onRefreshMcp();
    } catch (e: any) {
      setCustomMcpMsg(e?.message || "Could not add MCP.");
    } finally { setCustomMcpBusy(false); }
  };

  const removeMcp = async (name: string) => {
    if (!confirm(`Remove MCP server "${name}"?`)) return;
    setConnectorError("");
    try {
      const r = await fetch("/api/mcp/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not remove MCP.");
      onRefreshMcp();
    } catch (e: any) { setConnectorError(e?.message || "Could not remove MCP."); }
  };

  const configureN8n = async () => {
    setN8nBusy(true);
    setN8nMessage("");
    setConnectorError("");
    try {
      const response = await fetch("/api/mcp/n8n/configure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: n8nUrl, apiKey: n8nApiKey }),
      });
      const result = await response.json();
      setN8nMessage(result.message || result.error || "n8n connection updated.");
      if (result.configured) setN8nApiKey("");
      if (result.configured) onRefreshMcp();
    } catch (error) {
      setConnectorError(error instanceof Error ? error.message : "Could not connect to n8n.");
    } finally {
      setN8nBusy(false);
    }
  };

  const createSpyroNodeToken = async () => {
    setN8nBusy(true);
    setN8nMessage("");
    try {
      const response = await fetch("/api/spyro/agent-token", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create Spyro node token.");
      setSpyroNodeToken(result.token);
      setSpyroNodeEndpoint(result.endpoint);
      setN8nMessage("Token created. Copy it into the Spyro API credential in n8n; generating another token replaces this one.");
    } catch (error) {
      setN8nMessage(error instanceof Error ? error.message : "Could not create Spyro node token.");
    } finally {
      setN8nBusy(false);
    }
  };

  useEffect(() => {
    let dead = false;
    Promise.all([
      fetch("/api/projects").then((r) => r.json()).catch(() => ({ projects: [], root: "" })),
      fetch("/api/conversations?limit=20").then((r) => r.ok ? r.json() : { results: [] }).catch(() => ({ results: [] })),
    ]).then(([j, m]: any[]) => {
      if (dead) return;
      setProjects(j.projects || []);
      setRoot(j.root || j.cwd || "");
      const results = Array.isArray(m?.results) ? m.results : (Array.isArray(m) ? m : []);
      setMaxProjects(results.map((c:any) => ({ id: c.id, title: c.title || c.name || 'Max conversation', path: c.selected_repository || '', updated_at: c.updated_at || c.created_at })));
    }).finally(() => !dead && setLoading(false));
    return () => { dead = true; };
  }, []);

  const shown = projects.filter(
    (p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()),
  );

  const openProject = (project: { path: string; origin?: string }) => {
    onOpenInChat(project.path);
  };

  const IdeaBox = () => (
    <div className="home-idea-box">
      <HomeScreen
        onSubmit={onStartIdea}
        onUseTemplate={onUseTemplate}
        busy={busy}
        provider={provider}
        providerLabel={provider}
        folder={folder}
        onFiles={onFiles}
        attachments={attachments}
        onRemoveAttachment={onRemoveAttachment}
        uploadsPending={uploadsPending}
        allowModeChoice={screen === "choose"}
        onOpenBuilder={onOpenMaxBuilder}
        recentProjects={projects.slice(0, 4)}
        onOpenProject={openProject}
      />
    </div>
  );

  if (screen === "build") {
    return <div className="build-now-screen"><IdeaBox /></div>;
  }

  const ProjectsTab = () => (
    <div className="projects-tab">
      <div className="projects-head">
        <span className="projects-mark"><DragonMark size={22} /></span>
        <div className="projects-titles">
          <h2>Your projects</h2>
          <span className="projects-root" title={root}>{root || "no folder chosen"}</span>
        </div>
        <input
          className="projects-search"
          placeholder="Filter…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="projects-new" onClick={onCreateNew} disabled={busy}>New project</button>
      </div>
      <div style={{display:'flex',gap:8,margin:'8px 0 14px',flexWrap:'wrap'}}>
        {([
          ['all','All'],
          ['main','Served by Spyro Main'],
          ['max','Served by Spyro Max'],
        ] as const).map(([id,label]) => (
          <button key={id} onClick={()=>setProjectOwnerFilter(id)} style={{fontSize:12,padding:'6px 10px',borderRadius:999,background:projectOwnerFilter===id?'#1f1f25':'transparent',border:'1px solid #333',opacity:projectOwnerFilter===id?1:.75,color:'inherit',cursor:'pointer'}}>{label}</button>
        ))}
      </div>

      {loading ? (
        <div className="projects-empty">Looking for projects…</div>
      ) : (
        <>
          {(projectOwnerFilter === 'all' || projectOwnerFilter === 'main') && (
            <>
              <div style={{fontSize:12,opacity:.7,margin:'6px 0 8px'}}>Spyro Main projects</div>
              {shown.length === 0 ? (
                <div className="projects-empty">
                  {projects.length === 0
                    ? "No Spyro Main projects found in this folder."
                    : `Nothing matches “${q}”.`}
                </div>
              ) : (
                <div className="projects-grid">
                  {shown.map((p) => {
                    const nameChars: string[] = p.name.split("");
                    const hue = nameChars.reduce((a: number, c: string) => a * 31 + c.charCodeAt(0), 0) % 360;
                    const initial = (p.name.trim().match(/[a-z0-9]/i)?.[0] || p.name.trim().charAt(0) || "?").toUpperCase();
                    const coverUrl = p.cover ? `/preview/?path=${encodeURIComponent(p.cover)}` : "";
                    return (
                    <button
                      key={`main-${p.path}`}
                      className="proj-card"
                      onClick={() => onOpenInChat(p.path)}
                      title={p.path}
                    >
                      <div className="proj-art" style={coverUrl ? { backgroundImage: `linear-gradient(180deg, rgba(0,0,0,.08), rgba(0,0,0,.45)), url("${coverUrl}")`, backgroundSize: "cover", backgroundPosition: "center" } : { background: `linear-gradient(135deg, hsl(${hue} 42% 30%), hsl(${(hue + 48) % 360} 38% 18%))` }}>
                        {!coverUrl && <span className="proj-art-initials">{initial}</span>}
                        <span className="proj-kind">{(p.markers.join(",").includes("package.json")||p.markers.join(",").includes("index.html"))?"Web":p.markers.join(",").includes("pyproject")||p.markers.join(",").includes("requirements")?"Python":p.markers.join(",").includes("Cargo.toml")?"Rust":p.markers.join(",").includes("go.mod")?"Go":p.markers.join(",").includes("pom.xml")||p.markers.join(",").includes("build.gradle")?"Java":"Project"}</span>
                        <span className="proj-origin" style={{position:'absolute',top:8,left:8,fontSize:10,padding:'2px 6px',borderRadius:999,background:'rgba(0,0,0,.45)'}}>Main</span>
                      </div>
                      <div className="proj-meta">
                        <span className="proj-name">{p.name}</span>
                        <span className="proj-sub">
                          {(p.mtime ? (()=>{const s=Math.floor((Date.now()-p.mtime)/1000);if(s<60)return"just now";if(s<3600)return`${Math.floor(s/60)}m ago`;if(s<86400)return`${Math.floor(s/3600)}h ago`;if(s<86400*30)return`${Math.floor(s/86400)}d ago`;return new Date(p.mtime).toLocaleDateString();})() : "")}
                          {p.fileCount ? ` · ${p.fileCount} files` : ""}
                          {p.isGit ? " · git" : ""}
                        </span>
                      </div>
                    </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {(projectOwnerFilter === 'all' || projectOwnerFilter === 'max') && (
            <>
              <div style={{fontSize:12,opacity:.7,margin:'18px 0 8px'}}>Spyro Max projects / conversations</div>
              {maxProjects.filter((p:any)=>!q.trim() || (p.title||'').toLowerCase().includes(q.trim().toLowerCase())).length === 0 ? (
                <div className="projects-empty">No Spyro Max conversations found yet.</div>
              ) : (
                <div className="projects-grid">
                  {maxProjects.filter((p:any)=>!q.trim() || (p.title||'').toLowerCase().includes(q.trim().toLowerCase())).map((p:any) => (
                    <button key={`max-${p.id}`} className="proj-card" onClick={() => { window.location.assign((window.location.port === '5173' ? `http://127.0.0.1:8791/max-ui/conversations/${p.id}` : `${window.location.origin}/max-ui/conversations/${p.id}`)); }} title={p.path || p.id}>
                      <div className="proj-art" style={{ background: 'linear-gradient(135deg, #3b1d6a, #111827)' }}>
                        <span className="proj-art-initials">{(p.title||'M').trim().charAt(0).toUpperCase()}</span>
                        <span className="proj-kind">Max</span>
                      </div>
                      <div className="proj-meta">
                        <span className="proj-name">{p.title || 'Max conversation'}</span>
                        <span className="proj-sub">{p.updated_at ? new Date(p.updated_at).toLocaleString() : 'Spyro Max'}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );

  const AutomationsTab = () => {
    const [items, setItems] = useState<any[]>([]);
    const [goal, setGoal] = useState("Find one realistic way I can earn money this week in my niche and prepare the assets.");
    const [scope, setScope] = useState("");
    const [days, setDays] = useState(7);
    const [durationMinutes, setDurationMinutes] = useState(1);
    const [template, setTemplate] = useState<"one_minute_test"|"weekly_opportunity_scout"|"research_week">("one_minute_test");
    const [testMode, setTestMode] = useState(true);
    const [tgToken, setTgToken] = useState("");
    const [tgChat, setTgChat] = useState("");
    const [tg, setTg] = useState<any>(null);
    const [wa, setWa] = useState<any>(null);
    const [access, setAccess] = useState<any>(null);
    const [personalPass, setPersonalPass] = useState('');
    const [globalPass, setGlobalPass] = useState('');
    const [agents, setAgents] = useState<any[]>([]);
    const [selectedAgentId, setSelectedAgentId] = useState<string>("");
    const [agentTestMsg, setAgentTestMsg] = useState("Hi, can you introduce yourself and help me?");
    const [agentRoles, setAgentRoles] = useState<any[]>([]);
    const [activeRole, setActiveRole] = useState<string>("");
    const [webAssetRulesEnabled, setWebAssetRulesEnabled] = useState<boolean>(false);
    const [outbox, setOutbox] = useState<any[]>([]);
    const [msg, setMsg] = useState("");
    const [selectedId, setSelectedId] = useState<string>("");
    const [detailTab, setDetailTab] = useState<"plan"|"calendar"|"approvals"|"reports"|"channels"|"settings">("plan");
    const [showCreate, setShowCreate] = useState(true);
    const loadAgents = async () => { try { const r=await fetch('/api/agents',{cache:'no-store'}); const d=await r.json(); const list=d.agents||[]; setAgents(list); setSelectedAgentId((p)=> p && list.find((a:any)=>a.id===p) ? p : (list[0]?.id||"")); } catch {} };
    const loadBrainDefaults = async () => { try { const r=await fetch('/api/agent-roles',{cache:'no-store'}); const d=await r.json(); setAgentRoles(d.roles||[]); setActiveRole(d.active||''); } catch {} try { const r=await fetch('/api/web-asset-rules',{cache:'no-store'}); const d=await r.json(); setWebAssetRulesEnabled(!!d.enabled); } catch {} try { const r=await fetch('/api/automations/outbox',{cache:'no-store'}); const d=await r.json(); setOutbox(d.items||[]); } catch {} };
    const load = async () => {
      try {
        const r=await fetch('/api/automations',{cache:'no-store'}); const d=await r.json();
        const list=d.automations||[]; setItems(list);
        setSelectedId((prev)=> prev && list.find((a:any)=>a.id===prev) ? prev : (list[0]?.id || ""));
        const t=await (await fetch('/api/automations/telegram/config',{cache:'no-store'})).json();
        setTg(t.config); setTgChat((v)=>v || t.config?.allowedChatId||"");
        try { const w=await (await fetch('/api/automations/whatsapp/status',{cache:'no-store'})).json(); setWa(w.whatsapp); } catch {}
        try { const ac=await (await fetch('/api/automations/access',{cache:'no-store'})).json(); setAccess(ac.config); setPersonalPass((v)=>v || (ac.config?.hasPersonalPassword ? '••••••' : '')); setGlobalPass((v)=>v || (ac.config?.hasGlobalPassword ? '••••••' : '')); } catch {}
      } catch {}
    };
    useEffect(()=>{ load(); loadAgents(); loadBrainDefaults(); const t=setInterval(()=>{ load(); }, 5000); return ()=>clearInterval(t); },[]);
    useEffect(()=>{ const onHash=()=>{ if(location.hash==='#automations-agent-studio'){ setDetailTab('settings' as any); setShowCreate(false); setMsg('Agent Studio: connect WhatsApp QR below to test.'); } }; window.addEventListener('hashchange', onHash); onHash(); return ()=>window.removeEventListener('hashchange', onHash); },[]);
    const selected = items.find((a:any)=>a.id===selectedId) || items[0];
    const create = async () => {
      setMsg(""); if(!goal.trim()||!scope.trim()){ setMsg("Enter a scope and goal first."); return; }
      const payload:any = { goal, scope, template, testMode: testMode || template==='one_minute_test' };
      if (template === 'one_minute_test') { payload.durationMinutes = Math.max(1, Number(durationMinutes||1)); payload.days = 1; payload.testMode = true; }
      else { payload.days = Math.max(1, Number(days||7)); payload.durationMinutes = payload.days * 1440; if (!testMode && payload.durationMinutes < 1440) { setMsg("Production minimum is 24 hours. Turn on Test Mode for shorter runs."); return; } }
      const r = await fetch('/api/automations/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const d = await r.json(); if(!r.ok){ setMsg(d.error||"Failed to create automation."); return; }
      setSelectedId(d.automation?.id || ""); setShowCreate(false);
      setMsg(d.telegram?.ok ? "Automation created. Telegram notified." : `Automation created.${d.telegram?.error ? ` Telegram: ${d.telegram.error}` : " Telegram not sent (connect Telegram first)."}`);
      load();
    };
    const saveTg = async () => { setMsg(""); const r = await fetch('/api/automations/telegram/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true, botToken: tgToken || undefined, allowedChatId: tgChat})}); const d = await r.json(); setTg(d.config); setTgToken(""); setMsg("Telegram settings saved."); };
    const testTg = async () => { setMsg(""); const r=await fetch('/api/automations/telegram/test',{method:'POST'}); const d=await r.json(); setMsg(d.ok?"Test message sent to Telegram.":"Telegram test failed: "+(d.error||"")); };
    const toggle = async (a:any) => { await fetch('/api/automations/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:a.id, patch:{status:a.status==='active'?'paused':'active'}})}); load(); };
    const remove = async (a:any) => { if(!confirm(`Delete "${a.name}"? This removes its plan/reports.`)) return; await fetch('/api/automations/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:a.id})}); if(selectedId===a.id) setSelectedId(''); load(); };
    const tasks = selected?.tasks || [];
    const done = tasks.filter((t:any)=>t.status==='done').length;
    const approvals = tasks.filter((t:any)=>t.status==='needs_approval');
    const next = tasks.find((t:any)=>t.status==='needs_approval' || t.status==='pending' || t.status==='running');
    const activeCount = items.filter((a:any)=>a.status==='active').length;
    const pct = tasks.length ? Math.round((done/tasks.length)*100) : 0;
    const slotLabel = (s:string) => s==='morning' ? 'Morning scan' : s==='midday' ? 'Midday action' : s==='evening' ? 'Evening report' : 'Quick run';
    const slotTone = (s:string) => s==='morning' ? '#7dd3fc' : s==='midday' ? '#fbbf24' : s==='evening' ? '#c4b5fd' : '#4ade80';
    const statusColor = (st:string) => st==='done' ? '#4ade80' : st==='running' ? '#60a5fa' : st==='needs_approval' ? '#f59e0b' : st==='blocked' ? '#f87171' : '#8b8b86';
    const dayGroups = Array.from({length: selected?.days || 0}, (_,i)=>i+1).map((day)=>({ day, tasks: tasks.filter((t:any)=>t.day===day) }));
    const fmtTime = (v:string) => { try { return new Date(v).toLocaleString(); } catch { return v; } };
    const fmtDue = (v?:string) => { if(!v) return 'scheduled'; try { const d=new Date(v); return d.toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'}); } catch { return v; } };
    const achievements = (selected?.reports||[]).filter((r:any)=>r.kind==='achievement');
    const calendarDays = (() => {
      if (!selected) return [];
      const start = new Date((selected.startDate||new Date().toISOString().slice(0,10)) + 'T00:00:00');
      const total = Math.max(selected.days || 1, 1);
      return Array.from({length: total}, (_,i)=>{ const d=new Date(start); d.setDate(start.getDate()+i); const dayNum=i+1; const dayTasks=tasks.filter((t:any)=>t.day===dayNum); const doneCount=dayTasks.filter((t:any)=>t.status==='done').length; return { date:d, dayNum, dayTasks, doneCount }; });
    })();

    const Stat = ({label,value,hint,tone}:{label:string;value:string|number;hint:string;tone?:string}) => (
      <div className="auto-stat"><div className="auto-stat-label">{label}</div><div className="auto-stat-value" style={tone?{color:tone}:undefined}>{value}</div><div className="auto-stat-hint">{hint}</div></div>
    );

    return (
      <div className="connectors-tab-panel auto-page">
        <section className="home-connectors" aria-labelledby="auto-title" style={{padding:0, border:'none', background:'transparent'}}>
          <div className="auto-hero">
            <div style={{display:'flex', gap:14, alignItems:'flex-start'}}>
              <span className="home-connectors-mark" aria-hidden="true" style={{marginTop:2}}><Icon name="automation" size={22} /></span>
              <div>
                <div className="auto-kicker">Spyro mission control</div>
                <h2 id="auto-title" className="auto-title">Automations</h2>
                <p className="auto-sub">Real-time agents that work in daily sections. Research, plan, act, report — with phone approvals and progress tracking.</p>
              </div>
            </div>
            <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
              <button className="composer-chip connector-action" onClick={load}><span>Refresh</span></button>
              <button className="btn-send connector-action" onClick={()=>setShowCreate(v=>!v)}><span>{showCreate ? 'Hide form' : '+ New automation'}</span></button>
            </div>
          </div>

          <div className="auto-stats">
            <Stat label="Active automations" value={activeCount} hint={activeCount ? "Running on schedule" : "Create one to start"} tone={activeCount ? '#4ade80' : undefined} />
            <Stat label="Needs approval" value={approvals.length} hint={approvals.length ? "Review before action" : "Nothing blocked"} tone={approvals.length ? '#f59e0b' : undefined} />
            <Stat label="Progress" value={`${done}/${tasks.length || 0}`} hint={tasks.length ? `${pct}% complete` : "No tasks yet"} />
            <Stat label="Achievements" value={achievements.length} hint={achievements.length ? "Milestones unlocked" : "Complete tasks to unlock"} tone={achievements.length ? '#c4b5fd' : undefined} />
          </div>

          <div className="auto-grid">
            <div style={{display:'grid', gap:12}}>
              {showCreate && (
                <div className="auto-card auto-card-pad" style={{background:'linear-gradient(180deg, rgba(217,119,6,0.08), rgba(255,255,255,0.02))'}}>
                  <div style={{display:'flex', justifyContent:'space-between', gap:10, alignItems:'center', marginBottom:12, flexWrap:'wrap'}}>
                    <div className="connector-card-copy"><strong>Create automation</strong><span>Pick a target, set scope, and let Spyro run it in sections.</span></div>
                    <span className="auto-pill" style={{color:'#d97706', borderColor:'rgba(217,119,6,0.35)'}}>{testMode ? 'Test mode' : 'Production'}</span>
                  </div>
                  <div style={{display:'grid', gap:10}}>
                    <div>
                      <label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Target automation</label>
                      <select value={template} onChange={(e)=>{ const v=e.target.value as any; setTemplate(v); if(v==='one_minute_test'){ setTestMode(true); setDurationMinutes(1);} else { setTestMode(false); } }} style={{width:'100%'}}>
                        <option value="one_minute_test">1-Minute Test (Telegram/demo)</option>
                        <option value="weekly_opportunity_scout">Weekly Opportunity Scout (earn/find opportunities)</option>
                        <option value="research_week">Weekly Research Automation (research/report)</option>
                      </select>
                    </div>
                    <div>
                      <label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Scope / niche</label>
                      <input value={scope} onChange={(e)=>setScope(e.target.value)} placeholder="e.g. AI tools for small businesses" />
                    </div>
                    <div>
                      <label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Goal</label>
                      <textarea value={goal} onChange={(e)=>setGoal(e.target.value)} rows={3} placeholder="What should Spyro achieve?" style={{width:'100%', resize:'vertical', lineHeight:1.5}} />
                    </div>
                    <div style={{display:'flex', gap:10, alignItems:'end', flexWrap:'wrap'}}>
                      {template === 'one_minute_test' ? (
                        <div>
                          <label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Test duration (minutes)</label>
                          <input type="number" min={1} max={30} value={durationMinutes} onChange={(e)=>setDurationMinutes(Number(e.target.value||1))} style={{width:120}} />
                        </div>
                      ) : (
                        <div>
                          <label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Duration (days)</label>
                          <input type="number" min={testMode ? 1 : 1} max={30} value={days} onChange={(e)=>setDays(Number(e.target.value||7))} style={{width:120}} />
                        </div>
                      )}
                      <label style={{display:'flex', gap:8, alignItems:'center', fontSize:12, color:'var(--text-dim)', paddingBottom:10}}>
                        <input type="checkbox" checked={testMode || template==='one_minute_test'} disabled={template==='one_minute_test'} onChange={(e)=>setTestMode(e.target.checked)} />
                        Test mode (allows &lt; 24h)
                      </label>
                      <div style={{flex:1, minWidth:180, fontSize:11, color:'var(--text-dim)', lineHeight:1.6}}>
                        {template==='one_minute_test' ? 'Runs a quick 1-minute demo (3 steps) and sends Telegram updates.' : 'Production minimum is 24 hours. Test mode allows 1 minute to 1 month.'}
                      </div>
                      <button className="btn-send connector-action" onClick={create}><span>{template==='one_minute_test' ? 'Start 1-min test' : 'Create & start'}</span></button>
                    </div>
                  </div>
                </div>
              )}

              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', padding:'0 4px'}}>
                <div style={{fontSize:12, color:'var(--text-dim)', textTransform:'uppercase', letterSpacing:'.06em'}}>Your automations</div>
                <div style={{fontSize:12, color:'var(--text-dim)'}}>{items.length} total</div>
              </div>

              <div className="auto-list">
                {items.map((a:any) => {
                  const adone=(a.tasks||[]).filter((t:any)=>t.status==='done').length;
                  const atotal=(a.tasks||[]).length;
                  const anext=(a.tasks||[]).find((t:any)=>t.status==='needs_approval'||t.status==='pending'||t.status==='running');
                  const apct = atotal ? Math.round((adone/atotal)*100) : 0;
                  const active = selected?.id===a.id;
                  return (
                    <button key={a.id} onClick={()=>setSelectedId(a.id)} className={`auto-item${active ? ' active' : ''}`}>
                      <div style={{display:'flex', justifyContent:'space-between', gap:10, alignItems:'flex-start'}}>
                        <div style={{minWidth:0}}>
                          <div style={{display:'flex', gap:8, alignItems:'center'}}>
                            <div style={{fontWeight:650, color:'var(--text)', fontSize:15}}>{a.name}</div>
                            {a.testMode && <span style={{fontSize:10,color:'#fbbf24',border:'1px solid rgba(251,191,36,.3)',padding:'2px 6px',borderRadius:999}}>TEST</span>}
                          </div>
                          <div style={{fontSize:12, color:'var(--text-dim)', marginTop:4, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{a.scope || "No scope"}</div>
                        </div>
                        <span className="auto-pill" style={{color: a.status==='active' ? '#4ade80' : a.status==='paused' ? '#f59e0b' : a.status==='done' ? '#c4b5fd' : '#a1a1aa'}}>{a.status}</span>
                      </div>
                      <div className="auto-progress"><span style={{width:`${apct}%`}} /></div>
                      <div style={{display:'flex', justifyContent:'space-between', gap:8, marginTop:10, fontSize:12, color:'var(--text-dim)'}}>
                        <span>{adone}/{atotal} tasks · {apct}%</span>
                        <span>{anext ? `Next: Day ${anext.day} ${anext.slot}` : a.status==='done' ? 'Completed' : 'All caught up'}</span>
                      </div>
                    </button>
                  );
                })}
                {!items.length && <div className="auto-empty"><strong style={{color:'var(--text)', display:'block', marginBottom:6}}>No automations yet</strong>Create a 1-minute test first to verify Telegram + progress, then create a real weekly automation.</div>}
              </div>
            </div>

            <div style={{display:'grid', gap:12, minWidth:0}}>
              {selected ? (
                <div className="auto-card auto-detail">
                  <div className="auto-detail-head">
                    <div style={{display:'flex', justifyContent:'space-between', gap:12, alignItems:'flex-start', flexWrap:'wrap'}}>
                      <div style={{minWidth:0}}>
                        <div style={{display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBottom:10}}>
                          <span style={{fontSize:11, color:'var(--text-dim)', textTransform:'uppercase', letterSpacing:'.06em'}}>Selected automation</span>
                          <span className="auto-pill" style={{color: selected.status==='active' ? '#4ade80' : selected.status==='done' ? '#c4b5fd' : '#f59e0b'}}>{selected.status}</span>
                          {selected.testMode && <span className="auto-pill" style={{color:'#fbbf24'}}>Test mode</span>}
                          <span className="auto-pill" style={{color:'#c4b5fd'}}>{selected.template==='one_minute_test' ? `${selected.durationMinutes||1} min` : `${selected.days} days`}</span>
                        </div>
                        <h3 style={{margin:0, fontSize:24, lineHeight:1.2}}>{selected.name}</h3>
                        <div style={{fontSize:13, color:'var(--text-dim)', marginTop:6}}>{selected.scope}</div>
                      </div>
                      <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                        <button className="btn-send connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/run-next',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automationId:selected.id})}); const d=await r.json(); setMsg(d.ok? (d.done?"No pending task.":"Task completed and reported.") : (d.error||"Run failed")); load(); }}><span>Run next</span></button>
                        <button className="composer-chip connector-action" onClick={()=>toggle(selected)}><span>{selected.status==='active'?'Pause':'Resume'}</span></button>
                        <button className="composer-chip connector-action" onClick={()=>remove(selected)}><span>Delete</span></button>
                        <button className="composer-chip connector-action" onClick={load}><span>Refresh</span></button>
                      </div>
                    </div>
                    <div style={{marginTop:14, fontSize:14, color:'var(--text)', lineHeight:1.7, maxWidth:900}}>
                      <span style={{color:'var(--text-dim)', fontWeight:600}}>Goal</span><br />{selected.goal}
                    </div>
                    <div style={{marginTop:12}}>
                      <div style={{display:'flex', justifyContent:'space-between', fontSize:12, color:'var(--text-dim)', marginBottom:6}}><span>Progress</span><span>{pct}%</span></div>
                      <div className="auto-progress" style={{height:8}}><span style={{width:`${pct}%`}} /></div>
                    </div>
                    <div className="auto-meta-grid">
                      {[['Progress', `${done}/${tasks.length} tasks`], ['Next up', next ? `Day ${next.day} · ${slotLabel(next.slot)}` : selected.status==='done' ? 'Completed' : 'All caught up'], ['Approvals', approvals.length ? `${approvals.length} waiting` : 'None waiting'], ['Phone', tg?.botToken ? 'Telegram connected' : 'Not connected']].map(([k,v])=> (
                        <div key={k} className="auto-meta"><div className="auto-meta-label">{k}</div><div className="auto-meta-value">{v}</div></div>
                      ))}
                    </div>
                  </div>

                  <div className="auto-tabs">
                    {([
                      ['plan','Overview'],
                      ['calendar','Schedule'],
                      ['approvals','Approvals'],
                      ['reports','Results'],
                      ['channels','Channels'],
                      ['settings','Settings'],
                    ] as const).map(([id,label]) => (
                      <button key={id} onClick={()=>setDetailTab(id)} className={`auto-tab${detailTab===id ? ' active' : ''}`}>
                        {label}{id==='approvals' && approvals.length ? ` (${approvals.length})` : ''}
                      </button>
                    ))}
                  </div>

                  <div className="auto-body">
                    {detailTab==='plan' && (
                      <div style={{display:'grid', gap:12}}>
                        <div style={{fontSize:13, color:'var(--text-dim)', lineHeight:1.7}}>Spyro works in sections (not all at once). Each task has a due time and status.</div>
                        {dayGroups.map((g)=> (
                          <div key={g.day} className="auto-day">
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:12, alignItems:'center'}}>
                              <div style={{fontWeight:650, fontSize:15}}>Day {g.day}</div>
                              <div style={{fontSize:12, color:'var(--text-dim)'}}>{g.tasks.filter((t:any)=>t.status==='done').length}/{g.tasks.length} done</div>
                            </div>
                            <div style={{display:'grid', gap:8}}>
                              {g.tasks.map((t:any)=> (
                                <div key={t.id} className="auto-task">
                                  <div>
                                    <div style={{fontSize:12, color:slotTone(t.slot), fontWeight:500}}>{slotLabel(t.slot)}</div>
                                    <div style={{fontSize:11, color:'var(--text-dim)', marginTop:3}}>{fmtDue(t.dueAt)}</div>
                                  </div>
                                  <div style={{fontSize:13, color:'var(--text)', lineHeight:1.5}}>{t.title}{t.output ? <div style={{fontSize:12,color:'var(--text-dim)',marginTop:4}}>Result: {t.output}</div> : null}</div>
                                  <div style={{fontSize:12, color:statusColor(t.status), textTransform:'capitalize', justifySelf:'end'}}>{t.status.replace('_',' ')}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {detailTab==='calendar' && (
                      <div style={{display:'grid', gap:12}}>
                        <div style={{fontSize:13, color:'var(--text-dim)', lineHeight:1.7}}>Calendar view of planned sections. (This is the schedule Spyro follows.)</div>
                        <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:10}}>
                          {calendarDays.map((d)=> (
                            <div key={d.dayNum} style={{border:'1px solid var(--border)', borderRadius:14, padding:14, background:'rgba(0,0,0,0.1)'}}>
                              <div style={{display:'flex', justifyContent:'space-between', gap:8, alignItems:'center'}}>
                                <div>
                                  <div style={{fontWeight:650}}>Day {d.dayNum}</div>
                                  <div style={{fontSize:12, color:'var(--text-dim)'}}>{d.date.toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'})}</div>
                                </div>
                                <span className="auto-pill" style={{color: d.doneCount===d.dayTasks.length && d.dayTasks.length ? '#4ade80':'var(--text-dim)'}}>{d.doneCount}/{d.dayTasks.length}</span>
                              </div>
                              <div style={{display:'grid', gap:8, marginTop:12}}>
                                {d.dayTasks.map((t:any)=> (
                                  <div key={t.id} style={{padding:'8px 10px', borderRadius:10, background:'rgba(255,255,255,.02)', border:'1px solid rgba(255,255,255,.03)'}}>
                                    <div style={{display:'flex', justifyContent:'space-between', gap:8}}>
                                      <span style={{fontSize:11, color:slotTone(t.slot)}}>{slotLabel(t.slot)}</span>
                                      <span style={{fontSize:11, color:statusColor(t.status)}}>{t.status}</span>
                                    </div>
                                    <div style={{fontSize:11, color:'var(--text-dim)', marginTop:4}}>{fmtDue(t.dueAt)}</div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {detailTab==='approvals' && (
                      <div style={{display:'grid', gap:12}}>
                        <div style={{fontSize:13, color:'var(--text-dim)', lineHeight:1.7}}>Actions that need your decision. Risky actions (post, send, pay, trade) should always be approved.</div>
                        {approvals.length ? approvals.map((t:any)=> (
                          <div key={t.id} style={{border:'1px solid rgba(245,158,11,0.28)', borderRadius:14, padding:16, background:'rgba(245,158,11,0.06)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, flexWrap:'wrap'}}>
                              <div>
                                <div style={{fontWeight:650, fontSize:15}}>Approval needed</div>
                                <div style={{fontSize:13, color:'var(--text-dim)', marginTop:4}}>Day {t.day} · {slotLabel(t.slot)}</div>
                                <div style={{fontSize:14, color:'var(--text)', marginTop:10, lineHeight:1.6}}>{t.title}</div>
                                <div style={{fontSize:12, color:'var(--text-dim)', marginTop:10}}>Task ID: <code>{t.id}</code></div>
                                <div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Telegram: <code>YES {t.id}</code> or <code>NO {t.id}</code></div>
                              </div>
                              <span className="auto-pill" style={{color:'#f59e0b', borderColor:'rgba(245,158,11,0.3)', alignSelf:'flex-start'}}>Waiting</span>
                            </div>
                            <div style={{display:'flex', gap:8, marginTop:14, flexWrap:'wrap'}}>
                              <button className="btn-send connector-action" onClick={async()=>{ await fetch('/api/automations/task',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automationId:selected.id,taskId:t.id,status:'pending',note:'Approved in Spyro UI'})}); load(); }}><span>Approve</span></button>
                              <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/automations/task',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automationId:selected.id,taskId:t.id,status:'blocked',note:'Rejected in Spyro UI'})}); load(); }}><span>Reject</span></button>
                            </div>
                          </div>
                        )) : <div className="auto-empty"><strong style={{color:'var(--text)', display:'block', marginBottom:6}}>No approvals pending</strong>When an action needs you, it will appear here and on your phone.</div>}
                      </div>
                    )}

                    {detailTab==='reports' && (
                      <div style={{display:'grid', gap:12}}>
                        <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:10}}>
                          <div className="auto-meta"><div className="auto-meta-label">Achievements</div><div className="auto-meta-value">{achievements.length} unlocked</div></div>
                          <div className="auto-meta"><div className="auto-meta-label">Reports</div><div className="auto-meta-value">{(selected.reports||[]).length} entries</div></div>
                          <div className="auto-meta"><div className="auto-meta-label">Completion</div><div className="auto-meta-value">{pct}%</div></div>
                        </div>
                        {achievements.length > 0 && <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>{achievements.map((a:any,i:number)=>(<span key={i} className="auto-pill" style={{color:'#c4b5fd', borderColor:'rgba(196,181,253,.25)'}}>🏆 {a.text.replace('Achievement unlocked: ','')}</span>))}</div>}
                        <div style={{fontSize:13, color:'var(--text-dim)', lineHeight:1.7}}>Reports, findings, and evidence.</div>
                        {(selected.reports||[]).length ? [...(selected.reports||[])].reverse().map((r:any, i:number)=> (
                          <div key={i} style={{border:'1px solid var(--border)', borderRadius:14, padding:16, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:10}}>
                              <span style={{fontSize:11, color:r.kind==='finding' ? '#7dd3fc' : r.kind==='daily' ? '#c4b5fd' : r.kind==='achievement' ? '#fbbf24' : '#a1a1aa', textTransform:'uppercase', letterSpacing:'.05em', fontWeight:600}}>{r.kind}</span>
                              <span style={{fontSize:12, color:'var(--text-dim)'}}>{fmtTime(r.at)}</span>
                            </div>
                            <div style={{fontSize:14, lineHeight:1.75, whiteSpace:'pre-wrap', color:'var(--text)'}}>{r.text}</div>
                          </div>
                        )) : <div className="auto-empty"><strong style={{color:'var(--text)', display:'block', marginBottom:6}}>No reports yet</strong>The first report will appear after the first run section completes.</div>}
                      </div>
                    )}

                    {detailTab==='channels' && (
                      <div style={{display:'grid', gap:14}}>
                        <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:12}}>
                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:6}}>
                              <div><div style={{fontWeight:650, fontSize:16}}>Telegram</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Realtime updates and phone control.</div></div>
                              <span className="auto-pill" style={{color: tg?.botToken ? '#4ade80' : '#f59e0b'}}>{tg?.botToken ? 'Connected' : 'Setup needed'}</span>
                            </div>
                            <div style={{display:'grid', gap:10, marginTop:14}}>
                              <div><label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Bot token</label><input value={tgToken} onChange={(e)=>setTgToken(e.target.value)} placeholder="Paste token from @BotFather" /></div>
                              <div><label style={{fontSize:12, color:'var(--text-dim)', display:'block', marginBottom:6}}>Allowed chat ID (optional)</label><input value={tgChat} onChange={(e)=>setTgChat(e.target.value)} placeholder="Auto-binds on first message if empty" /></div>
                              <div style={{display:'flex', gap:8, flexWrap:'wrap', marginTop:4}}>
                                <button className="btn-send connector-action" onClick={saveTg}><span>Save</span></button>
                                <button className="composer-chip connector-action" onClick={testTg}><span>Send test</span></button>
                                <button className="composer-chip connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/telegram/pair',{method:'POST'}); const d=await r.json(); if(d.ok) setMsg(`Pairing code: ${d.code} (expires in 10 min). Open your bot in Telegram and send this code to connect.`); else setMsg(d.error||'Failed'); }}><span>Generate pairing code</span></button>
                                <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/automations/telegram/disconnect',{method:'POST'}); setMsg('Telegram disconnected.'); load(); }}><span>Disconnect</span></button>
                              </div>
                            </div>
                          </div>
                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:6}}>
                              <div><div style={{fontWeight:650, fontSize:16}}>WhatsApp (Baileys)</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Scan QR, then chat with Spyro on WhatsApp.</div></div>
                              <span className="auto-pill" style={{color: wa?.status==='connected' ? '#4ade80' : wa?.status==='qr' ? '#fbbf24' : 'var(--text-dim)'}}>{wa?.status || 'disconnected'}</span>
                            </div>
                            {wa?.qrDataUrl && wa?.status==='qr' && <img src={wa.qrDataUrl} alt="WhatsApp QR" style={{width:220, height:220, borderRadius:12, background:'#fff', padding:8, marginTop:12}} />}
                            {wa?.me && <div style={{fontSize:12, color:'var(--text-dim)', marginTop:8}}>Connected: {String(wa.me)}</div>}
                            {wa?.error && <div style={{fontSize:12, color:'#f59e0b', marginTop:8}}>{wa.error}</div>}
                            <div style={{display:'flex', gap:8, flexWrap:'wrap', marginTop:14}}>
                              <button className="btn-send connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/whatsapp/connect',{method:'POST'}); const d=await r.json(); setWa(d.whatsapp); setMsg('WhatsApp connecting — scan QR if shown.'); }}><span>{wa?.status==='connected' ? 'Reconnect' : 'Connect / Show QR'}</span></button>
                              <button className="composer-chip connector-action" onClick={async()=>{ const r=await fetch('/api/automations/whatsapp/test',{method:'POST'}); const d=await r.json(); setMsg(d.ok?'WhatsApp test sent.':'WhatsApp test failed: '+(d.error||'')); }}><span>Send test</span></button>
                              <button className="composer-chip connector-action" onClick={async()=>{ const r=await fetch('/api/automations/whatsapp/disconnect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({logout:false})}); const d=await r.json(); setWa(d.whatsapp); }}><span>Disconnect</span></button>
                              <button className="composer-chip connector-action" onClick={load}><span>Refresh QR/status</span></button>
                            </div>
                            <div style={{marginTop:10, fontSize:12, color:'var(--text-dim)', lineHeight:1.7}}>After scanning, send “hi” on WhatsApp. Spyro will reply and use the same automation commands.</div>
                          </div>
                        </div>
                        <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                          <div style={{fontWeight:650, marginBottom:10}}>Phone commands</div>
                          <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                            {['STATUS','PAUSE','RESUME','YES <taskId>','NO <taskId>','"focus on YouTube today"'].map((c)=> (
                              <code key={c} style={{fontSize:12, padding:'7px 10px', borderRadius:8, border:'1px solid var(--border)', color:'var(--text-dim)', background:'rgba(255,255,255,0.03)'}}>{c}</code>
                            ))}
                          </div>
                          <div style={{fontSize:13, color:'var(--text-dim)', marginTop:12, lineHeight:1.7}}>Control the automation from your phone without opening your PC.</div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="auto-empty" style={{minHeight:240, display:'flex', flexDirection:'column', justifyContent:'center'}}>
                  <strong style={{color:'var(--text)', display:'block', marginBottom:6, fontSize:16}}>Select an automation</strong>
                  Choose one from the list, or create a new automation to get started.
                </div>
              )}


                    {detailTab==='settings' && (
                      <div style={{display:'grid', gap:14}}>
                        <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(320px,1fr))', gap:12}}>
                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:6}}>
                              <div><div style={{fontWeight:650, fontSize:16}}>Agent access & security</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Protect Spyro from misuse. Unknown people must enter a password.</div></div>
                              <span className="auto-pill" style={{color: access?.requirePassword ? '#4ade80' : '#f59e0b'}}>{access?.requirePassword ? 'Protected' : 'Open'}</span>
                            </div>
                            <div style={{display:'grid', gap:10, marginTop:14}}>
                              <label style={{fontSize:12, color:'var(--text-dim)'}}>Owner name (shown to users)</label>
                              <input value={access?.ownerName || ''} onChange={(e)=>setAccess((a:any)=>({...(a||{}), ownerName:e.target.value}))} placeholder="Your name" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                              <label style={{fontSize:12, color:'var(--text-dim)'}}>Personal password (for you/private use)</label>
                              <input value={personalPass} onChange={(e)=>setPersonalPass(e.target.value)} placeholder="Set personal password" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                              <label style={{fontSize:12, color:'var(--text-dim)'}}>Global password (for customers/others you approve)</label>
                              <input value={globalPass} onChange={(e)=>setGlobalPass(e.target.value)} placeholder="Set global password" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                              <label style={{fontSize:12, color:'var(--text-dim)', display:'flex', gap:8, alignItems:'center'}}>
                                <input type="checkbox" checked={!!access?.requirePassword} onChange={(e)=>setAccess((a:any)=>({...(a||{}), requirePassword:e.target.checked}))} />
                                Require password for new chats
                              </label>
                              <label style={{fontSize:12, color:'var(--text-dim)', display:'flex', gap:8, alignItems:'center'}}>
                                <input type="checkbox" checked={access?.requireApprovalForFiles !== false} onChange={(e)=>setAccess((a:any)=>({...(a||{}), requireApprovalForFiles:e.target.checked}))} />
                                Ask before sending files/messages to other contacts (safe default)
                              </label>
                            </div>
                            <div style={{display:'flex', gap:8, flexWrap:'wrap', marginTop:14}}>
                              <button className="btn-send connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ownerName:access?.ownerName||'Owner', requirePassword:!!access?.requirePassword, requireApprovalForFiles:access?.requireApprovalForFiles !== false, personalPassword:personalPass, globalPassword:globalPass})}); const d=await r.json(); if(d.ok){ setAccess(d.config); setMsg('Access settings saved.'); } else setMsg(d.error||'Failed'); }}><span>Save access settings</span></button>
                            </div>
                            <div style={{marginTop:10, fontSize:12, color:'var(--text-dim)', lineHeight:1.7}}>When someone messages Spyro, it will reply politely and ask for the password before helping. You can give the global password to customers.</div>
                          </div>


                        <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                          <div style={{display:'flex', justifyContent:'space-between', gap:10, alignItems:'center', marginBottom:6}}>
                            <div><div style={{fontWeight:650, fontSize:16}}>Outbox approvals</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Messages/files to other contacts wait here when approval is required.</div></div>
                            <button className="composer-chip connector-action" onClick={loadBrainDefaults}><span>Refresh</span></button>
                          </div>
                          <div style={{display:'grid', gap:8}}>
                            {(outbox||[]).length===0 ? <div style={{fontSize:12,color:'var(--text-dim)'}}>No outbox items.</div> : (outbox||[]).slice(0,8).map((o:any)=>(
                              <div key={o.id} style={{border:'1px solid var(--border)', borderRadius:10, padding:10}}>
                                <div style={{fontSize:12}}><b>{o.kind}</b> → {o.toJid} <span style={{color:'var(--text-dim)'}}>({o.status})</span></div>
                                <div style={{fontSize:12,color:'var(--text-dim)', marginTop:4}}>{o.text || o.fileName || o.caption || o.reason || ''}</div>
                                {o.status==='pending' && <div style={{display:'flex', gap:6, marginTop:8}}>
                                  <button className="btn-send connector-action" onClick={async()=>{ await fetch('/api/automations/outbox/approve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:o.id})}); loadBrainDefaults(); }}><span>Approve & send</span></button>
                                  <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/automations/outbox/reject',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:o.id})}); loadBrainDefaults(); }}><span>Reject</span></button>
                                </div>}
                              </div>
                            ))}
                          </div>
                        </div>

                        <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                          <div style={{display:'flex', justifyContent:'space-between', gap:10, marginBottom:6}}>
                            <div><div style={{fontWeight:650, fontSize:16}}>Automation engine (n8n)</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>Spyro should auto-connect this. No manual n8n setup needed in normal use.</div></div>
                            <span className="auto-pill" style={{color:'#7dd3fc'}}>Hybrid</span>
                          </div>
                          <div style={{fontSize:12, color:'var(--text-dim)', lineHeight:1.8, marginTop:10}}>
                            <div>Spyro uses n8n behind the scenes for schedules/triggers. You shouldn’t need to log in or build workflows manually.</div>
                            <div style={{display:'flex', gap:8, flexWrap:'wrap', marginTop:12}}>
                              <button className="btn-send connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/n8n-connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automationId:selected?.id})}); const d=await r.json(); setMsg(d.ok?`Scheduler connected (workflow ${d.workflowId||'created'}).`:`Could not auto-connect scheduler: ${d.error||'unknown error'}`); load(); }}><span>Connect scheduler automatically</span></button>
                            </div>
                            <details style={{marginTop:12}}>
                              <summary style={{cursor:'pointer'}}>Advanced (manual fallback)</summary>
                              <div style={{marginTop:8}}>
                                <code style={{display:'block', marginTop:6, padding:'8px 10px', border:'1px solid var(--border)', borderRadius:8, background:'rgba(255,255,255,.03)', whiteSpace:'pre-wrap'}}>{`POST http://127.0.0.1:8791/api/automations/run-next
{"automationId":"${selected?.id || 'YOUR_AUTOMATION_ID'}","source":"n8n"}`}</code>
                                <div style={{marginTop:8}}>Template: <code>server/src/automations-n8n-workflow.json</code></div>
                              </div>
                            </details>
                          </div>
                        </div>

                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{fontWeight:650, fontSize:16, marginBottom:6}}>Agent brain defaults (built-in)</div>
                            <div style={{fontSize:12, color:'var(--text-dim)', lineHeight:1.7, marginBottom:10}}>These apply automatically (no need to mention skill names). Use roles for task style; keep web-asset rules on for website builds.</div>
                            <div style={{display:'flex', gap:8, flexWrap:'wrap', alignItems:'center'}}>
                              <label style={{fontSize:12,color:'var(--text-dim)'}}>Role</label>
                              <select value={activeRole} onChange={async(e)=>{ const roleId=e.target.value; setActiveRole(roleId); await fetch('/api/agent-role',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({roleId})}); setMsg(roleId?`Role set: ${roleId}`:'Role cleared.'); }} style={{padding:'8px 10px', borderRadius:8, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}}>
                                <option value="">Auto (default)</option>
                                {(agentRoles||[]).map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}
                              </select>
                              <label style={{fontSize:12,color:'var(--text-dim)', display:'flex', gap:8, alignItems:'center'}}>
                                <input type="checkbox" checked={webAssetRulesEnabled} onChange={async(e)=>{ const enabled=e.target.checked; setWebAssetRulesEnabled(enabled); await fetch('/api/web-asset-rules',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled})}); setMsg(enabled?'Web asset rules enabled.':'Web asset rules disabled.'); }} />
                                Web asset rules (no placeholder images)
                              </label>
                            </div>
                          </div>

                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', gap:10, alignItems:'center', marginBottom:6}}>
                              <div><div style={{fontWeight:650, fontSize:16}}>Agent Studio (simple flow)</div><div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>1) Create → 2) Scan QR & test → 3) Use in Spyro Apps → 4) Upgrade</div></div>
                              <span className="auto-pill" style={{color: wa?.status==='connected' ? '#4ade80' : '#f59e0b'}}>{wa?.status==='connected' ? 'WhatsApp connected' : 'WhatsApp not connected'}</span>
                            </div>
                            <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:12}}>
                              <div style={{display:'grid', gap:8}}>
                                <div style={{fontWeight:600, fontSize:13}}>Step 1 — Create agent</div>
                                <div style={{fontSize:12,color:'var(--text-dim)'}}>From chat: <code>create an agent for ...</code> or use this form.</div>
                                <input id="agentName" placeholder="Agent name (e.g. Maya)" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                                <input id="agentPurpose" placeholder="What should this agent do?" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                                <textarea id="agentPersona" placeholder="Personality/instructions (tone, rules, style)" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)', minHeight:90}} />
                                <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                                  <button className="btn-send connector-action" onClick={async()=>{ const name=(document.getElementById('agentName') as HTMLInputElement)?.value||'New Agent'; const purpose=(document.getElementById('agentPurpose') as HTMLInputElement)?.value||''; const personality=(document.getElementById('agentPersona') as HTMLTextAreaElement)?.value||'Helpful, human, clear.'; const r=await fetch('/api/agents/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,purpose,personality,prompt:personality,channel:'whatsapp',status:'active'})}); const d=await r.json(); setMsg(d.agent?`Agent created: ${d.agent.name}. Now scan QR to test it.`:(d.error||'Failed')); await loadAgents(); if(d.agent?.id) setSelectedAgentId(d.agent.id); }}><span>Create agent</span></button>
                                  <button className="composer-chip connector-action" onClick={loadAgents}><span>Refresh</span></button>
                                </div>
                                <div style={{fontWeight:600, fontSize:13, marginTop:8}}>Your agents</div>
                                <div style={{display:'grid', gap:8}}>
                                  {(agents||[]).length === 0 ? <div style={{fontSize:12,color:'var(--text-dim)'}}>No agents yet.</div> : (agents||[]).map((ag:any)=>(
                                    <button key={ag.id} onClick={()=>setSelectedAgentId(ag.id)} style={{textAlign:'left', border:`1px solid ${selectedAgentId===ag.id?'var(--accent)':'var(--border)'}`, borderRadius:10, padding:10, background:'rgba(255,255,255,.02)', color:'var(--text)', cursor:'pointer'}}>
                                      <div style={{display:'flex', justifyContent:'space-between', gap:8}}><span style={{fontWeight:600}}>{ag.name}</span><span style={{fontSize:11,color:ag.status==='active'?'#4ade80':'var(--text-dim)'}}>{ag.status}</span></div>
                                      <div style={{fontSize:12, color:'var(--text-dim)', marginTop:4}}>{ag.purpose || ag.prompt}</div>
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div style={{display:'grid', gap:8, alignContent:'start'}}>
                                <div style={{fontWeight:600, fontSize:13}}>Step 2 — Test agent (WhatsApp QR)</div>
                                {(() => { const ag=(agents||[]).find((a:any)=>a.id===selectedAgentId) || (agents||[])[0]; if(!ag) return <div style={{fontSize:12,color:'var(--text-dim)'}}>Create/select an agent to test.</div>; return (
                                  <div style={{display:'grid', gap:8}}>
                                    <div style={{border:'1px solid var(--border)', borderRadius:10, padding:10, background:'rgba(255,255,255,.02)'}}>
                                      <div style={{fontWeight:600}}>{ag.name}</div>
                                      <div style={{fontSize:12,color:'var(--text-dim)', marginTop:4}}>{ag.purpose}</div>
                                      <div style={{fontSize:11,color:'var(--text-dim)', marginTop:4}}>Personality: {ag.personality}</div>
                                      <div style={{fontSize:11,color:'var(--text-dim)', marginTop:4}}>Version: v{ag.version||1} {ag.testedAt ? `· tested ${new Date(ag.testedAt).toLocaleString()}` : '· not tested'} {ag.liveAt ? `· live ${new Date(ag.liveAt).toLocaleString()}` : ''}</div>
                                      <div style={{fontSize:11,color:'var(--text-dim)', marginTop:4}}>WA routing: {ag.defaultForWhatsApp ? 'default' : 'not default'}{(ag.whatsappJids||[]).length ? ` · bound chats: ${(ag.whatsappJids||[]).length}` : ''}</div>
                                    <div style={{display:'flex', gap:6, marginTop:8, flexWrap:'wrap'}}>
                                        <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/agents/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id, patch:{status: ag.status==='active'?'draft':'active'}})}); loadAgents(); }}><span>{ag.status==='active'?'Set draft':'Set active'}</span></button>
                                        <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/agents/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id, patch:{defaultForWhatsApp: !ag.defaultForWhatsApp}})}); loadAgents(); setMsg(!ag.defaultForWhatsApp ? 'Set as default WhatsApp agent.' : 'Removed default WhatsApp agent.'); }}><span>{ag.defaultForWhatsApp ? 'Default WA ✓' : 'Set default WA'}</span></button>
                                        <button className="composer-chip connector-action" onClick={async()=>{ const jid = (wa as any)?.lastJid; if(!jid){ setMsg('No WhatsApp chat detected yet. Send a message to the bot first, then bind.'); return; } const jids = Array.from(new Set([...(ag.whatsappJids||[]), jid])); await fetch('/api/agents/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id, patch:{whatsappJids:jids}})}); loadAgents(); setMsg(`Bound this WhatsApp chat (${jid}) to ${ag.name}.`); }}><span>Bind last WA chat</span></button>
                                        <button className="composer-chip connector-action" onClick={async()=>{ const r=await fetch('/api/agents/tested',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id})}); const d=await r.json(); if(d.agent) setMsg('Agent marked as tested. You can now Go Live.'); loadAgents(); }}><span>Mark tested</span></button>
                                        <button className="btn-send connector-action" onClick={async()=>{ const r=await fetch('/api/agents/go-live',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id})}); const d=await r.json(); if(d.agent) setMsg('Agent is live ✅ (available in Spyro Apps).'); loadAgents(); }}><span>Go live</span></button>
                                        <button className="composer-chip connector-action" onClick={async()=>{ if(!confirm('Delete this agent?')) return; await fetch('/api/agents/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id})}); loadAgents(); }}><span>Delete</span></button>
                                      </div>
                                      <div style={{marginTop:8, display:'grid', gap:6}}>
                                        <div style={{fontSize:12, fontWeight:600}}>Upgrade (saves new version)</div>
                                        <input id="agentUpgradeName" defaultValue={ag.name} placeholder="Name" style={{padding:'8px 10px', borderRadius:8, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                                        <textarea id="agentUpgradePersona" defaultValue={ag.personality} placeholder="Personality/instructions" style={{padding:'8px 10px', borderRadius:8, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)', minHeight:70}} />
                                        <button className="composer-chip connector-action" onClick={async()=>{ const name=(document.getElementById('agentUpgradeName') as HTMLInputElement)?.value||ag.name; const personality=(document.getElementById('agentUpgradePersona') as HTMLTextAreaElement)?.value||ag.personality; const r=await fetch('/api/agents/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id, patch:{name,personality,prompt:personality}})}); const d=await r.json(); if(d.agent) setMsg(`Upgraded ${d.agent.name} to v${d.agent.version}.`); loadAgents(); }}><span>Save upgrade</span></button>
                                      </div>
                                      {(ag.versions||[]).length>0 && <div style={{marginTop:8}}><div style={{fontSize:12,fontWeight:600, marginBottom:4}}>Versions (rollback)</div><div style={{display:'flex', gap:6, flexWrap:'wrap'}}>{(ag.versions||[]).slice().reverse().slice(0,6).map((v:any)=>(<button key={v.v} className="composer-chip connector-action" onClick={async()=>{ if(!confirm(`Rollback to v${v.v}? This creates a new version.`)) return; const r=await fetch('/api/agents/rollback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:ag.id, version:v.v})}); const d=await r.json(); if(d.agent) setMsg(`Rolled back to v${v.v} (now v${d.agent.version}).`); loadAgents(); }}><span>v{v.v}</span></button>))}</div></div>}
                                    </div>
                                    <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                                      <button className="btn-send connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/whatsapp/connect',{method:'POST'}); const d=await r.json(); setWa(d.whatsapp); setMsg('Scan the QR code to test this agent.'); }}><span>{wa?.status==='connected' ? 'Reconnect WhatsApp' : 'Connect & show QR'}</span></button>
                                      <button className="composer-chip connector-action" onClick={async()=>{ try { const w=await (await fetch('/api/automations/whatsapp/status',{cache:'no-store'})).json(); setWa(w.whatsapp); } catch {} }}><span>Refresh</span></button>
                                    </div>
                                    {wa?.qrDataUrl && wa?.status !== 'connected' && (
                                      <div style={{padding:12, border:'1px solid var(--border)', borderRadius:12, background:'rgba(255,255,255,.02)'}}>
                                        <div style={{fontWeight:600, marginBottom:6}}>Scan to test your agent</div>
                                        <div style={{fontSize:12, color:'var(--text-dim)', marginBottom:10}}>WhatsApp → Linked devices → Link a device. After scanning, send a message to test <b>{ag.name}</b>.</div>
                                        <img src={wa.qrDataUrl} alt="WhatsApp QR" style={{width:220, height:220, borderRadius:12, background:'#fff', padding:8}} />
                                      </div>
                                    )}
                                    {wa?.status === 'connected' && <div style={{fontSize:12, color:'#4ade80'}}>Connected{wa?.phone ? ` (${wa.phone})` : ''}. Send a WhatsApp message to test {ag.name}.</div>}
                                    <div style={{fontWeight:600, fontSize:13, marginTop:4}}>Quick test message</div>
                                    <textarea value={agentTestMsg} onChange={e=>setAgentTestMsg(e.target.value)} style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)', minHeight:70}} />
                                    <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                                      <button className="composer-chip connector-action" onClick={async()=>{ const r=await fetch('/api/automations/whatsapp/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:agentTestMsg})}); const d=await r.json(); setMsg(d.ok?'Test message sent to WhatsApp.':('Send failed: '+(d.error||''))); }}><span>Send test to WhatsApp</span></button>
                                      <button className="composer-chip connector-action" onClick={()=>setMsg('Next: open Spyro Apps to use/manage this agent. Upgrade by editing its prompt/personality in Agents.') }><span>What’s next?</span></button>
                                    </div>
                                    <div style={{fontSize:12,color:'var(--text-dim)'}}>After test passes: find it in <b>Spyro Apps</b> (auto-listed). Upgrade later by editing prompt/personality/tools.</div>
                                  </div>
                                ); })()}
                              </div>
                            </div>
                          </div>

                          <div style={{border:'1px solid var(--border)', borderRadius:14, padding:18, background:'rgba(0,0,0,0.1)'}}>
                            <div style={{fontWeight:650, fontSize:16, marginBottom:6}}>Telegram Builder (guided setup)</div>
                            <div style={{fontSize:12, color:'var(--text-dim)', lineHeight:1.8}}>
                              <div style={{marginBottom:8}}>Chat with Spyro Builder from Telegram (build apps, get preview links, control Spyro).</div>
                              <div><b>1.</b> Open Telegram and message <b>@BotFather</b>.</div>
                              <div><b>2.</b> Send <code>/newbot</code>, choose a name and username.</div>
                              <div><b>3.</b> Copy the bot token BotFather gives you.</div>
                              <div><b>4.</b> Paste token below and click <b>Connect</b>.</div>
                              <div><b>5.</b> Click <b>Generate pairing code</b>, then send that code to your bot in Telegram.</div>
                              <div style={{marginTop:8}}>After connected, try: <code>build a finance tracker and send me a preview link</code></div>
                            </div>
                            <div style={{display:'grid', gap:10, marginTop:14}}>
                              <input value={tgToken} onChange={(e)=>setTgToken(e.target.value)} placeholder="Paste Telegram bot token" style={{padding:'10px 12px', borderRadius:10, border:'1px solid var(--border)', background:'rgba(255,255,255,.03)', color:'var(--text)'}} />
                              <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                                <button className="btn-send connector-action" onClick={saveTg}><span>Connect token</span></button>
                                <button className="composer-chip connector-action" onClick={async()=>{ setMsg(""); const r=await fetch('/api/automations/telegram/pair',{method:'POST'}); const d=await r.json(); if(d.ok) setMsg(`Pairing code: ${d.code} (expires in 10 min). Open your bot in Telegram and send this code to connect.`); else setMsg(d.error||'Failed'); }}><span>Generate pairing code</span></button>
                                <button className="composer-chip connector-action" onClick={async()=>{ await fetch('/api/automations/telegram/disconnect',{method:'POST'}); setMsg('Telegram disconnected.'); load(); }}><span>Disconnect</span></button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

              {msg && <div style={{padding:'12px 14px', border:'1px solid var(--border)', borderRadius:12, color:'var(--text-dim)', background:'rgba(255,255,255,0.03)', lineHeight:1.6}}>{msg}</div>}
            </div>
          </div>
        </section>
      </div>
    );
  };

  const AppsTab = () => {
    const [apps, setApps] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState<string>("");
    const [openId, setOpenId] = useState<string>("");
    const [addName, setAddName] = useState("");
    const load = async () => { setLoading(true); try { const r = await fetch('/api/apps', {cache:'no-store'}); const d = await r.json(); setApps(d.apps||[]); } catch {} finally { setLoading(false); } };
    useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
    const act = async (id:string, action:'start'|'stop') => { setBusy(id+action); try { await fetch(`/api/apps/${action}`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({id})}); await load(); if(action==='start') setOpenId(id); } finally { setBusy(''); } };
    const configureWithSpyro = (app?: any) => {
      const prompt = app?.setupPrompt || (addName.trim()
        ? `Add and configure this app for me in Spyro: ${addName.trim()}. Detect how it integrates (MCP, local API, CLI, Docker). Install/start it if needed, connect it to Spyro via MCP when available, and only add embedded UI if it has one. Tell me any one step I must do manually.`
        : "Add and configure an app for me in Spyro. Detect how it integrates (MCP, local API, CLI, Docker), connect it via MCP when available, and tell me any one step I must do manually.");
      // @ts-ignore - defined later in component scope, available at render time
      setInput(prompt);
      // @ts-ignore
      setTab("idea");
    };
    const opened = apps.find(a=>a.id===openId);
    return (
      <div className="connectors-tab-panel">
        <section className="home-connectors" aria-labelledby="apps-title">
          <div className="home-connectors-header">
            <span className="home-connectors-mark" aria-hidden="true"><Icon name="sparkles" size={22} /></span>
            <div><h2 id="apps-title">Spyro Apps</h2><p>Install, run, and connect apps inside Spyro. UI when useful, MCP for agent control.</p></div>
          </div>
          <div className="connector-card" style={{marginBottom:14}}>
            <div className="connector-card-main">
              <span className="connector-card-icon"><Icon name="plug" size={20} /></span>
              <div className="connector-card-copy"><strong>Add an app</strong><span>Tell Spyro what app you want. It will detect MCP/API/CLI/Docker and configure it.</span></div>
            </div>
            <div style={{display:'flex', gap:8, marginTop:10, flexWrap:'wrap'}}>
              <input value={addName} onChange={(e)=>setAddName(e.target.value)} placeholder="e.g. n8n, OpenWhispr, Blender MCP, ComfyUI..." style={{flex:1, minWidth:220}} />
              <button className="btn-send connector-action" onClick={() => configureWithSpyro()}><span>Configure with Spyro</span></button>
            </div>
          </div>
          {loading && !apps.length && <p className="panel-hint">Loading apps…</p>}
          <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:14}}>
            {apps.map((app:any) => (
              <article key={app.id} className="connector-card" style={{margin:0}}>
                <div className="connector-card-main">
                  <span className="connector-card-icon"><Icon name="automation" size={20} /></span>
                  <div className="connector-card-copy">
                    <strong>{app.name}</strong>
                    <span>{app.description}</span>
                  </div>
                  <span className={`connector-status${app.running ? " connected" : ""}`}><i />{app.category==="Agent" ? (app.running ? "Active" : "Draft") : (app.running ? "Running" : "Installed")}</span>
                </div>
                <p className="connector-card-help" style={{marginTop:8}}>
                  {app.category} · {app.hasUi ? "UI inside Spyro" : "No embedded UI"} · {app.hasMcp ? "MCP control" : "Local app"}
                </p>
                <div className="connector-card-actions" style={{flexWrap:'wrap'}}>
                  {!app.running ? (
                    <button className="btn-send connector-action" disabled={busy===app.id+'start'} onClick={() => void act(app.id,'start')}><span>{busy===app.id+'start' ? (app.category==='Agent'?'Activating…':'Starting…') : (app.category==='Agent'?'Activate':'Start')}</span></button>
                  ) : (
                    <button className="composer-chip connector-action" disabled={busy===app.id+'stop'} onClick={() => void act(app.id,'stop')}><span>{busy===app.id+'stop' ? (app.category==='Agent'?'Saving…':'Stopping…') : (app.category==='Agent'?'Set draft':'Stop')}</span></button>
                  )}
                  {app.hasUi && <button className="composer-chip connector-action" onClick={() => { setOpenId(app.id); if(!app.running) void act(app.id,'start'); }}><span>Open UI</span></button>}
                  {app.category==='Agent' ? (
                    <button className="composer-chip connector-action" onClick={() => { window.dispatchEvent(new CustomEvent('spyro-go-tab',{detail:{tab:'automations', hash:'#automations-agent-studio'}})); }}><span>Test / QR</span></button>
                  ) : (
                    <button className="composer-chip connector-action" onClick={() => configureWithSpyro(app)}><span>{app.hasMcp ? 'Configure / Connect MCP' : 'Configure with Spyro'}</span></button>
                  )}
                  <button className="composer-chip connector-action" onClick={load}><span>Refresh</span></button>
                </div>
              </article>
            ))}
          </div>
          {opened && opened.hasUi && (
            <div style={{marginTop:18}}>
              <div className="connector-section-heading connector-section-heading-spaced"><div><h3>{opened.name}</h3><p>{opened.running ? 'Running inside Spyro.' : 'Starting…'} {opened.hasMcp ? 'MCP can control this app when connected.' : ''}</p></div><button className="composer-chip" onClick={()=>setOpenId('')}>Close</button></div>
              <div style={{border:'1px solid var(--border)', borderRadius:14, overflow:'hidden', background:'#111'}}>
                <iframe src={opened.embedPath || '/embedded-n8n/'} title={opened.name} style={{width:'100%', height:760, border:0, background:'#fff'}} />
              </div>
            </div>
          )}
        </section>
      </div>
    );
  };

  const ConnectorsTab = () => {
    const openchatcut = mcpServers.find((server) => server.name === "openchatcut");
    const voiceStudio = mcpServers.find((server) => server.name === "voicestudio");
    const n8n = mcpServers.find((server) => server.name === "n8n");
    const otherServers = mcpServers.filter((server) => server.name !== "openchatcut" && server.name !== "voicestudio" && server.name !== "n8n");
    const catalog = [
      { id: "github", name: "GitHub", description: "Browse repositories, issues, pull requests, and workflow status.", detail: "Official GitHub MCP server · uses your existing GitHub CLI login when available." },
      { id: "context7", name: "Context7", description: "Look up current library documentation while building apps.", detail: "Remote documentation server · no local install required." },
      { id: "duckduckgo", name: "DuckDuckGo Search (no key)", description: "Web search via DuckDuckGo MCP. No API key needed.", detail: "Runs duckduckgo-mcp-server via npx. No API key required. Good lightweight alternative for web search." },
      { id: "composio", name: "Composio", description: "Tool/integration gateway (many apps/actions) via Composio MCP.", detail: "Runs @composio/mcp via npx. Requires Composio account/API key and setup; optional power connector (not required for core Spyro)." },
      { id: "framer", name: "Framer", description: "Connect to Framer projects via official Framer MCP.", detail: "Official remote Framer MCP (mcp.framer.com). May require Framer account/auth when connecting." },
      { id: "cloudflare", name: "Cloudflare", description: "Manage Cloudflare resources via official Cloudflare MCP.", detail: "Official Cloudflare MCP server via npx. Requires Cloudflare API token/credentials (set in mcp.json env) for account access." },
      { id: "google_workspace", name: "Google Workspace", description: "Gmail, Drive, Calendar, Docs, Sheets, etc. via Workspace MCP.", detail: "Runs taylorwilsdon/google_workspace_mcp (uvx workspace-mcp). Requires Google OAuth client setup (see project docs) and uvx." },
      { id: "lupa", name: "Lupa (image/video MCP)", description: "Lupa AI image/video generation MCP (lupa.art).", detail: "Remote MCP endpoint (https://mcp.lupa.art/mcp). May require Lupa account/auth. (Name was ambiguous; added lupa-ai-labs MCP.)" },
      { id: "markdownify", name: "Markdownify", description: "Convert PDFs, docs, audio, images, web pages, and YouTube to Markdown.", detail: "MCP server (mcp-markdownify-server) via npx. Useful for turning files/URLs into clean markdown context. Some converters may need local deps (e.g. uv/ffmpeg)." },
      { id: "magic_ui", name: "Magic UI MCP", description: "Animated React/Tailwind landing page components/sections (Magic UI).", detail: "Official @magicuidesign/mcp server via npx. Gives agent access to Magic UI components/sections." },
      { id: "twentyfirst_magic", name: "21st.dev Magic MCP", description: "Community UI components/blocks via 21st.dev MCP.", detail: "Runs @21st-dev/magic (compat proxy) via npx. May require 21st.dev API key/setup; see 21st.dev/mcp for current setup." },
      { id: "shadcn_ui", name: "shadcn/ui MCP", description: "Browse/search/install shadcn/ui primitives and blocks.", detail: "Runs `npx shadcn@latest mcp` (stdio). Useful for adding shadcn components into a project." },
      { id: "three3d", name: "Three3D (3D website MCP)", description: "Search/install free Three.js 3D hero scenes/components for websites.", detail: "Hosted MCP (https://three3d.app/api/mcp). Search 3D scenes/components and install into React/Next.js projects. Free tier." },
      { id: "forma", name: "Forma (3D modeling MCP)", description: "Generate/edit 3D models (GLB/STL/STEP/SVG/PNG) with Forma’s agent-first Rust 3D engine.", detail: "Runs Forma MCP via npx (`forma-3d-mcp`). Great for parametric 3D parts, previews/blueprints, and exporting assets for Three.js/game/print workflows. No API key." },
      { id: "reticle", name: "Reticle (web app proof)", description: "Verify real running web apps with evidence (pass/fail/cannot tell).", detail: "Runs `npx @reticlehq/server mcp` (stdio). For best results run `reticle init` in the target web project; then ask agent to verify a flow." },
      { id: "ui_skills", name: "UI Skills (registry MCP)", description: "Browse/fetch UI design-engineering skills (baseline-ui, motion, etc.) on demand.", detail: "Hosted MCP (https://www.ui-skills.com/mcp) from ibelick/ui-skills. Tools: list_skills, get_skill. Use selectively when a UI pattern needs a specific skill." },
      { id: "rea", name: "REA", description: "Investigate how a reference app or website works, then build a similar feature.", detail: "Official REA MCP server · runs locally through the pinned rea-agents package. Native analysis may require optional tools." },
      { id: "codebase_memory", name: "Codebase Memory (CBM)", description: "Index a codebase into a local knowledge graph for call paths, impact analysis, and structural search.", detail: "DeusData codebase-memory-mcp (stdio). Install the binary first (`codebase-memory-mcp` on PATH), then add. See the codebase-memory-mcp skill for setup." },
      { id: "bla", name: "BLA (Anti-RE Defense)", description: "Harden your own app/binary/artifacts against AI reverse-engineering (defensive).", detail: "qybaihe/bla MCP server via npx (`bla-agents mcp`). Use on software you own/are authorized to protect. See the bla-anti-reverse-engineering skill." },
      { id: "apify", name: "Apify", description: "Run web scraping/automation Actors and pull structured data.", detail: "Apify MCP server via npx. Requires APIFY_TOKEN in ~/.claude-free/mcp.json (env) after adding. See the apify-web-automation skill." },
      { id: "xerj", name: "XERJ Search", description: "Local agent search/MCP for code/docs (BM25/vector/hybrid) with fast retrieval.", detail: "xerj-org/xerj MCP (`xerj mcp`). Needs XERJ running (default XERJ_URL=http://127.0.0.1:9200). See the xerj-code-search skill." },
      { id: "openwhispr", name: "OpenWhispr", description: "Connect OpenWhispr notes, transcripts, dictionary, and transcriptions to Spyro.", detail: "Official OpenWhispr MCP (https://mcp.openwhispr.com/mcp). Add connector, then sign in / provide API key as required by OpenWhispr. Not built in." },
      { id: "playwright", name: "Playwright", description: "Open pages and interact with websites through browser automation.", detail: "Runs the official Playwright MCP package via npx." },
      { id: "chrome_devtools", name: "Chrome DevTools MCP", description: "Control and inspect a live Chrome browser with the official Chrome DevTools MCP server.", detail: "Official Chrome DevTools MCP package via npx. Requires Chrome/Chromium installed; useful for debugging, performance traces, and browser automation." },
      { id: "mcp_chrome", name: "MCP Chrome (your browser)", description: "Control your real Chrome session via the mcp-chrome extension/bridge (tabs, screenshots, DOM, bookmarks, etc.).", detail: "Requires Chrome extension + mcp-chrome-bridge installed and running (default http://127.0.0.1:12306/mcp). Setup: install extension from hangwin/mcp-chrome, then `npm install -g mcp-chrome-bridge` and start the bridge." },
      { id: "browser_use", name: "Browser Use", description: "Give Spyro persistent local browser controls for research and multi-step web tasks.", detail: "Official open-source Browser Use CLI MCP · uses Spyro's current model for decisions. Requires uvx and a supported local Chrome browser; no Browser Use Cloud key is needed." },
      { id: "sequential_thinking", name: "Sequential Thinking", description: "A structured planning tool for problems that need several steps.", detail: "Runs the official MCP reference package via npx." },
      { id: "officemcp", name: "Microsoft Office · OfficeMCP", description: "Let Spyro work with the installed Word, Excel, and PowerPoint apps, plus Access, Publisher, Visio, and other Office apps.", detail: "Windows only. Requires Microsoft Office installed on this same PC and uv/uvx available on PATH. Desktop actions ask for approval. Configure this connector in the Windows Spyro app to watch Office documents change in their native apps." },
    ];
    return (
      <div className="connectors-tab-panel">
      <section className="home-connectors" aria-labelledby="connectors-title">
        <div className="home-connectors-header">
          <span className="home-connectors-mark" aria-hidden="true"><Icon name="plug" size={22} /></span>
          <div><h2 id="connectors-title">Connectors</h2><p>Manage the tools Spyro can use while you build.</p></div>
        </div>
        <div className="connector-section-heading"><div><h3>Built-in web research</h3><p>Available directly in Spyro without adding an MCP connector.</p></div><span>BUILT IN</span></div>
        <ScraplingCard />
        <div className="connector-section-heading connector-section-heading-spaced"><div><h3>Built-in integrations</h3><p>n8n runs inside Spyro (no external tab).</p></div><span>BUILT IN</span></div>
        <article className="connector-card">
          <div className="connector-card-main">
            <span className="connector-card-icon"><Icon name="automation" size={20} /></span>
            <div className="connector-card-copy">
              <strong>n8n workflows · built into Spyro</strong>
              <span>n8n auto-starts locally and opens inside Spyro. No external link.</span>
            </div>
            <span className={`connector-status${n8n?.connected ? " connected" : ""}`}>
              <i />{n8n?.connected ? `MCP connected · ${n8n.tools} tools` : "Embedded"}
            </span>
          </div>
          <p className="connector-card-help">Spyro starts n8n automatically in the background and embeds it here. If it’s the first run, n8n may ask for its own local owner setup inside the panel.</p>
          <div className="connector-card-actions">
            <button className="btn-send connector-action" onClick={() => setShowN8nPanel((v) => !v)}><span>{showN8nPanel ? "Hide n8n" : "Open n8n"}</span></button>
            <button className="composer-chip connector-action" onClick={onRefreshMcp}><span>Refresh MCP</span></button>
          </div>
          {showN8nPanel && (
            <div style={{ marginTop: 12, border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", background: "#111" }}>
              <iframe src="/embedded-n8n/" title="n8n" style={{ width: "100%", height: 720, border: 0, background: "#fff" }} />
            </div>
          )}
          <details style={{ marginTop: 12 }}>
            <summary style={{ cursor: "pointer", color: "var(--text-dim)", fontSize: 13 }}>Advanced: connect n8n MCP to Spyro agent (optional)</summary>
            <div className="n8n-connector-form" style={{ marginTop: 10 }}>
              <label htmlFor="n8n-mcp-url">n8n MCP address</label>
              <input id="n8n-mcp-url" type="url" value={n8nUrl} onChange={(event) => setN8nUrl(event.target.value)} />
              <label htmlFor="n8n-mcp-key">n8n MCP API key</label>
              <input id="n8n-mcp-key" type="password" autoComplete="new-password" value={n8nApiKey} onChange={(event) => setN8nApiKey(event.target.value)} placeholder={n8n ? "Enter a new key to replace the saved key" : "Paste MCP key from n8n settings"} />
            </div>
            {n8nMessage && <p className="connector-card-help" role="status">{n8nMessage}</p>}
            <div className="connector-card-actions">
              <button className="composer-chip" disabled={n8nBusy} onClick={async () => {
                setN8nBusy(true); setN8nMessage("");
                try {
                  const r = await fetch("/api/mcp/n8n/start", { method: "POST" });
                  const d = await r.json();
                  setN8nMessage(d.message || d.error || "n8n start requested.");
                } catch (e: any) { setN8nMessage(e?.message || "Could not start n8n."); }
                finally { setN8nBusy(false); }
              }}>{n8nBusy ? "Working…" : "Start n8n"}</button>
              <button className="btn-send" disabled={n8nBusy || !n8nApiKey.trim()} onClick={() => void configureN8n()}>{n8nBusy ? "Connecting…" : n8n ? "Save key and reconnect" : "Connect MCP"}</button>
            </div>
            <div className="connector-section-heading connector-section-heading-spaced"><div><h3>Use Spyro as an n8n node</h3><p>Call Spyro’s full agent from any workflow.</p></div></div>
            <p className="connector-card-help">Generate a token, then create the “Spyro API” credential in n8n. Set its server URL and token.</p>
            {spyroNodeEndpoint && <div className="n8n-connector-form"><label htmlFor="spyro-node-endpoint">Spyro agent endpoint</label><input id="spyro-node-endpoint" readOnly value={spyroNodeEndpoint} /><label htmlFor="spyro-node-token">Integration token (shown once)</label><input id="spyro-node-token" readOnly value={spyroNodeToken} /></div>}
            <div className="connector-card-actions"><button className="composer-chip" disabled={n8nBusy} onClick={() => void createSpyroNodeToken()}>{spyroNodeToken ? "Replace Spyro node token" : "Create Spyro node token"}</button></div>
          </details>
        </article>
        <div className="connector-section-heading connector-section-heading-spaced"><div><h3>Other connected services</h3><p>Connect local apps and external tools when you need them.</p></div></div>
        <article className="connector-card">
          <div className="connector-card-main">
            <span className="connector-card-icon"><Icon name="server" size={20} /></span>
            <div className="connector-card-copy">
              <strong>VoiceStudio</strong>
              <span>Local speech generation and transcription through MCP.</span>
            </div>
            <span className={`connector-status${voiceStudio?.connected ? " connected" : voiceStudio ? " unavailable" : ""}`}>
              <i />{voiceStudio?.connected ? `Connected · ${voiceStudio.tools} tools` : voiceStudio ? "Configured · unavailable" : "Not configured"}
            </span>
          </div>
          <p className="connector-card-help">
            {voiceStudio?.connected
              ? "VoiceStudio tools are available to Spyro. Audio processing stays with your local VoiceStudio installation."
              : voiceStudio?.error
                ? `Connection failed: ${voiceStudio.error}. Start VoiceStudio, then refresh the connection.`
                : "Start VoiceStudio, merge its MCP entry into ~/.claude-free/mcp.json, then connect to load its speech tools. Keep any existing server entries."}
          </p>
          {!voiceStudio?.connected && (
            <pre className="connector-config"><code>{`{
  "mcpServers": {
    "voicestudio": {
      "type": "http",
      "url": "http://127.0.0.1:3900/mcp/",
      "headers": { "X-OmniVoice-Client-Id": "spyro-studio" }
    }
  }
}`}</code></pre>
          )}
          <div className="connector-card-actions">
            <a className="composer-chip connector-link" href="https://github.com/debpalash/VoiceStudio" target="_blank" rel="noreferrer">VoiceStudio setup ↗</a>
            <button className="composer-chip" onClick={onRefreshMcp}>{voiceStudio?.connected ? "Refresh connection" : "Connect / refresh"}</button>
          </div>
        </article>
        {otherServers.map((server) => (
          <article className="connector-card connector-card-compact" key={server.name}>
            <div className="connector-card-main">
              <span className="connector-card-icon"><Icon name="plug" size={19} /></span>
              <div className="connector-card-copy">
                <strong>{server.name}</strong>
                <span>{server.url || server.command || `${server.transport} MCP connector`}</span>
              </div>
              <span className={`connector-status${server.connected ? " connected" : " unavailable"}`}>
                <i />{server.connected ? `Connected · ${server.tools} tools` : "Configured · unavailable"}
              </span>
            </div>
            {server.error && <p className="connector-card-help">Connection failed: {server.error}</p>}
            <div className="connector-card-actions">
              <button className="composer-chip connector-action" onClick={() => void removeMcp(server.name)}><span>Remove</span></button>
            </div>
          </article>
        ))}
        <div className="connector-catalog-heading">
          <h3>Add custom MCP</h3>
          <p>Add any MCP server by name + JSON config, or paste a full <code>{"{mcpServers:{...}}"}</code> block. You can also tell Spyro in chat: “add this MCP…” and it will use the <code>manage_mcp</code> tool.</p>
        </div>
        <article className="connector-card">
          <div className="n8n-connector-form">
            <label htmlFor="custom-mcp-name">MCP name</label>
            <input id="custom-mcp-name" value={customMcpName} onChange={(e) => setCustomMcpName(e.target.value)} placeholder="my-mcp-server" />
            <label htmlFor="custom-mcp-file">Import JSON file (optional)</label>
            <input id="custom-mcp-file" type="file" accept=".json,application/json" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              try {
                const text = await f.text();
                JSON.parse(text); // validate
                setCustomMcpJson(text);
                if (!customMcpName.trim()) setCustomMcpName(f.name.replace(/\.json$/i, "").replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(0, 64));
                setCustomMcpMsg(`Loaded ${f.name}. Review then click Add MCP.`);
              } catch { setCustomMcpMsg("Invalid JSON file."); }
              e.currentTarget.value = "";
            }} />
            <label htmlFor="custom-mcp-json">Config JSON (or full mcpServers object)</label>
            <textarea id="custom-mcp-json" value={customMcpJson} onChange={(e) => setCustomMcpJson(e.target.value)} rows={7} style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }} />
          </div>
          {customMcpMsg && <p className="connector-card-help" role="status">{customMcpMsg}</p>}
          <div className="connector-card-actions">
            <button className="btn-send connector-action" disabled={customMcpBusy} onClick={() => void addCustomMcp()}><span>{customMcpBusy ? "Adding…" : "Add MCP"}</span><Icon name="plus" size={14} /></button>
            <button className="composer-chip connector-action" onClick={onRefreshMcp}><span>Refresh</span></button>
          </div>
        </article>
        <div className="connector-catalog-heading">
          <h3>Browse connectors</h3>
          <p>Add a connector to make its tools available in Spyro. Local connectors run on this machine.</p>
        </div>
        <div className="connector-catalog">
          {catalog.map((entry) => {
            const server = mcpServers.find((item) => item.name === entry.id);
            return <article className="connector-card connector-catalog-card" key={entry.id}>
              <div className="connector-card-main">
                <span className="connector-card-icon"><Icon name="plug" size={19} /></span>
                <div className="connector-card-copy"><strong>{entry.name}</strong><span>{entry.description}</span></div>
                {server && <span className={`connector-status${server.connected ? " connected" : " unavailable"}`}><i />{server.connected ? `Connected · ${server.tools} tools` : "Added · unavailable"}</span>}
              </div>
              <p className="connector-card-help">{entry.detail}{server?.error ? ` Connection error: ${server.error}` : ""}</p>
              <div className="connector-card-actions">
                {server ? <>
                  {entry.id === "github" && <button className="composer-chip connector-action" onClick={onOpenMcpOAuth}><span>Sign in</span><Icon name="arrow" size={14} /></button>}
                  <button className="composer-chip connector-action" onClick={onRefreshMcp}><span>Refresh connection</span><Icon name="refresh" size={14} /></button>
                </> : <button className="btn-send connector-action" disabled={installingConnector !== null} onClick={() => void installConnector(entry.id)}><span>{installingConnector === entry.id ? "Adding…" : "Add connector"}</span><Icon name="plus" size={14} /></button>}
              </div>
            </article>;
          })}
        </div>
        {connectorError && <p className="connector-catalog-error" role="alert">{connectorError}</p>}
        <div className="connectors-footer">
          <span>Connector settings are stored locally in Spyro.</span>
          <div className="connectors-footer-actions">
            <button className="composer-chip" onClick={onRefreshMcp}>Refresh all connectors</button>
          </div>
        </div>
      </section>
      </div>
    );
  };

  return (
    <div className={`home-workspace${railCollapsed ? " rail-collapsed" : ""}`}>
      <div className="home-with-tabs">
        <div className="home-tab-panels">
          {tab === "idea" && <IdeaBox />}
          {tab === "projects" && <ProjectsTab />}
          {tab === "connectors" && <ConnectorsTab />}
          {tab === "apps" && <AppsTab />}
          {tab === "automations" && <AutomationsTab />}
        </div>
      </div>
      <nav className={`home-rail${railCollapsed ? " collapsed" : ""}`} aria-label="Main navigation">
        <div className="home-rail-top">
          <span className="home-rail-label">Workspace</span>
          <button type="button" className="home-rail-collapse" onClick={() => setRailCollapsed((v) => !v)} aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"} title={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <span style={{ display: "inline-flex", transform: railCollapsed ? "rotate(0deg)" : "rotate(180deg)", transition: "transform .18s ease" }}>
              <Icon name="chevron" size={16} />
            </span>
          </button>
        </div>
        <button className={tab === "idea" ? "active" : ""} onClick={() => setTab("idea")} title="Home"><Icon name="home" /> <span className="home-rail-text">Home</span></button>
        <button className={tab === "projects" ? "active" : ""} onClick={() => setTab("projects")} title="Projects"><Icon name="folder" /> <span className="home-rail-text">Projects</span></button>
        <button onClick={onOpenSettings} title="Settings"><Icon name="settings" /> <span className="home-rail-text">Settings</span></button>
        <button className={tab === "connectors" ? "active" : ""} onClick={() => setTab("connectors")} title="Connectors"><Icon name="plug" /> <span className="home-rail-text">Connectors</span></button>
        <button className={tab === "apps" ? "active" : ""} onClick={() => setTab("apps")} title="Spyro Apps"><Icon name="sparkles" /> <span className="home-rail-text">Spyro Apps</span></button>
        <button className={tab === "automations" ? "active" : ""} onClick={() => setTab("automations")} title="Automations"><Icon name="automation" /> <span className="home-rail-text">Automations</span></button>
        <button className="home-max-link" onClick={onOpenMaxBuilder} title="Spyro Max (Beta)"><Icon name="sparkles" /> <span className="home-rail-text">Spyro Max <small>Beta</small></span></button>
        <button className="home-agent-link" onClick={onOpenAgents} title="Beta testing"><Icon name="sparkles" /> <span className="home-rail-text">Beta testing</span></button>
      </nav>
    </div>
  );
}

const HINTS = [
  "List the files in this folder and summarize the project.",
  "Build a small React stopwatch in ./stopwatch and tell me how to run it.",
  "Find where the API base URL is configured.",
];

const REPO_URL = "https://github.com/lingzi3628-dot/spyro-studio";
const SPYRO_MAX_URL = import.meta.env.VITE_SPYRO_MAX_URL || "http://localhost:8791/max/conversations";

function SpyroMaxWorkspace() {
  const [ready, setReady] = useState(false);
  const [maxUrl, setMaxUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      try {
        const mode = localStorage.getItem('spyro-max-backend-mode') || 'embedded';
        const external = localStorage.getItem('spyro-max-backend-url') || '';
        const response = await fetch("/api/max/status", { cache: "no-store" });
        const status = response.ok ? await response.json() : null;
        if (!active) return;
        const url = mode === 'external' && external ? external.replace(/\/$/, '') + '/max/conversations' : (status?.url || null);
        setReady(mode === 'external' ? Boolean(url) : status?.ready === true);
        if (url) setMaxUrl(url);
      } catch {
        if (!active) return;
        setReady(false);
      }
      if (active) timer = setTimeout(check, 2500);
    };

    void check();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!ready || !maxUrl) {
    return (
      <div className="max-builder-starting" role="status" aria-live="polite">
        <span className="max-builder-starting-spinner" aria-hidden="true" />
        <strong>Starting Spyro Max Builder</strong>
        <p>The Spyro Technologies agentic builder services are starting. This can take a few minutes on first launch.</p>
      </div>
    );
  }

  return <iframe title="Spyro Max Builder" src={maxUrl} allow="clipboard-read; clipboard-write" />;
}

const COMMANDS = [
  { cmd: "/preview", desc: "Open the latest Word, Excel, PowerPoint, or PDF file in the chat editor" },
  { cmd: "/guide", desc: "Open the guide: plugins, projects, MCP, troubleshooting" },
  { cmd: "/help", desc: "Show this help" },
  { cmd: "/clear", desc: "Clear the conversation" },
  { cmd: "/compact", desc: "Compact the context" },
  { cmd: "/context", desc: "Show how full the context window is" },
  { cmd: "/cost", desc: "Show token usage and spend for this session" },
  { cmd: "/usage", desc: "Alias for /cost" },
  { cmd: "/model", desc: "Open model settings" },
  { cmd: "/auto", desc: "Toggle auto-approve" },
  { cmd: "/plan", desc: "Show the current plan" },
  { cmd: "/permissions", desc: "Review or edit tool permissions" },
  { cmd: "/hooks", desc: "List configured lifecycle hooks" },
  { cmd: "/mcp", desc: "List connected MCP servers and tools" },
  { cmd: "/memory", desc: "Search local project memory; use show, on, off, or clear" },
  { cmd: "/output-style", desc: "Cycle or set the output style" },
  { cmd: "/add-dir", desc: "Add another folder to this session" },
  { cmd: "/skills", desc: "List available skills" },
  { cmd: "/agents", desc: "List available subagents" },
  { cmd: "/teams", desc: "Plan, discuss, build, and verify with agents" },
  { cmd: "/plugins", desc: "Manage plugins" },
  { cmd: "/review", desc: "Review the current git diff" },
  { cmd: "/security-review", desc: "Security review of the current diff" },
  { cmd: "/pr-comments", desc: "Review comments on a GitHub pull request" },
  { cmd: "/init", desc: "Generate a CLAUDE.md project memory file" },
  { cmd: "/doctor", desc: "Run environment diagnostics" },
  { cmd: "/statusline", desc: "Configure the custom status line" },
  { cmd: "/terminal-setup", desc: "Terminal and shell integration help" },
  { cmd: "/rewind", desc: "Rewind the conversation to an earlier checkpoint" },
  { cmd: "/git", desc: "Show git status and recent commits" },
  { cmd: "/sessions", desc: "Saved sessions live in the sidebar" },
  { cmd: "/new", desc: "Start a new session" },
  { cmd: "/bug", desc: "Open the issue tracker" },
  { cmd: "/release-notes", desc: "Open the changelog" },
];

const BUILTIN_NAMES = new Set(COMMANDS.map((c) => c.cmd.slice(1)));

const HELP = [
  "Commands:",
  ...COMMANDS.map((c) => `${c.cmd.padEnd(11)}${c.desc}`),
].join("\n");

function basename(p: string): string {
  if (!p) return "";
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function when(ts: number): string {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function formatTok(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

function CollabPresence({ agent }: { agent: ReturnType<typeof useAgent> }) {
  const collab = agent.collab;
  if (!collab) return null;
  const [open, setOpen] = useState(false);
  const members = collab.members || [];
  const count = members.length;
  const isHost = collab.room !== null;
  const you = members.find((m) => m.local);

  return (
    <div className="collab-presence">
      <button
        className={`icon-btn${isHost ? " active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title={isHost ? `Collaboration room open (${count})` : "Start a collaboration session"}
      >
        <span className="collab-dot" style={{ background: you?.color || "#7c9cff" }} />
        {count > 1 && <span className="collab-count">{count}</span>}
      </button>
      {open && (
        <div className="collab-popover">
          <div className="collab-header">
            {isHost ? (
              <>
                <strong>Room: {collab.room}</strong>
                <span className="badge">{collab.readOnly ? "Read-only" : "Editing allowed"}</span>
              </>
            ) : (
              <span className="muted">No room open</span>
            )}
          </div>
          <div className="collab-members">
            {members.map((m) => (
              <div key={m.id} className="collab-member">
                <span
                  className="collab-avatar"
                  style={{ background: m.color }}
                  title={m.name}
                >
                  {m.name[0].toUpperCase()}
                </span>
                <span className="collab-name">{m.name}{m.local && " (you)"}</span>
                <span className={`collab-role ${m.role}`}>{m.role}</span>
                {isHost && m.id !== you?.id && (
                  <>
                    <button
                      className="icon-btn tiny"
                      onClick={() => agent.collabSetRole(m.id, m.role === "editor" ? "viewer" : "editor")}
                      title={m.role === "editor" ? "Make viewer" : "Allow editing"}
                    >
                      <Icon name={m.role === "editor" ? "edit" : "eye"} size={14} />
                    </button>
                    <button
                      className="icon-btn tiny danger"
                      onClick={() => agent.collabSetRole(m.id, "viewer")}
                      title="Remove"
                    >
                      ×
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
          {isHost && (
            <div className="collab-actions">
              <button className="btn secondary" onClick={agent.collabCloseRoom}>
                Close room
              </button>
              {collab.url && (
                <button
                  className="btn"
                  onClick={() => {
                    navigator.clipboard.writeText(collab.url!);
                    alert("Invite link copied!");
                  }}
                >
                  Copy invite link
                </button>
              )}
              <label className="collab-readonly-toggle">
                <input
                  type="checkbox"
                  checked={collab.readOnly}
                  onChange={(e) => agent.collabSetReadOnly(e.target.checked)}
                />
                Read-only for guests
              </label>
            </div>
          )}
          {!isHost && (
            <button className="btn" onClick={agent.collabCreateRoom}>
              Create collaboration room
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ExpoQrPopup() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const lastKey = (globalThis as any).__spyroExpoQrLastKey || { current: "" };
  (globalThis as any).__spyroExpoQrLastKey = lastKey;
  useEffect(() => {
    let dead = false;
    const check = async () => {
      for (const portUrl of ["http://127.0.0.1:19000", "http://127.0.0.1:8081", "http://127.0.0.1:8082"]) {
        try {
          const r = await fetch(`/api/spyro-box/status?url=${encodeURIComponent(portUrl)}`, { cache: "no-store" });
          const d = await r.json();
          const expo = d?.expoUrl || (d?.maybeExpo ? d?.recommendedUrl : null);
          if (d?.ok && expo && d?.qrDataUrl) {
            const key = String(expo);
            if (key !== lastKey.current) {
              lastKey.current = key;
              if (!dead) { setStatus(d); setOpen(true); }
            }
            return;
          }
        } catch {}
      }
    };
    check();
    const t = setInterval(check, 20000);
    return () => { dead = true; clearInterval(t); };
  }, []);
  if (!open || !status) return null;
  const expo = status.expoUrl || status.recommendedUrl;
  const copy = async (v?: string) => { if (!v) return; try { await navigator.clipboard.writeText(v); } catch {} };
  return (
    <div className="modal-overlay" onClick={() => setOpen(false)} style={{ zIndex: 1200 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <div className="panel-head">
          <span>Expo QR ready</span>
          <button className="icon-btn" onClick={() => setOpen(false)}>×</button>
        </div>
        <div className="panel-hint">Scan with Expo Go / camera. This pops up when a new Expo preview is detected.</div>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap", marginTop: 12 }}>
          {status.qrDataUrl && <img src={status.qrDataUrl} alt="Expo QR" style={{ width: 180, height: 180, borderRadius: 10, background: "#fff", padding: 6 }} />}
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 12, color: "var(--text-dim)", wordBreak: "break-all" }}>{expo}</div>
            {status.webUrl && <div style={{ fontSize: 12, color: "var(--text-dim)", wordBreak: "break-all", marginTop: 8 }}>PC web: {status.webUrl}</div>}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              <button className="composer-chip" onClick={() => copy(expo)}>Copy exp://</button>
              {status.webUrl && <button className="composer-chip" onClick={() => window.open(status.webUrl, "_blank")}>Open on PC</button>}
              <button className="composer-chip" onClick={() => { lastKey.current = expo; setOpen(false); }}>Dismiss</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const agent = useAgent();
  const [showSettings, setShowSettings] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [showFolder, setShowFolder] = useState(false);
  const [folderMode, setFolderMode] = useState<"workspace" | "addDir">("workspace");
  const [showFiles, setShowFiles] = useState(false);
  const [showPlugins, setShowPlugins] = useState(false);
  const [showNav, setShowNav] = useState(false);
  const [showCheckpoints, setShowCheckpoints] = useState(false);
  const [showMcpOauth, setShowMcpOauth] = useState(false);
  const [showBuildTools, setShowBuildTools] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showDiscordReminder, setShowDiscordReminder] = useState(false);
  const [agentPhoneOpen, setAgentPhoneOpen] = useState(true);
  const [agentPhoneDismissedId, setAgentPhoneDismissedId] = useState("");
  const [runBannerVisible, setRunBannerVisible] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<{ version: string; url: string; name?: string } | null>(null);
  const [discordJoined, setDiscordJoined] = useState(() => localStorage.getItem("cf-discord-joined") === "true");
  const [showGuide, setShowGuide] = useState(false);
  const [errDialog, setErrDialog] = useState<ErrorInfo | null>(null);
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [documents, setDocuments] = useState<AttachedDocument[]>([]);
  const [uploadsPending, setUploadsPending] = useState(false);
  const [showUploadMenu, setShowUploadMenu] = useState(false);
  const uploadReaders = useRef(0);
  const uploadMenuRef = useRef<HTMLDivElement>(null);
  const buildToolsRef = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const documentRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!showUploadMenu) return;
    const close = (event: MouseEvent) => {
      if (event.target instanceof Node && !uploadMenuRef.current?.contains(event.target)) setShowUploadMenu(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [showUploadMenu]);
  useEffect(() => {
    if (!showBuildTools) return;
    const close = (event: MouseEvent) => {
      if (event.target instanceof Node && !buildToolsRef.current?.contains(event.target)) setShowBuildTools(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [showBuildTools]);
  const [viewPath, setViewPath] = useState<string | null>(null);
  const [input, setInput] = useState(() => {
    try {
      const u = new URL(window.location.href);
      return u.searchParams.get('prefill') || '';
    } catch { return ''; }
  });
  const [replyFont, setReplyFont] = useState<string>(() => localStorage.getItem("spyro-reply-font") || "serif");
  const [workflowStarterIdea, setWorkflowStarterIdea] = useState<string | null>(null);
  const [expanding, setExpanding] = useState(false);
  const [dictating, setDictating] = useState(false);
  const recognitionRef = useRef<any>(null);
  const [callMode, setCallMode] = useState(false);
  const callModeRef = useRef(false);
  const callRecRef = useRef<any>(null);
  const lastSpokenMsgRef = useRef<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  // "home" until the user actually starts something, then "chat".
  // "home" is the start screen; "chat" is the unified chat/build screen.
  const [view, setView] = useState<"home" | "max" | "chat" | "ide" | "video" | "agents">(() => {
    const saved = localStorage.getItem("cf-last-view");
    if (saved === "build") return "chat"; // unified: no separate build screen
    // Don't auto-restore Max; returning Home from Max should land on Home.
    return saved === "chat" ? saved : "home";
  });
  const [maxTransition, setMaxTransition] = useState(false);
  const [showTryMaxPopup, setShowTryMaxPopup] = useState(() => !localStorage.getItem("spyro-try-max-seen"));
  const [recoverLegacyView, setRecoverLegacyView] = useState(() => !localStorage.getItem("cf-last-view"));
  const videoReturnView = useRef<"home" | "chat">("chat");
  const [conversationMode, setConversationMode] = useState<"assistant" | "build">(() =>
    localStorage.getItem("cf-active-workspace") === "build" ? "build" : "assistant",
  );
  useEffect(() => {
    // Never persist "max" as a restorable home view; it causes return-home -> max loops.
    localStorage.setItem("cf-last-view", view === "max" ? "home" : view);
  }, [view]);
  useEffect(() => {
    // Before Spyro remembered the selected screen, an upgraded install could
    // restore the transcript behind the home screen. Reveal that conversation
    // once when the server rehydrates it; preserve the user's choice later.
    if (!recoverLegacyView || !agent.connected || agent.items.length === 0) return;
    setConversationMode(agent.workspace === "build" ? "build" : "assistant");
    setView("chat");
    setRecoverLegacyView(false);
  }, [agent.connected, agent.items.length, agent.workspace, recoverLegacyView]);
  const [activeTemplate, setActiveTemplate] = useState<HomeTemplate | null>(null);
  const [chatTemplates, setChatTemplates] = useState<HomeTemplate[]>([]);
  useEffect(() => {
    let live = true;
    fetch("/spyro-templates/templates.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!live) return;
        const list = Array.isArray(data?.templates) ? data.templates : [];
        setChatTemplates(list.filter((item: any) => item?.slug && item?.name && item?.thumbnail).slice(0, 6).map((item: any) => ({
          slug: item.slug,
          name: item.name,
          description: item.description || "Start from this ready-made project and make it your own.",
          category: item.category,
          thumbnail: item.thumbnail,
          suggestions: Array.isArray(item.suggestions) ? item.suggestions.filter((s: any) => s?.label && s?.prompt).slice(0, 5) : [],
        })));
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const [account, setAccount] = useState<any>(null);
  // "loading" until we know whether this person already has an account. Starting
  // at "welcome" flashed the new-user onboarding at existing users on every
  // launch, because the account check is async.
  const [onboard, setOnboard] = useState<{ step: "loading" | "welcome" | "create" | "signin" | "product" | "ways" | "intro" | "done"; mode: Mode | null }>({
    step: "loading",
    mode: null,
  });

  useEffect(() => {
    let disposed = false;
    const checkUpdate = async () => {
      try {
        const response = await fetch("/api/update", { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json();
        if (disposed || !result.updateAvailable || !result.latestVersion || !result.releaseUrl) return;
        if (localStorage.getItem("cf-update-dismissed") === result.latestVersion) return;
        setAvailableUpdate({ version: result.latestVersion, url: result.releaseUrl, name: result.releaseName });
      } catch {
        // Offline or GitHub unavailable: keep the app usable and check later.
      }
    };
    void checkUpdate();
    const interval = window.setInterval(checkUpdate, 60 * 60 * 1000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, []);

  /** After sign-up or sign-in: choose the Spyro product first. */
  const afterAccount = (acc: any) => {
    setAccount(acc);
    if (acc?.sessionToken) localStorage.setItem("cf-session", acc.sessionToken);
    setOnboard((o) => ({ ...o, step: "product" }));
  };

  /** Back to the welcome screen, with the stored session forgotten. */
  const signOut = () => {
    localStorage.removeItem("cf-session");
    localStorage.removeItem("cf-onboarded");
    setAccount(null);
    setOnboard({ step: "welcome", mode: null });
    setView("chat");
  };

  /** Change the password on the local account. */
  const changePassword = async (current: string, next: string) => {
    const r = await fetch("/api/account?action=changepassword", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current, next }),
    });
    return r.json();
  };

  /** After "Continue": remember the choice, then drop them into the app. */
  const finishOnboarding = async (mode: Mode) => {
    localStorage.setItem("cf-onboarded", "1");
    setOnboard({ step: "done", mode });
    try {
      await fetch("/api/account?action=onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboarded: true, mode }),
      });
    } catch {
      /* the choice is a nicety, not a gate */
    }
    setView("chat");
  };

  const openSpyroMax = async () => {
    localStorage.setItem("cf-onboarded", "1");
    try {
      await fetch("/api/account?action=onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboarded: true, mode: "max" }),
      });
    } catch {
      /* Keep the local choice usable if account sync is offline. */
    }
    setOnboard({ step: "done", mode: "idea" });
    const mode = localStorage.getItem('spyro-max-backend-mode') || 'embedded';
    const external = localStorage.getItem('spyro-max-backend-url') || '';
    let target = window.location.port === '5173' ? 'http://127.0.0.1:8791/max-ui/' : `${window.location.origin}/max-ui/`;
    try {
      const r = await fetch('/api/max/status', { cache: 'no-store' });
      const j = r.ok ? await r.json() : null;
      if (mode === 'external' && external) target = external.replace(/\/$/, '') + '/max/conversations';
      else if (j?.url) target = String(j.url).replace('/max/conversations', '/').replace(/\/$/, '') + '/';
    } catch {}
    // Dev Max UI runs on :3001; prefer it when available.
    target = window.location.port === '5173' ? 'http://127.0.0.1:8791/max-ui/' : `${window.location.origin}/max-ui/`;
    setMaxTransition(true);
    window.setTimeout(() => { window.location.assign(target); }, 900);
  };

  // Resume an existing session instead of showing the welcome screen again.
  // The window stays on a neutral splash until we know which it is.
  useEffect(() => {
    let live = true;
    const token = localStorage.getItem("cf-session") || "";

    /** The server may still be starting; give it a few chances before giving up. */
    const loadAccount = async (): Promise<any | null> => {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (!live) return null;
        try {
          const r = await fetch("/api/account");
          if (r.ok) return await r.json();
        } catch {
          /* not up yet — retry */
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      return null;
    };

    (async () => {
      const j = await loadAccount();
      if (!live) return;

      const cachedBefore = localStorage.getItem("cf-onboarded") === "1";
      const decision = decideRestore(j, cachedBefore);

      // No server, or nobody has signed up here yet, or they never finished:
      // there is nothing more to load.
      if (!j || decision !== "done") {
        setOnboard({ step: decision, mode: null });
        return;
      }

      let acc = j.account;
      if (token) {
        try {
          const s = await fetch("/api/account?action=resume", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          }).then((x) => x.json());
          if (s?.ok) acc = s.account;
        } catch {
          /* keep the account we already fetched */
        }
      }
      if (!live) return;
      setAccount(acc);
      if (acc?.sessionToken) localStorage.setItem("cf-session", acc.sessionToken);
      const onboarded = Boolean(acc?.onboarded);
      localStorage.setItem("cf-onboarded", onboarded ? "1" : "0");
      setOnboard({ step: onboarded ? "done" : "welcome", mode: null });
    })();

    return () => {
      live = false;
    };
  }, []);
  const [ideFolder, setIdeFolder] = useState<string>("");
  const [ideProjects, setIdeProjects] = useState<{ name: string; path: string }[]>([]);
  const [showIdeSettings, setShowIdeSettings] = useState(false);
  // Per-project settings live in .vscode/settings.json inside the open folder,
  // so IDE settings never mix with the app's own preferences.
  const ideSettings = useIdeSettings(ideFolder);
  const [ideChatOpen, setIdeChatOpen] = useState(true);
  // Declared here (not with the other state) because clearRunState() touches them.
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [buildPreviewOpen, setBuildPreviewOpen] = useState(false);
  const observedWorkbookArtifacts = useRef(new Map<string, Extract<ChatItem, { kind: "artifact" }>>(
    agent.items.filter((item): item is Extract<ChatItem, { kind: "artifact" }> => item.kind === "artifact" && /\.(xlsx|xls|ods|csv|tsv|docx|doc|odt|rtf|pptx|ppt|odp|pdf)$/i.test(item.name)).map((item) => [item.path, item]),
  ));
  const previewedWorkbookPaths = useRef(new Set<string>());
  const workbookPreviewRunActive = useRef(agent.running);
  const [showReaGuide, setShowReaGuide] = useState(false);
  const lastSeenUrl = useRef<string | null>(null);
  const foundUrlsRef = useRef<unknown[]>([]);
  // @-mention autocomplete
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  // prompt history
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sessionFilter, setSessionFilter] = useState("");
  const [showClean, setShowClean] = useState(false);
  const [showAgentInvite, setShowAgentInvite] = useState(false);
  const [showMaxChoice, setShowMaxChoice] = useState(false);
  const [activeBetaAgentName, setActiveBetaAgentName] = useState("");
  const betaRunObservedRef = useRef(false);

  useEffect(() => {
    if (agent.running) {
      betaRunObservedRef.current = true;
    } else if (betaRunObservedRef.current) {
      betaRunObservedRef.current = false;
      setActiveBetaAgentName("");
    }
  }, [agent.running]);

  useEffect(() => {
    if (!agent.running) {
      setRunBannerVisible(false);
      return;
    }
    setRunBannerVisible(true);
    const timer = window.setTimeout(() => setRunBannerVisible(false), 10_000);
    return () => window.clearTimeout(timer);
  }, [agent.running]);

  useEffect(() => {
    (window as any).__spyroSendCall = (t: string) => {
      setInput(t);
      setTimeout(() => { (document.querySelector('button[aria-label="Send message"]') as HTMLButtonElement | null)?.click(); }, 120);
    };
  }, [setInput]);

  useEffect(() => {
    if (!callModeRef.current) return;
    if (agent.running) return;
    const msgs = (agent.items || []) as any[];
    const last = [...msgs].reverse().find((m:any) => (m.type === 'assistant' || m.role === 'assistant') && typeof (m.text || m.content) === 'string' && String(m.text || m.content).trim());
    const text = String(last?.text || last?.content || '').trim();
    if (!text || text === lastSpokenMsgRef.current) return;
    lastSpokenMsgRef.current = text;
    try { window.speechSynthesis?.cancel(); } catch {}
    const u = new SpeechSynthesisUtterance(text.slice(0, 1200));
    u.onend = () => { if (callModeRef.current) { try { callRecRef.current?.start?.(); } catch {} } };
    u.onerror = () => { if (callModeRef.current) { try { callRecRef.current?.start?.(); } catch {} } };
    try { window.speechSynthesis?.speak(u); } catch { if (callModeRef.current) { try { callRecRef.current?.start?.(); } catch {} } }
  }, [agent.running, agent.items]);

  const filteredSessions = useMemo(() => {
    const q = sessionFilter.trim().toLowerCase();
    if (!q) return agent.sessions;
    return agent.sessions.filter(
      (s) => (s.title || "").toLowerCase().includes(q) || (s.cwd || "").toLowerCase().includes(q),
    );
  }, [agent.sessions, sessionFilter]);

  useEffect(() => {
    if (view !== "home" || onboard.step !== "done" || !agent.agents.some((profile) => profile.beta !== false)) return;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    if (localStorage.getItem("cf-agent-studio-invite-date") === today) return;
    const timer = window.setTimeout(() => {
      localStorage.setItem("cf-agent-studio-invite-date", today);
      setShowAgentInvite(true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [view, onboard.step, agent.agents]);

  const closeAgentInvite = () => {
    setShowAgentInvite(false);
  };

  const sessionGroups = useMemo(() => {
    const workspaceOf = (session: (typeof filteredSessions)[number]) => session.workspace || "legacy";
    if (view === "home") {
      return ([
        { key: "ask", label: "Chats", sessions: filteredSessions.filter((s) => workspaceOf(s) === "ask") },
        { key: "build", label: "Builds", sessions: filteredSessions.filter((s) => workspaceOf(s) === "build") },
        { key: "legacy", label: "Older sessions", sessions: filteredSessions.filter((s) => workspaceOf(s) === "legacy") },
      ] as const).filter((group) => group.sessions.length > 0);
    }
    const key = agent.workspace;
    const label = key === "build" ? "Builds" : key === "legacy" ? "Older sessions" : "Chats";
    return [{ key, label, sessions: filteredSessions.filter((s) => workspaceOf(s) === key) }];
  }, [agent.sessions, agent.workspace, filteredSessions, view]);

  /** Junk = a session with no real conversation in it. */
  const junkSessions = useMemo(
    () =>
      agent.sessions.filter(
        (s) => (s.messageCount ?? 0) <= 2 || /^(hii+|hi+|hello|new session|test|ok)$/i.test((s.title || "").trim()),
      ),
    [agent.sessions],
  );

  /**
   * Anything that starts a fresh conversation must also drop the preview —
   * otherwise the URL from the previous run lingers into a brand new chat.
   */
  const clearRunState = () => {
    setPreviewUrl(null);
    setShowPreview(true);
    setBuildPreviewOpen(false);
    setActiveTemplate(null);
    lastSeenUrl.current = null;
    foundUrlsRef.current = [];
  };

  const goHome = () => {
    if (agent.running) return;
    clearRunState();
    setConversationMode("assistant");
    void agent.newSession("ask").catch(() => {});
    setView("home");
  };

  const openVideoWorkspace = () => {
    videoReturnView.current = view === "home" ? "home" : "chat";
    setView("video");
  };

  const closeVideoWorkspace = () => setView(videoReturnView.current);

  const sendVideoRequest = (prompt: string) => {
    setView("chat");
    const target = agent.workspace === "legacy" ? "ask" : agent.workspace;
    agent.submit(prompt, [], conversationMode, [], target);
  };

  const startNewWorkspace = (workspace: "ask" | "build") => {
    if (agent.running) return;
    clearRunState();
    setConversationMode(workspace === "build" ? "build" : "assistant");
    if (workspace === "build" && agent.permissionMode === "default") agent.setPermissionMode("acceptEdits");
    setView("chat");
    void agent.newSession(workspace).catch((error) => agent.pushSystem(error?.message || "Could not start a new workspace."));
  };

  const latestBuildSession = agent.sessions
    .filter((session) => session.workspace === "build" && session.messageCount > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];

  const openLatestProject = () => {
    if (agent.running || agent.sessionLoading) return;
    if (!latestBuildSession) {
      setShowNav(true);
      return;
    }
    void resumeBuildSession(latestBuildSession.id);
  };

  const resumeBuildSession = async (id: string) => {
    if (agent.running || agent.sessionLoading) return;
    clearRunState();
    setConversationMode("build");
    setView("chat");
    setShowNav(false);
    try {
      await agent.loadSession(id);
    } catch (error: any) {
      agent.pushSystem(error?.message || "Could not resume this build.");
    }
  };

  /**
   * The IDE is a separate surface: it parks the chat conversation, restores
   * its own, and points the agent at the folder the IDE has open. Leaving puts
   * the chat back exactly as it was, so the two never bleed into each other.
   */
  const enterIde = () => {
    if (agent.running) return;
    returnWorkspaceRef.current = agent.workspace === "build" ? "build" : "ask";
    void agent.swapSurface("ide").then(() => {
      if (ideFolderRef.current) agent.setCwd(ideFolderRef.current);
      setIdeFolder(ideFolderRef.current || agent.cwd);
      setView("ide");
    }).catch((error) => agent.pushSystem(error?.message || "Could not open the IDE workspace."));
  };

  const leaveIde = () => {
    if (agent.running) return;
    ideFolderRef.current = agent.cwd;
    void agent.swapSurface(returnWorkspaceRef.current).then(() => setView("chat")).catch(() => setView("chat"));
  };

  const handleDiscordJoin = () => {
    window.open("https://discord.com/invite/QZQ27rFVn", "_blank", "noopener");
    setDiscordJoined(true);
    localStorage.setItem("cf-discord-joined", "true");
    setShowDiscordReminder(false);
  };

  const dismissDiscordReminder = () => {
    setShowDiscordReminder(false);
    setTimeout(() => {
      if (!discordJoined) setShowDiscordReminder(true);
    }, 24 * 60 * 60 * 1000);
  };

  const enterChat = (path: string) => {
    ideFolderRef.current = "";
    setConversationMode("assistant");
    void agent.newSession("ask").then(() => {
      agent.setCwd(path);
      setView("chat");
    }).catch((error) => agent.pushSystem(error?.message || "Could not open this project chat."));
  };

  /** Start a fresh Build conversation inside an existing project folder. */
  const continueProjectInBuild = async (path: string) => {
    if (agent.running || agent.sessionLoading) return;
    clearRunState();
    setActiveTemplate(null);
    setConversationMode("build");
    setView("chat");
    try {
      await agent.newSession("build", true);
      agent.setWorkspaceCwd(path);
    } catch (error: any) {
      agent.pushSystem(error?.message || "Could not reopen this project in Build.");
    }
  };

  /** Create a new project folder and open it in the IDE. */
  const createProjectFolder = async (dir: string) => {
    try {
      const r = await fetch("/api/fs/op?action=create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: dir, kind: "dir" }),
      });
      const j = await r.json();
      if (j?.error) {
        setIdeProjects((p) => p);
        openIdeFolder(dir);
        return;
      }
      openIdeFolder(dir);
    } catch {
      openIdeFolder(dir);
    }
  };

  const openIdeFolder = async (path: string) => {
    if (agent.running) return;
    ideFolderRef.current = path;
    localStorage.setItem("cf-ide-folder", path);
    try {
      await fetch("/api/fs/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: `${path}/.spyro-ide`, content: JSON.stringify({ openedAt: Date.now() }, null, 2) }),
      });
    } catch { /* best effort */ }
    returnWorkspaceRef.current = agent.workspace === "build" ? "build" : "ask";
    try {
      await agent.newSession("ide");
      agent.setCwd(path);
      setIdeFolder(path);
      setView("ide");
    } catch (error: any) {
      agent.pushSystem(error?.message || "Could not open the IDE workspace.");
    }
  };

  /**
   * Restore the last IDE folder — but only if it still exists.
   *
   * A remembered folder that has since been renamed or deleted would leave the
   * editor showing a phantom project while the agent worked somewhere else
   * entirely, with no visible sign that the two had drifted apart.
   */
  useEffect(() => {
    const saved = localStorage.getItem("cf-ide-folder") || "";
    if (!saved) return;
    let live = true;
    fetch(`/api/fs/list?path=${encodeURIComponent(saved)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j && Array.isArray(j.entries)) {
          setIdeFolder(saved);
          ideFolderRef.current = saved;
        } else {
          localStorage.removeItem("cf-ide-folder");
        }
      })
      .catch(() => {
        if (live) localStorage.removeItem("cf-ide-folder");
      });
    return () => {
      live = false;
    };
  }, []);

  // Discord reminder - show after 5 minutes if not joined
  useEffect(() => {
    if (discordJoined) return;
    const timer = setTimeout(() => setShowDiscordReminder(true), 5 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [discordJoined]);

  // The IDE start screen lists real folders, not app-level "projects".
  useEffect(() => {
    if (view !== "ide") return;
    let live = true;
    fetch("/api/projects")
      .then((r) => r.json())
      .then((j) => {
        if (live && Array.isArray(j?.projects)) {
          setIdeProjects(j.projects.map((p: any) => ({ name: p.name, path: p.path })));
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [view]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const ideFolderRef = useRef<string>("");
  const returnWorkspaceRef = useRef<"ask" | "build">("ask");
  const [menuIndex, setMenuIndex] = useState(0);
  // "system" follows the OS and keeps following it as it changes.
  const [themePref, setThemePref] = useState<"dark" | "light" | "system">(
    () => (localStorage.getItem("cf-theme") as "dark" | "light" | "system") || "system",
  );
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("cf-theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  });
  const [fontScale, setFontScale] = useState<number>(() => {
    const v = Number(localStorage.getItem("cf-font-scale"));
    return Number.isFinite(v) && v >= 85 && v <= 130 ? v : 100;
  });

  useEffect(() => {
    if (themePref !== "system") {
      setTheme(themePref);
      return;
    }
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!mq) return;
    const apply = () => setTheme(mq.matches ? "light" : "dark");
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [themePref]);

  useEffect(() => {
    document.documentElement.style.setProperty("--font-scale", String(fontScale / 100));
  }, [fontScale]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cf-theme", themePref);
  }, [theme]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [agent.items]);

  // Surface failures as an actionable dialog instead of a plain red line.
  const lastErrId = useRef(0);
  useEffect(() => {
    const errs = agent.items.filter((it) => it.kind === "error");
    if (errs.length === lastErrId.current) return;
    lastErrId.current = errs.length;
    const latest = errs[errs.length - 1];
    if (latest && latest.kind === "error") {
      setErrDialog(classifyError(latest.text, agent.model?.provider));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.items]);

  useEffect(() => {
    if (errDialog?.kind !== "busy") return;
    const timer = window.setTimeout(() => {
      setErrDialog((current) => current?.kind === "busy" ? null : current);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [errDialog]);

  // First run: open the quick setup once the server has told us it's needed.
  const dismissed = useRef(false);
  useEffect(() => {
    if (dismissed.current) return;
    if (agent.needsSetup && Object.keys(agent.providers).length > 0) {
      dismissed.current = true;
      setShowOnboarding(true);
    }
  }, [agent.needsSetup, agent.providers]);

  const current = agent.sessions.find((s) => s.id === agent.currentSessionId);
  const title = current?.title || "New session";
  useEffect(() => {
    if (agent.subagent?.id && agent.subagent.id !== agentPhoneDismissedId) setAgentPhoneOpen(true);
  }, [agent.subagent?.id, agentPhoneDismissedId]);

  const allCommands = [
    ...COMMANDS,
    ...agent.agents.map((a) => ({ cmd: `/${a.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`, desc: `Beta agent · ${a.description}` })),
    ...agent.commands.map((c) => ({
      cmd: "/" + c.name,
      desc: c.argumentHint ? `${c.description} <${c.argumentHint}>` : c.description,
    })),
  ];

  const slashQuery =
    input.startsWith("/") && !input.includes(" ") ? input.toLowerCase() : null;
  const matches = slashQuery ? allCommands.filter((c) => c.cmd.startsWith(slashQuery)) : [];
  const menuOpen = slashQuery !== null && matches.length > 0;

  useEffect(() => {
    setMenuIndex(0);
  }, [slashQuery]);

  const runCommand = (raw: string) => {
    const text = raw;
    const [cmd] = raw.slice(1).split(/\s+/);
    switch (cmd) {
      case "preview": {
        const workbook = [...agent.items].reverse().find(
          (item): item is Extract<ChatItem, { kind: "artifact" }> =>
            item.kind === "artifact" && /\.(xlsx|xls|ods|csv|tsv|docx|doc|odt|rtf|pptx|ppt|odp|pdf)$/i.test(item.name),
        );
        if (!workbook) {
          agent.pushSystem("No editable document is available to open in this chat yet. Create an .xlsx, .docx, .pptx, .ods, .odt, .odp, .csv, .rtf, or .pdf file first, then run /preview.");
          break;
        }
        setPreviewUrl(`/office-preview/${workbook.path.split("/").map(encodeURIComponent).join("/")}`);
        setShowPreview(true);
        setBuildPreviewOpen(false);
        setView("chat");
        break;
      }
      case "help":
        agent.pushSystem(HELP);
        break;
      case "clear":
        agent.reset();
        break;
      case "compact":
        agent.forceCompact();
        break;
      case "context":
        agent.getContext();
        break;
      case "cost":
      case "usage": {
        const u = agent.usage;
        const who = agent.model
          ? `${agent.model.provider ? agent.model.provider + " / " : ""}${agent.model.model}`
          : "unknown";
        agent.pushSystem(
          [
            "Session usage",
            `  model: ${who}`,
            `  tokens: ${formatTok(u.totalTokens)} (in ${formatTok(u.promptTokens)} / out ${formatTok(u.completionTokens)})`,
            agent.cost > 0 ? `  cost: $${agent.cost.toFixed(4)}` : "  cost: free / not reported by this provider",
            "",
            "Run /context for context-window usage.",
          ].join("\n"),
        );
        break;
      }
      case "permissions":
        setShowSettings(true);
        agent.pushSystem("Permissions are in Settings → Permissions. You can also edit .claude/settings.json with an allow/deny/ask list.");
        break;
      case "hooks":
        agent.listHooks();
        break;
      case "mcp":
        agent.listMcp();
        break;
      case "memory": {
        const rest = text.slice("/memory".length).trim();
        const [action = "", ...args] = rest.split(/\s+/);
        const value = args.join(" ").trim();
        if (action && !["on", "off", "clear", "search", "show"].includes(action.toLowerCase())) {
          agent.pushSystem("Usage: /memory · /memory search <words> · /memory show <session-id> · /memory on · /memory off · /memory clear");
          break;
        }
        void (async () => {
          try {
            const normalized = action.toLowerCase();
            if ((normalized === "search" || normalized === "show") && !value) {
              agent.pushSystem(normalized === "search" ? "Usage: /memory search <words>" : "Usage: /memory show <session-id>");
              return;
            }
            const response = ["on", "off", "clear"].includes(normalized)
              ? await fetch("/api/memory", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: normalized }) })
              : await fetch(normalized === "search" ? `/api/memory?query=${encodeURIComponent(value)}` : normalized === "show" ? `/api/memory?id=${encodeURIComponent(value)}` : "/api/memory");
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Could not access local memory.");
            if (normalized === "clear") agent.pushSystem("Local project memories cleared.");
            else if (normalized === "on" || normalized === "off") agent.pushSystem(`Local project memory is ${result.enabled ? "on" : "off"}.`);
            else if (normalized === "show") {
              const entry = result.entry;
              agent.pushSystem(`${entry.title}\n${new Date(entry.updatedAt).toLocaleString()} · ${entry.workspace} · session ${entry.sessionId}\n\n${entry.summary}`);
            } else if (normalized === "search") {
              const rows = result.results || [];
              agent.pushSystem(rows.length ? `Local memory matches for “${value}”:\n\n${rows.map((entry: any) => `• ${entry.title} · ${new Date(entry.updatedAt).toLocaleDateString()} · ${entry.workspace}\n  session: ${entry.sessionId}\n  ${entry.summary}`).join("\n\n")}\n\nUse /memory show <session-id> to inspect a note.` : "No matching saved notes for this project. New successful sessions are remembered automatically while memory is on.");
            } else agent.pushSystem(`Local project memory: ${result.enabled ? "on" : "off"}\n${result.entries} saved session notes across ${result.projects} project(s).\nStored on this device. Use /memory search <words> to find a note, /memory show <session-id> to inspect it, /memory off to pause capture, /memory on to resume, or /memory clear to erase saved notes. Wrap sensitive text in <private>…</private> to exclude it from memory.`);
          } catch (error) {
            agent.pushSystem(error instanceof Error ? error.message : "Could not access local memory.");
          }
        })();
        break;
      }
      case "output-style": {
        const arg = text.slice("/output-style".length).trim();
        const names = agent.outputStyles.map((x) => x.name);
        if (!names.length) {
          agent.pushSystem(
            "No output styles found. Add .claude/output-styles/<name>.md to define one.",
          );
          break;
        }
        if (arg) {
          if (names.includes(arg)) {
            agent.setActiveOutputStyle(arg);
            agent.pushSystem(`Output style: ${arg}`);
          } else {
            agent.pushSystem(`Unknown style: ${arg}. Available: ${names.join(", ")}`);
          }
          break;
        }
        const next = agent.outputStyle
          ? names[(names.indexOf(agent.outputStyle) + 1) % names.length]
          : names[0];
        agent.setActiveOutputStyle(next);
        agent.pushSystem(`Output style: ${next}`);
        break;
      }
      case "add-dir":
        setFolderMode("addDir");
        setShowFolder(true);
        break;
      case "init":
        setView("chat");
        const targetWorkspace = agent.workspace === "legacy" ? "ask" : agent.workspace;
        agent.submit(
          "Analyze this project and create (or update) a CLAUDE.md file at the repository root. " +
            "Cover: what the project is, the stack and key directories, how to install/build/test/lint, " +
            "coding conventions, and any gotchas a new contributor must know. Read the actual files " +
            "(package manifests, README, config) before writing. Keep it concise and factual.",
        );
        break;
      case "security-review":
        agent.submit(
          "Perform a security review of the current uncommitted changes in this repository. " +
            "Use git_status and git_diff to gather them. Look specifically for injection, path traversal, " +
            "command execution, unsafe deserialization, secret leakage, missing authz/authn, SSRF, XSS, " +
            "and dependency risks. Report findings by severity with concrete file:line references and a " +
            "suggested fix. Do not make edits unless asked.",
        );
        break;
      case "pr-comments": {
        const arg = text.slice("/pr-comments".length).trim();
        if (!arg) {
          agent.pushSystem("Usage: /pr-comments <PR number or URL>");
          break;
        }
        agent.submit(
          `Fetch the review comments and conversation on GitHub pull request ${arg} using the \`gh\` CLI ` +
            `through the bash tool (for example \`gh pr view ${arg} --comments\` and \`gh api\` for review ` +
            `threads), then summarize each unresolved comment, what the reviewer is asking for, and ` +
            `whether the current code addresses it. Group by file. Do not post replies.`,
        );
        break;
      }
      case "doctor":
        agent.submit(
          "Run the doctor tool to check this machine's development environment, then explain any " +
            "problems it finds and how to fix them.",
        );
        break;
      case "statusline": {
        const arg = text.slice("/statusline".length).trim();
        if (!arg) {
          agent.pushSystem(
            agent.statusLineCommand
              ? [
                  `Status line command: ${agent.statusLineCommand}`,
                  `Current output: ${agent.statusLine || "(empty)"}`,
                  "",
                  "Set with /statusline <command>, disable with /statusline off.",
                  "The command receives JSON on stdin (cwd, model, cost, usage, context) and its first stdout line is shown.",
                ].join("\n")
              : [
                  "No custom status line configured.",
                  "Set one with /statusline <command>; disable with /statusline off.",
                  "The command receives JSON on stdin (cwd, model, cost, usage, context) and its first stdout line is shown.",
                ].join("\n"),
          );
          break;
        }
        if (/^(off|none|clear)$/i.test(arg)) {
          agent.updateStatusLine("");
          agent.pushSystem("Status line disabled.");
        } else {
          agent.updateStatusLine(arg);
          agent.pushSystem(`Status line set to: ${arg}`);
        }
        break;
      }
      case "terminal-setup":
        agent.pushSystem(
          [
            "Terminal setup",
            "  • The agent and the IDE terminal run your normal login shell, so your PATH and rc files already apply.",
            "  • For multi-line prompts, Shift+Enter inserts a newline; Enter sends.",
            "  • Use ! at the start of a message to run a command directly in the terminal.",
            "  • Background commands keep running: read them with bash_output and stop them with kill_shell.",
            "  • On Linux/macOS the bundled git-lfs is used automatically when needed.",
          ].join("\n"),
        );
        break;
      case "bug":
        window.open(`${REPO_URL}/issues/new`, "_blank", "noopener");
        agent.pushSystem(`Opened the issue tracker: ${REPO_URL}/issues`);
        break;
      case "release-notes":
        window.open(`${REPO_URL}/releases`, "_blank", "noopener");
        agent.pushSystem(`Opened the changelog: ${REPO_URL}/releases`);
        break;
      case "model":
        setShowSettings(true);
        break;
      case "auto":
        agent.toggleAutoApprove(!agent.autoApprove);
        break;
      case "plan":
        agent.pushSystem(
          agent.todos.length
            ? agent.todos
                .map(
                  (t) =>
                    `${
                      t.status === "completed" ? "✓" : t.status === "in_progress" ? "▸" : "○"
                    } ${t.content}`,
                )
                .join("\n")
            : "No plan yet. Ask the agent to plan a task.",
        );
        break;
      case "skills":
        agent.pushSystem(
          agent.skills.length
            ? "Skills in this workspace:\n" +
                agent.skills.map((s) => `• ${s.name} — ${s.description}`).join("\n")
            : "No skills found in this workspace.",
        );
        break;
      case "sessions":
        agent.pushSystem("Saved sessions are listed in the left sidebar.");
        break;
      case "new":
        void agent.newSession().catch((error) => agent.pushSystem(error?.message || "Could not start a new session."));
        break;
      case "plugins":
        setShowPlugins(true);
        break;
      case "rewind":
        agent.listCheckpoints();
        setShowCheckpoints(true);
        break;
      case "review": {
        const arg = text.slice("/review".length).trim();
        if (/^#?\d+$/.test(arg) || /github\.com|\/[\w.-]+\/[\w.-]+/.test(arg)) {
          agent.submit(
            `Review the GitHub pull request ${arg}. Use github_pr_view to get the details and ` +
              `github_pr_diff to read the changes, then report concrete, actionable findings grouped by ` +
              `severity (bugs, security, correctness, tests, style), pointing at specific file:line. ` +
              `Do NOT post the review to GitHub unless I explicitly ask you to.`,
          );
          break;
        }
        agent.submit(
          "Review the current uncommitted changes in this repository. Use git_status and git_diff to gather " +
            "them, then report concrete, actionable findings grouped by severity (bugs, security, correctness, " +
            "tests, style). Point at specific file:line. Do not make any edits unless asked.",
        );
        break;
      }
      case "git":
        agent.submit(
          "Show me the git status, the recent commits, and a summary of what has changed. Then explain " +
            "the current state of this repository in a few sentences.",
        );
        break;
      case "agents":
        agent.pushSystem(
          agent.agents.length
            ? "Available beta subagents (may use additional model tokens):\n" +
                agent.agents.map((a) => `• /${a.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")} — ${a.description}`).join("\n")
            : "No subagents found in this workspace.",
        );
        break;
      case "teams": {
        const goal = text.slice("/teams".length).trim();
        if (!goal) {
          agent.pushSystem(
            "Use /teams <goal> to have Spyro split work across parallel agents. Example:\n" +
              "/teams inspect this project for security, performance, and reliability issues\n\n" +
            "The specialists plan independently, discuss approaches, agree on a plan, work in parallel, and Spyro verifies the result. " +
              "For code changes, teammates work on separate areas. Normal permissions and approval prompts still apply.",
          );
          break;
        }
        agent.submit(
          `Use the team tool to work on this goal: ${goal}\n\n` +
            "Choose suitable configured agents from the available agent catalog, using distinct task-specific specialties; the main agent coordinates. " +
            "Have them plan independently, discuss approaches on the shared board, agree on one solution and a non-overlapping work split, then implement in parallel. " +
            "Spyro must verify the integrated result. Show only real streamed messages and tool activity. Preserve all normal permission and approval rules.",
        );
        break;
      }
      case "brag": {
        const arg = text.slice("/brag".length).trim();
        agent.submit(
          (arg ? `Brag request: ${arg}\n\n` : "") +
            "Use the `brag` skill. Inspect this project and create a real launch/demo brag video in chat. " +
            "Use the make_brag_video tool to generate the actual MP4 (and brag-plan.md, composition-brief.md, share-copy.txt) in brag-output/. " +
            "After it is created, include the video preview link/path in your reply so it plays in chat. Keep it specific to this project.",
        );
        break;
      }
      default:
        agent.pushSystem(`Unknown command: /${cmd}. Type /help for a list.`);
    }
  };

  const onPickImages = (files: FileList | null) => {
    if (files?.length) acceptFiles(files);
  };

  const toggleDictation = async () => {
    // Browser dictation (Web Speech API). OpenWhispr can be connected as an MCP in Connectors (not built in).
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      window.alert("Browser dictation isn't supported here.\n\nYou can use any dictation tool, or connect OpenWhispr as an MCP in Connectors.");
      return;
    }
    if (dictating) { try { recognitionRef.current?.stop?.(); } catch {} setDictating(false); return; }
    const rec = new SR();
    recognitionRef.current = rec;
    rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || "en-US";
    rec.onresult = (event: any) => {
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0]?.transcript || "";
      }
      const chunk = finalText.trim();
      if (chunk) setInput((prev) => (prev.trim() ? prev.trimEnd() + " " + chunk : chunk));
    };
    rec.onerror = () => { setDictating(false); };
    rec.onend = () => { setDictating(false); };
    setDictating(true);
    try { rec.start(); } catch { setDictating(false); }
  };

  const expandPrompt = async () => {
    const text = input.trim();
    if (!text || expanding) return;
    setExpanding(true);
    try {
      const res = await fetch("/api/expand-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, mode: agent.workspace === "build" ? "build" : "assistant" }),
      });
      const data = await res.json();
      if (data?.expanded) setInput(data.expanded);
    } catch {
      /* keep original */
    } finally {
      setExpanding(false);
    }
  };

  const send = () => {
    const text = input.trim();
    if ((!text && !images.length && !documents.length) || agent.running || uploadsPending) return;
    if (editingId && (images.length || documents.length)) {
      agent.pushSystem("Remove attachments before editing a previous message.");
      return;
    }
    const targetWorkspace = agent.workspace === "legacy" ? "ask" : agent.workspace;
    const isBuildQuestion = /^\s*(?:what|how|why|when|where|who|explain|tell me about|can you explain|should i|is it|are there)\b/i.test(text) && !/\b(?:build me|make me|create me|for me)\b/i.test(text);
    const isBuildIntent = !isBuildQuestion && (
      /\b(?:build|create|make|develop|code|implement|program|generate|scaffold|write|design|fix|add|setup|set up|deploy|launch|ship|integrate|install|refactor|clone|convert)\b.{0,120}\b(?:app(?:lication)?|website|web\s+app|site|page|game|program|software|tool|platform|dashboard|bot|script|project|feature|mechanic|level|component|api|landing|ui|frontend|backend)\b/i.test(text)
      || /\b(?:i want|i need|help me|can you|could you|please|let'?s)\b.{0,60}\b(?:build|create|make|develop|code|implement|program|generate|scaffold|design|fix|add)\b/i.test(text)
      || /\b(game studio|build me|make me|create me)\b/i.test(text)
      || /\b(?:landing page|website|web\s*app|web\s*site|dashboard|portfolio|mobile app|chrome extension|saas|e-?commerce|online store|blog|crm|admin panel)\b/i.test(text)
    );
    if (!editingId && targetWorkspace !== "build" && isBuildIntent) {
      setInput("");
      setEditingId(null);
      const sentImages = images;
      const sentDocuments = documents;
      setImages([]);
      setDocuments([]);
      void (async () => {
        try {
          await agent.swapSurface("build");
          if (agent.permissionMode === "default") agent.setPermissionMode("acceptEdits");
          setConversationMode("build");
          agent.pushSystem("Build mode enabled for this request.");
          agent.submit(text, sentImages, "build", sentDocuments, "build");
        } catch (error) {
          agent.pushSystem(error instanceof Error ? `Could not enable build mode: ${error.message}. Sending in chat.` : "Could not enable build mode. Sending in chat.");
          agent.submit(text, sentImages, "assistant", sentDocuments, "ask", true);
        }
      })();
      return;
    }
    if (!editingId && targetWorkspace !== "build" && !images.length && !documents.length && looksLikeWorkflowRequest(text)) {
      setWorkflowStarterIdea(text);
      setInput("");
      setView("chat");
      return;
    }
    setInput("");
    setEditingId(null);
    if (text.startsWith("/")) {
      setImages([]);
      setDocuments([]);
      const [nameRaw, ...rest] = text.slice(1).split(/\s+/);
      if (nameRaw.toLowerCase() === "guide") {
        setShowGuide(true);
        setInput("");
        return;
      }
      if (BUILTIN_NAMES.has(nameRaw.toLowerCase())) {
        runCommand(text);
        return;
      }
      const custom = agent.commands.find((c) => c.name === nameRaw);
      if (custom) {
        agent.runCommand(custom.name, rest.join(" "));
        return;
      }
      const requestedAgent = agent.agents.find((a) => a.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") === nameRaw.toLowerCase());
      if (requestedAgent) {
        const task = rest.join(" ").trim();
        if (!task) {
          agent.pushSystem(`Usage: /${nameRaw} <task> · Beta agent; may use additional model tokens.`);
          return;
        }
        agent.submit(
          `Use the task tool with subagent_type "${requestedAgent.name}" for this isolated task: ${task}\n\n` +
          `The user explicitly selected this beta agent. Keep its work in the isolated subagent context, use the configured tool permissions, and summarize the result in the main chat.`,
          [], conversationMode, [], targetWorkspace,
        );
        return;
      }
      agent.pushSystem(`Unknown command: /${nameRaw}. Type /help for a list.`);
      return;
    }
    const sent = images;
    const sentDocuments = documents;
    setImages([]);
    setDocuments([]);
    if (editingId) {
      agent.editMessage(editingId, text);
      setEditingId(null);
      return;
    }
    const isBuildRequest = isBuildIntent;
    if (targetWorkspace === "ask" && conversationMode !== "build" && isBuildRequest) {
      const carriedContext = agent.items
        .flatMap((item) => {
          if ((item.kind !== "user" && item.kind !== "assistant") || !item.text.trim()) return [];
          return [`${item.kind === "user" ? "User" : "Spyro"}: ${item.text.slice(0, 1800)}`];
        })
        .slice(-8)
        .join("\n\n");
      const buildPrompt = `${carriedContext ? `## Recent context from Ask Spyro\nUse this conversation as background for the requested build; the original Ask conversation remains saved separately.\n\n${carriedContext}\n\n---\n\n` : ""}## Build request\n${text}`;
      if (text.trim()) setHistory((history) => [text, ...history].slice(0, 100));
      setHistoryIndex(-1);
      void (async () => {
        try {
          await agent.swapSurface("build");
          setConversationMode("build");
          setView("chat");
          setBuildPreviewOpen(true);
          setShowPreview(true);
          agent.pushSystem("This is a project-building request, so I’m taking you to the Build environment. Your Ask chat is saved, and its recent context is carried into this build.");
          agent.submit(buildPrompt, sent, "build", sentDocuments, "build");
        } catch (error) {
          agent.pushSystem(error instanceof Error ? `Could not switch to Build: ${error.message}. Your request is still in this Ask chat.` : "Could not switch to Build. Your request is still in this Ask chat.");
          agent.submit(text, sent, "assistant", sentDocuments, targetWorkspace);
        }
      })();
      return;
    }
    // Already in the IDE? Keep the editor on screen — the docked chat is the
    // same conversation, so switching views would throw away the workbench.
    if (view !== "ide") setView("chat");
    if (text.trim()) setHistory((h) => [text, ...h].slice(0, 100));
    setHistoryIndex(-1);
    agent.submit(text, sent, conversationMode, sentDocuments, targetWorkspace);
  };

  /**
   * Send whatever was typed on the home screen.
   * Build mode requests an end-to-end project build. Ask mode uses the general
   * assistant behavior and only touches the workspace when asked.
   */
  const startIdea = (idea: string, mode: "idea" | "chat" = "idea", template?: HomeTemplate, referenceUrl?: string) => {
    const isBuildIntent = /\b(?:build|create|make|develop|code|implement|program|generate|scaffold|write|design|fix|add|setup|set up|deploy|launch|ship|integrate|install|refactor|clone|convert)\b.{0,120}\b(?:app(?:lication)?|website|web\s+app|site|page|game|program|software|tool|platform|dashboard|bot|script|project|feature|mechanic|level|component|api|landing|ui|frontend|backend)\b/i.test(idea)
      || /\b(?:i want|i need|help me|can you|could you|please|let'?s)\b.{0,60}\b(?:build|create|make|develop|code|implement|program|generate|scaffold|design|fix|add)\b/i.test(idea)
      || /\b(game studio|build me|make me|create me)\b/i.test(idea);
    if (mode === "chat" && looksLikeWorkflowRequest(idea) && !images.length && !documents.length) {
      setWorkflowStarterIdea(idea);
      setView("chat");
      return;
    }
    setView("chat");
    const sentImages = images;
    const sentDocuments = documents;
    setImages([]);
    setDocuments([]);

    // Home is conversation-first. If it's a build request, tell the user and switch to Spyro Build.
    if (isBuildIntent) {
      setActiveTemplate(template || null);
      const referenceBrief = referenceUrl?.trim()
        ? `\n\nDesign reference URL: ${referenceUrl.trim()}. Inspect this page before coding. Use its layout, visual hierarchy, color palette, typography, spacing, and interaction patterns as inspiration, then create an original implementation. Do not copy its branding or protected assets.`
        : "";
      const gameStudioBrief = /\b(game|gameplay|godot|unity|unreal|phaser|platformer|roguelike)\b/i.test(idea)
        ? "\n\nUse Spyro's built-in game-studio skill. Inspect this project first and keep the work in its existing engine and folder; implement the requested playable game or feature incrementally, then run and inspect the actual game."
        : "";
      const buildPrompt = `${idea.trim() || "Use the attached files as the requirements and source material for this project."}${referenceBrief}${gameStudioBrief}\n\nBuild this end to end: plan it first, then create every file, then start it in the background and tell me the URL to open. Show the preview when it is up. First inspect the selected workspace and any existing project files. Preserve working code and user data; make focused edits or add the needed files instead of replacing the project wholesale. Build the requested features, run the app, open the actual running URL in the preview, and verify the main user flow there. Fix errors you find before reporting completion. If an essential requirement is unclear, ask one concise question; otherwise make sensible choices and state them briefly.`;
      void (async () => {
        try {
          await agent.newSession("build", true);
          if (agent.permissionMode === "default") agent.setPermissionMode("acceptEdits");
          setConversationMode("build");
          setPreviewUrl(null);
          setBuildPreviewOpen(true);
          setShowPreview(true);
          agent.pushSystem("Build mode enabled — I’ll keep going from your message here.");
          agent.submit(buildPrompt, sentImages, "build", sentDocuments, "build");
        } catch (error) {
          agent.pushSystem(error instanceof Error ? `Could not switch to Spyro Build: ${error.message}. Staying in this chat.` : "Could not switch to Spyro Build. Staying in this chat.");
          agent.submit(idea, sentImages, "assistant", sentDocuments, "ask", true);
        }
      })();
      return;
    }

    // Normal conversation.
    setConversationMode("assistant");
    setActiveTemplate(null);
    agent.submit(idea, sentImages, "assistant", sentDocuments, "ask", true);
  };

  const useTemplate = async (template: HomeTemplate) => {
    if (agent.running || agent.sessionLoading) return;
    try {
      const response = await fetch("/api/templates/use", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: template.slug }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start this template.");
      await agent.newSession("build", true);
      setActiveTemplate(template);
      setConversationMode("build");
      setPreviewUrl(result.previewUrl);
      setShowPreview(true);
      setBuildPreviewOpen(false);
      setView("chat");
      agent.submit(
        `I started a new project from the “${template.name}” template. The template files are already in this project and its live preview is open. Read the existing files before making changes. Preserve the current design and working features; only edit or add files when I ask. Tell me briefly that the project is ready and give me a few useful ways I could customize or extend it. Template description: ${template.description}`,
        [], "build", [], "build", true,
      );
    } catch (error: any) {
      agent.pushSystem(error?.message || "Could not start this template.");
    }
  };

  const launchBetaAgent = (profile: AgentProfile, kind: RunKind, request: string) => {
    if (agent.running || !request.trim()) return;
    setActiveBetaAgentName(profile.name);
    const actionPrompts: Record<RunKind, string> = {
      build: "Implement the requested change. Inspect existing patterns first, edit files in the isolated project copy, and verify the result with relevant real checks.",
      debug: "Diagnose the reported problem from the actual project files and error details. Identify the root cause, fix it in the isolated copy, and run a relevant check to verify the repair.",
      review: "Perform a read-only review. Do not modify files. Inspect the relevant code and return actionable findings ordered by severity, with file and line references. If there are no findings, report what you reviewed and any limits.",
      test: "Inspect the actual project scripts and test setup. Run relevant existing checks; do not invent tests or change files. Report exact commands and results, including failures.",
      research: "Investigate this question using the project context and available research tools. For current external facts, browse primary sources and provide links. Separate verified facts from recommendations.",
      ideas: "Explore this direction in the context of the actual project. Give a few concrete, feasible options with trade-offs, then recommend one. Do not modify files yet; ask which direction the user wants implemented.",
    };
    const prompt =
      `The user selected beta agent ${JSON.stringify(profile.name)} for ${kind} in Agent Studio. ` +
      `Use the task tool with subagent_type ${JSON.stringify(profile.name)}. The complete user request is: ${request.trim()}\n\n` +
      `${actionPrompts[kind]}\n\n` +
      `The agent should ask the user when a decision blocks safe progress, provide concise progress updates, and finish with concrete outcomes. For any changed files, summarize the isolated workspace and checks. Never claim actions or results that did not happen.`;
    setConversationMode("build");
    clearRunState();
    setView("chat");
    agent.submit(prompt, [], "build", [], "build", true);
  };

  const foundUrls = useFoundUrls(agent.items);
  useEffect(() => {
    const workbooks = agent.items.filter((item): item is Extract<ChatItem, { kind: "artifact" }> => item.kind === "artifact" && /\.(xlsx|xls|ods|csv|tsv|docx|doc|odt|rtf|pptx|ppt|odp|pdf)$/i.test(item.name));
    if (agent.running && !workbookPreviewRunActive.current) previewedWorkbookPaths.current.clear();
    workbookPreviewRunActive.current = agent.running;
    const newArtifacts = workbooks.filter((item) => {
      const previous = observedWorkbookArtifacts.current.get(item.path);
      observedWorkbookArtifacts.current.set(item.path, item);
      return previous !== item && !previewedWorkbookPaths.current.has(item.path);
    });
    const latest = newArtifacts.at(-1);
    if (!latest) return;
    newArtifacts.forEach((item) => previewedWorkbookPaths.current.add(item.path));
    const url = `/office-preview/${latest.path.split("/").map(encodeURIComponent).join("/")}`;
    setPreviewUrl(url);
    setShowPreview(true);
    setBuildPreviewOpen(false);
  }, [agent.items, agent.running]);
  const activeBetaProfile = activeBetaAgentName
    ? agent.agents.find((profile) => profile.name === activeBetaAgentName)
    : undefined;

  // Workspace file list, used by @-mentions.
  const [allFiles, setAllFiles] = useState<FileHit[]>([]);
  useEffect(() => {
    if (!agent.cwd) return;
    let dead = false;
    fetch(`/api/fs/tree?path=${encodeURIComponent(agent.cwd)}`)
      .then((r) => r.json())
      .then((j) => {
        if (dead) return;
        const out: FileHit[] = [];
        const walk = (n: any) => {
          if (!n) return;
          if (n.name) out.push({ path: n.path || n.name, name: n.name, isDir: !!n.isDir });
          for (const c of n.children || []) walk(c);
        };
        walk(j.tree || j);
        setAllFiles(out.slice(0, 4000));
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [agent.cwd]);

  const mentionFiles = useMemo(
    () => (mentionQuery === null ? [] : filterFiles(allFiles, mentionQuery)),
    [mentionQuery, allFiles],
  );

  // Track an in-progress @mention as the caret moves.
  const refreshMention = (val: string, caret: number) => {
    const m = detectMention(val, caret);
    if (!m) {
      setMentionQuery(null);
      return;
    }
    setMentionQuery(m.query);
    setMentionIndex(0);
  };

  const acceptMention = (f: FileHit) => {
    const el = textareaRef.current;
    const caret = el ? el.selectionStart : input.length;
    const m = detectMention(input, caret);
    if (!m) return;
    const next = `${input.slice(0, m.start)}@${f.path} ${input.slice(caret)}`;
    setInput(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const e = textareaRef.current;
      if (!e) return;
      const pos = m.start + f.path.length + 2;
      e.focus();
      e.setSelectionRange(pos, pos);
    });
  };
  // When the agent surfaces a new local server, surface it in the preview.
  foundUrlsRef.current = foundUrls;
  useEffect(() => {
    let cancelled = false;
    const candidates = [...foundUrls].reverse();
    void (async () => {
      for (const item of candidates) {
        if (item.url === lastSeenUrl.current) return;
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            const response = await fetch(`/api/probe?url=${encodeURIComponent(item.url)}`, { cache: "no-store" });
            const result = await response.json();
            if (result.up) {
              if (cancelled) return;
              lastSeenUrl.current = item.url;
              setPreviewUrl(item.url);
              setShowPreview(true);
              setBuildPreviewOpen(true);
              return;
            }
          } catch { /* the app may still be starting */ }
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500));
          if (cancelled) return;
        }
      }
    })();
    return () => { cancelled = true; };
  }, [foundUrls]);

  const completeCommand = (cmd: string) => setInput(cmd + " ");

  // Accept supported images, readable documents, and small source videos from the picker or drop target.
  const acceptFiles = (files: FileList | File[]) => {
    const maxUploadBytes = 25 * 1024 * 1024;
    let attachedBytes = images.reduce((sum, image) => sum + (image.size || 0), 0) +
      documents.reduce((sum, file) => sum + file.size, 0);
    let attachedPdfCount = documents.filter((file) => file.kind === "pdf").length;
    for (const f of Array.from(files)) {
      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      const isDocx = /\.docx$/i.test(f.name);
      const isText = f.type === "text/plain" || /\.(txt|md|csv|json)$/i.test(f.name);
      const isImage = f.type.startsWith("image/");
      const isVideo = f.type === "video/mp4" || f.type === "video/webm" || /\.(mp4|webm)$/i.test(f.name);
      if (!isPdf && !isDocx && !isText && !isImage && !isVideo) continue;
      if (attachedBytes + f.size > maxUploadBytes) {
        agent.pushSystem(`${f.name} exceeds the 25 MB total attachment limit.`);
        continue;
      }
      if (isPdf && attachedPdfCount >= 4) {
        agent.pushSystem("You can attach up to 4 PDFs in one message.");
        continue;
      }
      attachedBytes += f.size;
      if (isPdf) attachedPdfCount++;
      uploadReaders.current++;
      setUploadsPending(true);
      const finishRead = () => {
        uploadReaders.current = Math.max(0, uploadReaders.current - 1);
        setUploadsPending(uploadReaders.current > 0);
      };
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        const data = dataUrl.split(",")[1] || "";
        if (isImage) {
          setImages((prev) => [...prev, { media_type: f.type, data, name: f.name, size: f.size }]);
        } else {
          setDocuments((prev) => [...prev, { name: f.name, data, size: f.size, kind: isVideo ? "video" : isPdf ? "pdf" : isDocx ? "docx" : "text" }]);
        }
        finishRead();
      };
      reader.onerror = () => {
        agent.pushSystem(`Could not read ${f.name}. Try attaching it again.`);
        finishRead();
      };
      reader.readAsDataURL(f);
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files || []);
    if (files.some((f) => f.type.startsWith("image/") || /\.(pdf|docx|txt|md|csv|json|mp4|webm)$/i.test(f.name))) {
      e.preventDefault();
      acceptFiles(files);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) acceptFiles(e.dataTransfer.files);
  };

  const recallHistory = (dir: -1 | 1) => {
    if (history.length === 0) return;
    const next = historyIndex + (dir === -1 ? 1 : -1);
    if (next < 0) {
      setHistoryIndex(-1);
      setInput("");
      return;
    }
    if (next >= history.length) return;
    setHistoryIndex(next);
    setInput(history[next]);
  };

  const paletteActions: PaletteAction[] = useMemo(() => {
    const acts: PaletteAction[] = [
      { id: "newchat", label: "New chat", hint: "start a conversation", run: () => { clearRunState(); agent.reset(); setConversationMode("assistant"); setView("chat"); } },
      { id: "settings", label: "Open settings", run: () => setShowSettings(true) },
      { id: "guide", label: "Open the guide", run: () => setShowGuide(true) },
      { id: "plugins", label: "Manage plugins", run: () => setShowPlugins(true) },
      { id: "files", label: "Browse files", run: () => setShowFiles(true) },
      { id: "folder", label: "Change workspace folder", run: () => { setFolderMode("workspace"); setShowFolder(true); } },
      { id: "adddir", label: "Add another folder to this session", run: () => { setFolderMode("addDir"); setShowFolder(true); } },
      { id: "theme", label: "Toggle light / dark", run: () => setTheme((t) => (t === "dark" ? "light" : "dark")) },
      { id: "checkpoints", label: "Open checkpoints", run: () => setShowCheckpoints(true) },
      { id: "review", label: "Review current diff", run: () => runCommand("/review") },
      { id: "git", label: "Git status and log", run: () => runCommand("/git") },
      { id: "rewind", label: "Rewind to a checkpoint", run: () => runCommand("/rewind") },
      { id: "plan", label: "Plan mode on", run: () => agent.togglePlanMode(true) },
      { id: "compact", label: "Compact the conversation", run: () => runCommand("/compact") },
      { id: "clear", label: "Clear the conversation", run: () => runCommand("/clear") },
      ...(["auto", "low", "medium", "high"] as const)
        .filter((n) => n !== agent.reasoningEffort)
        .map((n) => ({
          id: `effort-${n}`,
          label: `Reasoning effort: ${{ auto: "Automatic", low: "Quick", medium: "Balanced", high: "Thorough" }[n]}`,
          group: "display",
          run: () => agent.setReasoningEffort(n),
        })),
      ...([90, 100, 115, 130] as const)
        .filter((n) => n !== fontScale)
        .map((n) => ({
          id: `font-${n}`,
          label: `Text size: ${n}%`,
          group: "display",
          run: () => {
            setFontScale(n);
            localStorage.setItem("cf-font-scale", String(n));
          },
        })),
    ];
    for (const m of ["default", "acceptEdits", "plan", "bypass"] as const) {
      acts.push({
        id: `mode-${m}`,
        label: `Permission: ${m === "default" ? "ask before changes" : m}`,
        group: "permissions",
        run: () => agent.setPermissionMode(m),
      });
    }
    for (const f of allFiles.filter((x) => !x.isDir).slice(0, 250)) {
      acts.push({
        id: `file:${f.path}`,
        label: f.path,
        hint: "file",
        run: () => {
          if (view !== "ide") setView("chat");
          setInput((prev) => (prev ? `${prev} @${f.path}` : `@${f.path}`));
          requestAnimationFrame(() => textareaRef.current?.focus());
        },
      });
    }
    return acts;
  }, [allFiles, agent, setTheme]);

  // Ctrl/Cmd+K from anywhere in the app.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Command palette (global-ish, works from anywhere in the composer).
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setPaletteOpen(true);
      return;
    }
    // @-mention navigation takes priority over history.
    if (mentionQuery !== null && mentionFiles.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((i) => Math.min(i + 1, mentionFiles.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        acceptMention(mentionFiles[mentionIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    // Prompt history, only when not on the first line of a multi-line draft.
    if (e.key === "ArrowUp" && historyIndex >= 0) {
      e.preventDefault();
      recallHistory(-1);
      return;
    }
    if (e.key === "ArrowDown" && historyIndex >= 0) {
      e.preventDefault();
      recallHistory(1);
      return;
    }
    if (menuOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenuIndex((i) => Math.min(i + 1, matches.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMenuIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        completeCommand(matches[menuIndex].cmd);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setInput("");
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  /** Transcript + composer. Shared by the chat view and the IDE's docked panel. */
  const chatPanel = (
    <>
      <div className="transcript" ref={scrollRef}>
        <div className="transcript-inner">
          {view === "chat" && agent.workspace === "build" && activeTemplate && (
            <div className="build-template-origin">
              <span>Started from the <strong>{activeTemplate.name}</strong> template.</span>
              <small>It is your project now. Describe what you would like to change, or pick an idea below.</small>
            </div>
          )}
          {agent.planMode && (
            <div className="turn turn-planmode">
              <div className="planmode-bubble">
                Plan mode is on — read-only tools only. The agent will present a plan for approval.
              </div>
            </div>
          )}
          {agent.items.length === 0 && view === "chat" && (
            <div className="chat-welcome chat-welcome-unified">
              <div className="chat-welcome-mark">
                <DragonMark size={72} animated />
              </div>
              <h1>What can I help you build or figure out?</h1>
              <p className="empty-hint">
                Ask a question, explore an idea, or describe what you want to build. Spyro handles it in the same chat.
              </p>
              <div className="chat-welcome-meta">
                <span><Icon name="folder" size={14} /> {agent.cwd ? basename(agent.cwd) || agent.cwd : "No folder selected"}</span>
                <span><Icon name="model" size={14} /> {agent.model?.model || "Select model"}</span>
                <button type="button" className="chat-welcome-meta-link" onClick={() => setShowSettings(true)}><Icon name="settings" size={14} /> Settings</button>
              </div>
              <div className="hints">
                {[
                  ...HINTS.slice(0, 2),
                  "Explain a tricky idea in simple terms.",
                  "Help me debug this code.",
                ].map((h) => (
                  <button key={h} onClick={() => startIdea(h, "idea")}>{h}</button>
                ))}
              </div>

            </div>
          )}

          {agent.running && (
            <div className="turn turn-assistant">
              <ThinkingBlock text={agent.reasoning || ""} live agent={activeBetaAgentName ? { name: activeBetaAgentName, avatar: activeBetaProfile?.avatar } : undefined} />
            </div>
          )}

          {agent.items.map((it, i) => {
            switch (it.kind) {
              case "user":
                return (
                  <div key={i} className="turn turn-user">
                    <div className="bubble">{it.text}</div>
                    {!!it.attachments?.length && (
                      <div className="message-attachments" aria-label="Attached files">
                        {it.attachments.map((att, index) => {
                          const a: any = att;
                          const name = typeof a === "string" ? a : a.name;
                          const kind = typeof a === "string" ? "file" : a.kind;
                          const dataUrl = typeof a === "string" ? undefined : a.dataUrl;
                          if (kind === "image" && dataUrl) {
                            return (
                              <a key={`${name}-${index}`} className="msg-attach msg-attach-image" href={dataUrl} target="_blank" rel="noreferrer" title={name}>
                                <img src={dataUrl} alt={name} />
                                <span>{name}</span>
                              </a>
                            );
                          }
                          if (kind === "video" && dataUrl) {
                            return (
                              <div key={`${name}-${index}`} className="msg-attach msg-attach-video" title={name}>
                                <video src={dataUrl} controls preload="metadata" />
                                <span>{name}</span>
                              </div>
                            );
                          }
                          return (
                            <div key={`${name}-${index}`} className={`msg-attach msg-attach-file msg-attach-${kind}`}>
                              <span className="msg-attach-file-icon"><Icon name={kind === "pdf" ? "document" : "file"} size={16} /></span>
                              <span className="msg-attach-file-meta">
                                <span className="msg-attach-file-name">{name}</span>
                                <span className="msg-attach-file-kind">{kind.toUpperCase()}</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {!agent.running && it.id && (
                      <div className="user-actions">
                        <button
                          className="user-act"
                          title="Edit this message and re-run from here"
                          onClick={() => {
                            setInput(it.text);
                            setEditingId(it.id!);
                            textareaRef.current?.focus();
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="user-act"
                          title="Re-run this message"
                          onClick={() => agent.editMessage(it.id!, it.text)}
                        >
                          Retry
                        </button>
                      </div>
                    )}
                    {it.edited && <span className="edited-tag">edited</span>}
                  </div>
                );
              case "assistant":
                return (
                  <div key={i} className="turn turn-assistant">
                    {it.reasoning && <ThinkingBlock text={it.reasoning} ms={it.reasoningMs} />}
                    <Markdown text={it.text} cwd={agent.cwd} font={replyFont} />
                    {it.usage && (
                      <div className="msg-usage" title="Tokens used for this reply">
                        <span>{it.usage.totalTokens.toLocaleString()} tok</span>
                        <span className="msg-usage-sep">·</span>
                        <span title="prompt + completion">
                          {it.usage.promptTokens.toLocaleString()}↑{" "}
                          {it.usage.completionTokens.toLocaleString()}↓
                        </span>
                        {it.cost ? (
                          <>
                            <span className="msg-usage-sep">·</span>
                            <span>${it.cost.toFixed(4)}</span>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              case "system":
                return (
                  <div key={i} className="turn turn-system">
                    <div className="system-bubble">{it.text}</div>
                  </div>
                );
              case "artifact":
                return <div key={i} className="turn turn-assistant"><ArtifactCard artifact={it} onPreview={(url) => { setPreviewUrl(url); setShowPreview(true); setBuildPreviewOpen(false); }} /></div>;
              case "error":
                return (
                  <div key={i} className="turn">
                    <div className="error-bubble">{it.text}</div>
                  </div>
                );
              case "notification":
                return (
                  <div key={i} className={`turn turn-notification ${it.level}`}>
                    <div className="notification-bubble">
                      <strong>{it.title}</strong>
                      {it.body ? <div className="notification-body">{it.body}</div> : null}
                    </div>
                  </div>
                );
              case "plan":
                return (
                  <div key={i} className="turn turn-plan">
                    <div className="plan-bubble">
                      <div className="plan-title">Plan</div>
                      <Markdown text={it.plan} font={replyFont} />
                    </div>
                  </div>
                );
              case "images":
                if (it.kind !== "images") return null;
                return (
                  <div key={i} className="turn">
                    <WebImageGallery images={it.images} label={`Reference images · ${it.query}`} compact />
                  </div>
                );
              case "videos":
                if (it.kind !== "videos") return null;
                return (
                  <div key={i} className="turn">
                    <WebVideoGallery videos={it.videos} label={`Videos · ${it.query}`} />
                  </div>
                );
              case "suggestions":
                if (it.kind !== "suggestions") return null;
                return (
                  <div key={i} className="turn">
                    <div className="followup-card">
                      <div className="followup-heading">
                        <Icon name="sparkles" size={14} />
                        <span>{/next steps|brag video/i.test(it.query) ? "Next steps" : "Suggested follow-ups"}</span>
                      </div>
                      <div className="followup-chips">
                        {it.suggestions.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            className="followup-chip"
                            onClick={() => {
                              const target = agent.workspace === "legacy" ? "ask" : agent.workspace;
                              agent.submit(suggestion, [], conversationMode, [], target);
                            }}
                          >
                            <span className="followup-chip-arrow">↳</span>
                            <span>{suggestion}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              case "tool":
                if (it.name === "team") return null;
                return (
                  <div key={i} className="turn">
                    <ToolCard
                      name={it.name}
                      args={it.args}
                      result={it.result}
                      status={it.status}
                      progress={it.progress}
                      diff={it.diff}
                      images={it.images}
                      videos={it.videos}
                    />
                  </div>
                );
              case "approval":
                return (
                  <div key={i} className="turn">
                    <ApprovalDialog
                      name={it.name}
                      args={it.args}
                      preview={it.preview}
                      requiresPassword={it.requiresPassword}
                      onDecision={(ok, password) => agent.approve(it.id, ok, password)}
                    />
                  </div>
                );
              case "team":
                return (
                  <div key={i} className="turn">
                    <div className="team-panel">
                      <div className="team-heading">
                        <div>
                          <div className="team-kicker">BETA · SPYRO TEAM SESSION</div>
                          <div className="team-title">{{
                            planning: "Comparing independent plans",
                            discussion: "Discussing approaches",
                            building: "Working on the agreed solution",
                            verifying: "Running final checks",
                            complete: "Team session complete",
                            error: "Team paused",
                            cancelled: "Team session cancelled",
                          }[it.stage]}</div>
                        </div>
                        <span className={`team-phase ${it.stage}`}>
                          {it.stage === "error" ? "Provider limit reached" : it.stage === "cancelled" ? "Stopped" : `${it.members.filter((m) => m.status === "done").length}/${it.members.length} finished`}
                        </span>
                      </div>
                      <div className="team-members">
                        {it.members.map((m) => {
                          const persona = agent.agents.find((a) => a.name.toLowerCase() === m.name.toLowerCase());
                          return (
                          <section key={m.name} className={`team-member ${m.status}`}>
                            <div className="team-member-heading">
                              {persona?.avatar && (
                                <img className="team-portrait" src={persona.avatar} alt={`${m.name} portrait`} />
                              )}
                              <div className="team-member-identity">
                                <div className="team-member-label">
                                  <strong className="team-name">{m.name}</strong>
                                  {persona?.title && <span className="team-persona-title">{persona.title}</span>}
                                </div>
                                {persona?.traits?.length ? <span className="team-persona-traits">{persona.traits.join(" · ")}</span> : null}
                                {m.focus && <span className="team-focus">{m.focus}</span>}
                              </div>
                              <span className={`team-status ${m.status}`}>
                                {m.status === "done" ? "Finished" : m.status === "error" ? "Paused" : m.status === "cancelled" ? "Stopped" : m.status === "queued" ? "Queued" : m.activity?.status === "running" ? "Using a tool" : "Thinking"}
                              </span>
                            </div>
                            {m.round && <div className="team-round">{m.round}</div>}
                            {m.activity && (
                              <div className={`team-activity ${m.activity.status}`}>
                                <span>{m.activity.status === "running" ? "Running" : "Finished"} {m.activity.tool}</span>
                                {m.activity.detail && <code>{m.activity.detail}</code>}
                              </div>
                            )}
                            {m.output && <TeamLiveChat name={m.name} text={m.output} />}
                          </section>
                          );
                        })}
                      </div>
                      {it.discussion.length > 0 && (
                        <div className="team-discussion">
                          <div className="team-discussion-title">Shared discussion</div>
                          {it.discussion.map((entry) => (
                            <article key={entry.id} className="team-post">
                              <div className="team-post-meta"><strong>{entry.author}</strong><span>{entry.topic}</span></div>
                              <div className="team-post-body">{entry.body}</div>
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              case "ask":
                return (
                  <div key={i} className="turn">
                    <AskDialog
                      id={it.id}
                      questions={it.questions}
                      onAnswer={(id, answers) => agent.answer(id, answers)}
                    />
                  </div>
                );
            }
          })}
        </div>
      </div>

      {view === "chat" && (
        <UrlCards
          urls={foundUrls}
          onPreview={(u) => {
            setPreviewUrl(u);
            setShowPreview(true);
          }}
        />
      )}

      {mentionQuery !== null && mentionFiles.length > 0 && (
        <MentionMenu
          query={mentionQuery}
          files={mentionFiles}
          active={mentionIndex}
          position={{ top: -8, left: 16 }}
          onPick={acceptMention}
        />
      )}

      {view === "chat" && agent.workspace === "build" && activeTemplate?.suggestions.length ? (
        <div className="build-template-suggestions" aria-label="Template suggestions">
          {activeTemplate.suggestions.map((suggestion) => (
            <button key={suggestion.label} type="button" disabled={agent.running} onClick={() => { setInput(suggestion.prompt); textareaRef.current?.focus(); }}>
              {suggestion.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className={`composer-wrap${dragOver ? " drag-over" : ""}`}>
        {dragOver && <div className="drop-hint">Drop photos or supported documents to attach</div>}
        <div className="composer-inner">
          {menuOpen && (
            <div className="slash-menu">
              {matches.map((c, i) => (
                <button
                  key={c.cmd}
                  className={`slash-item${i === menuIndex ? " active" : ""}`}
                  onMouseEnter={() => setMenuIndex(i)}
                  onClick={() => completeCommand(c.cmd)}
                >
                  <span className="slash-cmd">{c.cmd}</span>
                  <span className="slash-desc">{c.desc}</span>
                </button>
              ))}
            </div>
          )}

          {agent.shells.length > 0 && (
            <div className="todo-wrap">
              <ShellPanel
                shells={agent.shells}
                onKill={agent.killShell}
                onStart={agent.shellStart}
                onInput={agent.shellInput}
                cwd={agent.cwd}
                compact={agent.workspace === "build"}
                pty={{
                  id: "pty-main",
                  onStart: agent.ptyStart,
                  onInput: agent.ptyInput,
                  onResize: agent.ptyResize,
                  onKill: agent.ptyKill,
                  onList: agent.ptyList,
                  register: agent.registerPty,
                  exitCode: agent.ptyExits["pty-main"],
                  sessions: agent.ptySessions,
                }}
              />
            </div>
          )}
          {agent.todos.length > 0 && (
            <div className="todo-wrap">
              <TodoPanel todos={agent.todos} />
            </div>
          )}
          {(agent.tasks.length > 0 || agent.crons.length > 0) && (
            <div className="todo-wrap">
              <TaskPanel tasks={agent.tasks} crons={agent.crons} />
            </div>
          )}

          <div className="composer">
            {(images.length > 0 || documents.length > 0 || uploadsPending) && (
              <div className="attach-strip">
                {uploadsPending && <span className="attach-chip">Reading attachment…</span>}
                {images.map((img, i) => (
                  <span key={`image-${i}`} className="attach-chip" title={img.name}>
                    <Icon name="image" size={14} /> {img.name}
                    <button
                      className="attach-x"
                      onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {documents.map((file, i) => (
                  <span key={`file-${i}`} className="attach-chip" title={file.name}>
                    <Icon name="document" size={14} /> {file.name}
                    <button
                      className="attach-x"
                      onClick={() => setDocuments((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={`Remove ${file.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="composer-row">
              <div className="upload-menu-wrap" ref={uploadMenuRef}>
                <button className="upload-trigger" onClick={() => setShowUploadMenu((open) => !open)} title="Add attachment" aria-label="Add attachment" aria-expanded={showUploadMenu}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                </button>
                {showUploadMenu && <div className="upload-menu" role="menu">
                  <button role="menuitem" onClick={() => { setShowUploadMenu(false); pdfRef.current?.click(); }}><span>PDF</span>Upload a PDF</button>
                  <button role="menuitem" onClick={() => { setShowUploadMenu(false); documentRef.current?.click(); }}><span>DOC</span>Upload a document</button>
                  <button role="menuitem" onClick={() => { setShowUploadMenu(false); textRef.current?.click(); }}><span>TXT</span>Upload a text file</button>
                  <button role="menuitem" onClick={() => { setShowUploadMenu(false); photoRef.current?.click(); }}><span>▧</span>Upload a photo <small>Model support required</small></button>
                  <button role="menuitem" onClick={() => { setShowUploadMenu(false); videoRef.current?.click(); }}><span>▶</span>Upload a video <small>MP4 / WebM · 25 MB max</small></button>
                </div>}
              </div>
              {agent.workspace === "build" && agent.mcpServers.some((server) => server.name === "rea" && server.connected) && (
                <button
                  type="button"
                  className="rea-composer-button"
                  onClick={() => {
                    const prompt = "Use REA to inspect a reference app or website and help me build an original version of the feature I describe. Reference: [paste a URL or app path]. Feature: [describe what you want to study]. First show me the evidence and limitations, then wait for my approval before changing this project.";
                    setInput((current) => current.trim() ? `${current.trim()}\n\n${prompt}` : prompt);
                    requestAnimationFrame(() => textareaRef.current?.focus());
                  }}
                  title="Add a REA-assisted reference investigation prompt"
                  aria-label="Use REA to investigate a reference"
                >
                  <Icon name="search" size={14} /><span>REA</span>
                </button>
              )}
              <input ref={pdfRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { onPickImages(e.target.files); e.target.value = ""; }} />
              <input ref={documentRef} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple hidden onChange={(e) => { onPickImages(e.target.files); e.target.value = ""; }} />
              <input ref={textRef} type="file" accept=".txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json" multiple hidden onChange={(e) => { onPickImages(e.target.files); e.target.value = ""; }} />
              <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { onPickImages(e.target.files); e.target.value = ""; }} />
              <input ref={videoRef} type="file" accept="video/mp4,video/webm,.mp4,.webm" multiple hidden onChange={(e) => { onPickImages(e.target.files); e.target.value = ""; }} />
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  refreshMention(e.target.value, e.target.selectionStart ?? 0);
                }}
                onClick={(e) => refreshMention(input, e.currentTarget.selectionStart ?? 0)}
                onKeyUp={(e) => {
                  if (e.key.startsWith("Arrow") || e.key === "Backspace")
                    refreshMention(input, (e.target as HTMLTextAreaElement).selectionStart ?? 0);
                }}
                onPaste={onPaste}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                onKeyDown={onKeyDown}
                placeholder={agent.workspace === "build" ? "Reply to Spyro…" : "Message Spyro Studio…"}
                rows={1}
              />
              {agent.running ? (
                <button className="btn-cancel" onClick={agent.cancel} title="Stop generating" aria-label="Stop generating">
                  <Icon name="stop" size={17} />
                </button>
              ) : (
                <>
                  <button
                    className={`btn-wizard${dictating ? " active" : ""}`}
                    onClick={toggleDictation}
                    title={dictating ? "Stop dictation" : "Voice input (dictation)"}
                    aria-label={dictating ? "Stop dictation" : "Start voice dictation"}
                    style={dictating ? { color: '#d97757', borderColor: '#d97757' } : undefined}
                  >
                    {dictating ? <Icon name="stop" size={16} /> : <span style={{fontSize:16,lineHeight:1}}>🎙</span>}
                  </button>
                  <button
                    className={`btn-wizard${callMode ? " active" : ""}`}
                    onClick={() => {
                      const next = !callModeRef.current;
                      callModeRef.current = next;
                      setCallMode(next);
                      (window as any).__spyroCallMode = next;
                      if (!next) {
                        try { callRecRef.current?.stop?.(); } catch {}
                        try { window.speechSynthesis?.cancel(); } catch {}
                      } else {
                        try { window.speechSynthesis?.cancel(); } catch {}
                        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                        if (!SR) { alert('Voice call not supported in this browser.'); callModeRef.current=false; setCallMode(false); return; }
                        const speak = (text:string) => {
                          try {
                            const u = new SpeechSynthesisUtterance(text);
                            u.onend = () => { if (callModeRef.current) { try { callRecRef.current?.start?.(); } catch {} } };
                            window.speechSynthesis.speak(u);
                          } catch { if (callModeRef.current) { try { callRecRef.current?.start?.(); } catch {} } }
                        };
                        (window as any).__spyroSpeak = speak;
                        const rec = new SR();
                        rec.lang = 'en-US'; rec.interimResults = false; rec.continuous = false;
                        rec.onresult = (e:any) => {
                          const t = Array.from(e.results || []).map((r:any)=>r[0]?.transcript||'').join(' ').trim();
                          if (t) { setInput(t); setTimeout(()=>{ (window as any).__spyroSendCall?.(t); }, 150); }
                          else if (callModeRef.current) { try { rec.start(); } catch {} }
                        };
                        rec.onend = () => { /* wait for speak/send cycle */ };
                        rec.onerror = () => { if (callModeRef.current) setTimeout(()=>{ try { rec.start(); } catch {} }, 800); };
                        callRecRef.current = rec;
                        speak('Hi, I am here. Tell me what you need.');
                      }
                    }}
                    title={callMode ? "End call" : "Call Spyro (voice)"}
                    aria-label={callMode ? "End call" : "Start voice call"}
                    style={callMode ? { color: '#4ade80', borderColor: '#4ade80' } : undefined}
                  >
                    <span style={{fontSize:14,lineHeight:1}}>{callMode ? "📞" : "📲"}</span>
                  </button>
                  <button
                    className="btn-wizard"
                    onClick={expandPrompt}
                    disabled={expanding || !input.trim()}
                    title="Magic wand: expand your prompt into a detailed brief"
                    aria-label="Expand prompt"
                  >
                    {expanding ? "…" : <Icon name="sparkles" size={16} />}
                  </button>
                  <button
                    className="btn-send"
                    onClick={send}
                    disabled={uploadsPending || (!input.trim() && images.length === 0 && documents.length === 0)}
                    title="Send message (Enter)"
                    aria-label="Send message"
                  >
                    <Icon name="send" size={18} />
                  </button>
                </>
              )}
            </div>
            <div className="composer-model-row">
              {agent.model ? (
                <ChatModelPicker
                  model={agent.model}
                  providers={agent.providers}
                  apiKeys={agent.apiKeys}
                  presets={agent.presets}
                  onSelect={agent.setModelConfig}
                  onSettings={() => setShowSettings(true)}
                  disabled={agent.running}
                />
              ) : (
                <button type="button" className="composer-chip" onClick={() => setShowSettings(true)}>Choose model</button>
              )}
            </div>
          </div>

          <div className="composer-controls">
            <button className="composer-chip" onClick={() => { setFolderMode("workspace"); setShowFolder(true); }} title={agent.cwd}>
              {agent.cwd ? basename(agent.cwd) : "workspace"}
            </button>
            <span className="composer-spacer" />
            <button
              className="composer-chip"
              onClick={() => {
                const names = agent.outputStyles.map((s) => s.name);
                if (!names.length) {
                  agent.pushSystem(
                    "No output styles found. Add .claude/output-styles/<name>.md to define one.",
                  );
                  return;
                }
                const next = agent.outputStyle
                  ? names[(names.indexOf(agent.outputStyle) + 1) % names.length]
                  : names[0];
                agent.setActiveOutputStyle(next);
              }}
              title="Cycle output style"
            >
              {agent.outputStyle ? `Style: ${agent.outputStyle}` : "Style: default"}
            </button>
            <button
              className="composer-chip"
              onClick={() => {
                const fonts = ["serif", "sans", "mono"];
                const next = fonts[(fonts.indexOf(replyFont) + 1) % fonts.length];
                setReplyFont(next);
                try { localStorage.setItem("spyro-reply-font", next); } catch { /* ignore */ }
              }}
              title="Agent reply font"
            >
              Font: {replyFont}
            </button>
            <button
              className={`composer-chip${agent.planMode ? " active" : ""}`}
              onClick={() => agent.togglePlanMode(!agent.planMode)}
              title="Toggle plan mode"
            >
              {agent.planMode ? "Plan: On" : "Plan: Off"}
            </button>
            <button
              className="composer-chip"
              onClick={() => agent.toggleAutoApprove(!agent.autoApprove)}
              title="Toggle auto-approve"
            >
              {agent.autoApprove ? "Auto" : "Manual"}
            </button>
          </div>
        </div>
      </div>
    </>
  );

  /** Everything shown before the account exists — and nothing else. */
  const onboardingOnly = () => {
    // Neutral splash while the account check is in flight. Rendering anything
    // branded here is what made returning users feel like first-time users.
    if (onboard.step === "loading") {
      return (
        <div className="boot">
          <DragonMark size={44} />
        </div>
      );
    }
    if (onboard.step === "welcome") {
      return (
        <Welcome
          onContinue={() => setOnboard({ ...onboard, step: "create" })}
          onSignIn={() => setOnboard({ ...onboard, step: "signin" })}
        />
      );
    }
    if (onboard.step === "create") {
      return <AccountScreen mode="create" onBack={() => setOnboard({ ...onboard, step: "welcome" })} onDone={afterAccount} />;
    }
    if (onboard.step === "signin") {
      return <AccountScreen mode="signin" onBack={() => setOnboard({ ...onboard, step: "welcome" })} onDone={afterAccount} />;
    }
    if (onboard.step === "product") {
      return <SpyroExperienceChoice onLite={() => setOnboard({ ...onboard, step: "ways" })} onMax={openSpyroMax} />;
    }
    if (onboard.step === "ways") {
      return <ThreeWays onPick={(m) => setOnboard({ ...onboard, step: "intro", mode: m })} />;
    }
    if (onboard.step === "intro" && onboard.mode) {
      return (
        <ModeIntro
          card={cardFor(onboard.mode)}
          onBack={() => setOnboard({ ...onboard, step: "ways", mode: null })}
          onContinue={() => finishOnboarding(onboard.mode!)}
        />
      );
    }
    return <div className="welcome" />;
  };

  /**
   * Onboarding owns the whole window until it is finished. The app is not
   * rendered behind it at all — no flash, nothing clickable underneath, and
   * nothing to inspect before the account exists.
   */
  if (onboard.step !== "done") return onboardingOnly();

  // Unified screen: keep one chat layout (Claude Code style) even when build mode is active.
  const isBuildSurface = false;
  const isGeneralChatSurface = view === "chat";
  const currentRunRequest = [...agent.items].reverse().find((item) => item.kind === "user");
  const runSurface = view === "ide" ? "IDE" : agent.workspace === "build" ? "Build" : "Chat";

  return (
    <div className={`app${isBuildSurface ? " build-surface" : ""}${isGeneralChatSurface ? " chat-surface" : ""}`}>
      <ExpoQrPopup />
      {availableUpdate && (
        <div className="update-banner" role="status" aria-live="polite">
          <span className="update-banner-mark"><Icon name="sparkles" size={15} /></span>
          <span className="update-banner-copy">
            <strong>Spyro Studio {availableUpdate.version} is available</strong>
            <small>{availableUpdate.name || "A new release is ready."}</small>
          </span>
          <button
            className="update-banner-action"
            onClick={() => window.open(availableUpdate.url, "_blank", "noopener,noreferrer")}
          >
            View release
          </button>
          <button
            className="update-banner-dismiss"
            aria-label="Dismiss update notice"
            onClick={() => {
              localStorage.setItem("cf-update-dismissed", availableUpdate.version);
              setAvailableUpdate(null);
            }}
          >×</button>
        </div>
      )}
      {agent.running && runBannerVisible && (
        <div className="agent-run-banner" role="status" aria-live="polite">
          <span className="agent-run-pulse" aria-hidden="true" />
          <div className="agent-run-copy">
            <strong>Spyro is working</strong>
            <small className="agent-run-location" title={agent.cwd || "Current workspace"}>{runSurface} · {agent.cwd || "Current workspace"}</small>
            {currentRunRequest?.kind === "user" && <small className="agent-run-task" title={currentRunRequest.text}>{currentRunRequest.text}</small>}
          </div>
          <button type="button" className="agent-run-stop" onClick={agent.cancel} title="Stop the current agent run immediately">
            <Icon name="stop" size={14} /> Stop now
          </button>
        </div>
      )}
      {!isBuildSurface && <aside className={`sidebar${showNav ? " open" : ""}`}>
        <div className="brand">
          <span className="brand-name" onClick={goHome} style={{ cursor: "pointer" }}>
            {isBuildSurface ? <>Spyro <span className="brand-suffix">Max</span></> : <>Spyro Studio <span className="brand-suffix">Spyro</span></>}
          </span>
        </div>

        <div className="new-workspace-actions">
          <button className="new-session" onClick={() => startNewWorkspace("ask")}>
            <span className="plus"><Icon name="plus" size={15} /></span><span>New chat</span>
          </button>
        </div>

        <div className="sidebar-label">
          <span>{isBuildSurface ? "Build history" : "Recent"}</span>
          {agent.sessions.length > 0 && (
            <button
              className="sidebar-clean"
              title="Delete short/empty sessions"
              onClick={() => setShowClean(true)}
            >
              tidy up
            </button>
          )}
        </div>
        <div className="sidebar-search">
          <input
            placeholder={isBuildSurface ? "Search builds…" : "Filter sessions…"}
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
          />
        </div>
        <div className="sidebar-scroll">
          {agent.sessions.length > 0 && sessionGroups.every((group) => group.sessions.length === 0) && (
            <div className="sidebar-empty">Nothing matches “{sessionFilter}”.</div>
          )}
          {agent.sessions.length === 0 && <div className="sidebar-empty">No sessions yet.</div>}
          {sessionGroups.map((group) => (
            <section className="session-group" key={group.key}>
              {(view === "home" || agent.workspace === "legacy") && <div className="session-group-label">{group.label}</div>}
              {group.sessions.map((s) => (
                <div key={s.id} className={`session-item${s.id === agent.currentSessionId ? " active" : ""}`}>
                  <button className="session-item-main" onClick={async () => {
                    if (agent.running || agent.sessionLoading) return;
                    clearRunState();
                    const workspace = s.workspace || "legacy";
                    try {
                      await agent.loadSession(s.id);
                    } catch (error) {
                      agent.pushSystem(error instanceof Error ? error.message : "Could not load that chat.");
                      return;
                    }
                    if (workspace === "ide") {
                      setConversationMode("build");
                      setView("chat");
                      await agent.swapSurface("build");
                      if (s.cwd) agent.setWorkspaceCwd(s.cwd);
                    } else {
                      setConversationMode(workspace === "build" ? "build" : "assistant");
                      if (workspace === "build") {
                        setBuildPreviewOpen(true);
                        setShowPreview(true);
                      }
                      setView("chat");
                    }
                    setShowNav(false);
                  }}>
                    <span className={`session-dot ${s.status || "idle"}`} />
                    <span className="session-item-title">{s.title || "Untitled"}</span>
                    {s.diffStats && (s.diffStats.added > 0 || s.diffStats.removed > 0) && (
                      <span className="session-diff"><span className="add">+{s.diffStats.added}</span><span className="del">−{s.diffStats.removed}</span></span>
                    )}
                  </button>
                  <div className="session-item-actions">
                    <span className="session-item-meta">{when(s.updatedAt)} · {s.messageCount} msgs</span>
                    <button className="session-delete" onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Delete session "${s.title || "Untitled"}"?`)) agent.deleteSession(s.id);
                    }} title="Delete session"><Icon name="trash" size={14} /></button>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>

        <div className="sidebar-foot">
          <button className="model-button" onClick={() => setShowSettings(true)}>
            <span className={`conn-dot ${agent.connected ? "on" : "off"}`} />
            <span>{agent.model?.model || "choose model"}</span>
          </button>
        </div>
      </aside>}

      {isBuildSurface && showNav && <BuildProjectsDrawer
        onClose={() => setShowNav(false)}
          onOpen={continueProjectInBuild}
        onResume={(id) => void resumeBuildSession(id)}
        recentBuilds={agent.sessions.filter((session) => session.workspace === "build").sort((a, b) => b.updatedAt - a.updatedAt)}
        onNew={() => startNewWorkspace("ask")}
        busy={agent.running || agent.sessionLoading}
      />}
      {showNav && <div className="nav-backdrop" onClick={() => setShowNav(false)} />}

      <main className="main">
        {view === "ide" ? (
          <IdeTitleBar
            cwd={ideFolder || agent.cwd}
            onHome={leaveIde}
            onChat={enterIde}
            onCloseFolder={() => {
              ideFolderRef.current = "";
              localStorage.removeItem("cf-ide-folder");
              setIdeFolder("");
            }}
            model={agent.model?.model}
            provider={agent.model?.provider}
            permissionMode={agent.permissionMode}
            running={agent.running}
            onToggleChat={() => setIdeChatOpen((o) => !o)}
            chatOpen={ideChatOpen}
          />
        ) : (
        <header className="topbar">
          <button
            className="icon-btn nav-toggle"
            onClick={() => setShowNav(true)}
            title={isBuildSurface ? "Projects" : "Sessions and projects"}
          >
            <Icon name="menu" size={19} />
          </button>
          {isBuildSurface && <button
            className="icon-btn build-project-button"
            onClick={openLatestProject}
            disabled={agent.running || agent.sessionLoading}
            title={latestBuildSession ? "Continue your latest build" : "Browse projects"}
            aria-label={latestBuildSession ? "Continue your latest build" : "Browse projects"}
          ><Icon name="folder" size={18} /></button>}
          {(view === "chat" || view === "max") && (
            <button className="icon-btn mode-home-btn" onClick={goHome} title="Home" aria-label="Home">
              <Icon name="home" size={17} />
            </button>
          )}
          <div className="topbar-heading">
            {view === "chat" && <button type="button" className="topbar-chat-mark topbar-home-link" onClick={goHome} title="Home" aria-label="Home"><DragonMark size={34} animated /></button>}
            {view === "chat" && (
              <button
                type="button"
                className={`workspace-indicator ${agent.workspace === "build" ? "build" : agent.workspace === "legacy" ? "legacy" : "ask"}`}
                title={agent.workspace === "build" ? "Build mode (click to switch to Chat)" : "Chat mode (click to switch to Build)"}
                onClick={() => {
                  if (agent.workspace === "build") {
                    setConversationMode("assistant");
                    void agent.swapSurface("ask");
                    agent.pushSystem("Switched to Chat mode.");
                  } else {
                    void (async () => {
                      try {
                        await agent.swapSurface("build");
                        if (agent.permissionMode === "default") agent.setPermissionMode("acceptEdits");
                        setConversationMode("build");
                        agent.pushSystem("Build mode enabled. Your next message will build in this project.");
                      } catch (error) {
                        agent.pushSystem(error instanceof Error ? `Could not enable build mode: ${error.message}` : "Could not enable build mode.");
                      }
                    })();
                  }
                }}
              >
                {agent.workspace === "build" ? "Build" : agent.workspace === "legacy" ? "Older chat" : "Chat"}
              </button>
            )}
            <div className="topbar-title">{view === "home" ? "Spyro Studio" : view === "max" ? "Spyro Max Beta" : view === "video" ? "Video editing" : view === "agents" ? "Beta Agent Studio" : view === "chat" ? (agent.workspace === "build" ? "Spyro Studio" : "Spyro Studio") : title}</div>
          </div>
          {isBuildSurface ? <div className="build-topbar-right">
            <div className="build-tools-wrap" ref={buildToolsRef}>
              <button type="button" className={`build-publish-button${showBuildTools ? " active" : ""}`} onClick={() => setShowBuildTools((open) => !open)} aria-expanded={showBuildTools} aria-haspopup="menu">
                <Icon name="settings" size={14} /> Tools
              </button>
              {showBuildTools && <div className="build-tools-menu" role="menu" aria-label="Build tools and features">
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowFiles((open) => !open); }}><Icon name="file" size={15} /> {showFiles ? "Hide files" : "Browse files"}</button>
        <button role="menuitem" onClick={() => { setShowBuildTools(false); setMaxTransition(true); window.setTimeout(()=>window.location.assign(window.location.port === '5173' ? 'http://127.0.0.1:8791/max-ui/' : `${window.location.origin}/max-ui/`), 900); }}><Icon name="game" size={15} /> Open Spyro Max Beta</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); openVideoWorkspace(); }}><Icon name="video" size={15} /> Video workspace</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setFolderMode("workspace"); setShowFolder(true); }}><Icon name="folder" size={15} /> Change project folder</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setFolderMode("addDir"); setShowFolder(true); }}><Icon name="folder" size={15} /> Add another folder</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setView("agents"); }}><Icon name="sparkles" size={15} /> Agent Studio</button>
                <div className="build-tools-divider" />
                <label className="build-tools-select">Reasoning effort
                  <select value={agent.reasoningEffort} onChange={(event) => agent.setReasoningEffort(event.target.value as "auto" | "low" | "medium" | "high")}>
                    <option value="auto">Automatic</option><option value="low">Quick</option><option value="medium">Balanced</option><option value="high">Thorough</option>
                  </select>
                </label>
                <label className="build-tools-select">Permission mode
                  <select value={agent.permissionMode} onChange={(event) => agent.setPermissionMode(event.target.value as "default" | "acceptEdits" | "plan" | "bypass")}>
                    <option value="default">Ask before changes</option><option value="acceptEdits">Accept edits</option><option value="plan">Plan only</option><option value="bypass">Bypass permissions</option>
                  </select>
                </label>
                <div className="build-tools-divider" />
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowGuide(true); }}>Help and guide</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); agent.mcpOauthStatus(); setShowMcpOauth(true); }}>MCP sign-in</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowPlugins(true); }}>Plugins</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); agent.listCheckpoints(); setShowCheckpoints(true); }}>Checkpoints</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowSettings(true); }}>Settings and connectors</button>
              </div>}
            </div>
            <button type="button" className="build-publish-button" onClick={() => setShowReaGuide(true)} title="Learn how REA can help build from a reference app"><Icon name="search" size={14} /> REA guide</button>
            <button type="button" className="build-publish-button" onClick={() => setShowPublish(true)} disabled={agent.sessionLoading} title="Connect GitHub, push this project, or deploy to Vercel"><Icon name="arrow" size={14} /> Publish</button>
            <button type="button" className="build-brand-button" onClick={goHome} title="Back to Spyro">Spyro <span>·</span> Max</button>
            <button className="icon-btn" onClick={() => setThemePref(themePref === "dark" ? "light" : themePref === "light" ? "system" : "dark")} title={`Theme: ${themePref}`}>{themePref === "system" ? <Icon name="model" /> : theme === "dark" ? <Icon name="sun" /> : <Icon name="moon" />}</button>
          </div> : <div className="topbar-actions">
            {view === "max" && <>
              <button className="chip" onClick={() => setShowReaGuide(true)} title="Use REA to investigate a reference app">REA</button>
              <button className="chip" onClick={() => setShowSettings(true)} title="Settings and connectors">Settings</button>
            </>}
            {agent.statusLine && (
              <span
                className={`chip statusline-chip${agent.statusLineError ? " error" : ""}`}
                title={agent.statusLineError || "Custom status line"}
              >
                {agent.statusLine}
              </span>
            )}
            {(agent.usage.totalTokens > 0 || agent.cost > 0) && (
              <span className="chip usage-chip" title="Tokens used this session">
                {formatTok(agent.usage.totalTokens)} tok
                {agent.cost > 0 && <> · ${agent.cost.toFixed(4)}</>}
              </span>
            )}
            <button className="chip" onClick={() => { setFolderMode("workspace"); setShowFolder(true); }} title={agent.cwd}>
              <span className="dot" />
              {agent.cwd ? basename(agent.cwd) : "connecting…"}
            </button>
            <button
              className={`chip${showFiles ? " active" : ""}`}
              onClick={() => setShowFiles((s) => !s)}
            >
              Files
            </button>
            <button
              className={`chip${view === "video" ? " active" : ""}`}
              onClick={() => view === "video" ? closeVideoWorkspace() : openVideoWorkspace()}
              title="Open the OpenChatCut video workspace"
            >
              <Icon name="video" size={14} /> Video
            </button>
            <div className="mode-select" title="Choose how much reasoning effort to use. The effect depends on the selected model.">
              <select
                value={agent.reasoningEffort}
                onChange={(e) =>
                  agent.setReasoningEffort(e.target.value as "auto" | "low" | "medium" | "high")
                }
              >
                <option value="auto">Effort: Automatic</option>
                <option value="low">Effort: Quick</option>
                <option value="medium">Effort: Balanced</option>
                <option value="high">Effort: Thorough</option>
              </select>
            </div>
            <div className="mode-select" title="Permission mode">
              <select
                value={agent.permissionMode}
                onChange={(e) =>
                  agent.setPermissionMode(e.target.value as "default" | "acceptEdits" | "plan" | "bypass")
                }
              >
                <option value="default">Ask before changes</option>
                <option value="acceptEdits">Accept edits</option>
                <option value="plan">Plan only</option>
                <option value="bypass">Bypass permissions</option>
              </select>
            </div>
            <button
              className="icon-btn"
              onClick={() => setShowGuide(true)}
              title="Guide — plugins, projects, MCP, troubleshooting"
            >
              ?
            </button>
            <div className="build-tools-wrap" ref={buildToolsRef}>
              <button type="button" className={`chip${showBuildTools ? " active" : ""}`} onClick={() => setShowBuildTools((o) => !o)} aria-expanded={showBuildTools} aria-haspopup="menu">
                <Icon name="settings" size={14} /> Tools
              </button>
              {showBuildTools && <div className="build-tools-menu" role="menu" aria-label="Tools">
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setMaxTransition(true); window.setTimeout(()=>window.location.assign(window.location.port === '5173' ? 'http://127.0.0.1:8791/max-ui/' : `${window.location.origin}/max-ui/`), 900); }}><Icon name="game" size={15} /> Open Spyro Max Beta</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); openVideoWorkspace(); }}><Icon name="video" size={15} /> Video workspace</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setFolderMode("addDir"); setShowFolder(true); }}><Icon name="folder" size={15} /> Add another folder</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setView("agents"); }}><Icon name="sparkles" size={15} /> Agent Studio</button>
                <div className="build-tools-divider" />
                <label className="build-tools-select">Reasoning effort
                  <select value={agent.reasoningEffort} onChange={(event) => agent.setReasoningEffort(event.target.value as "auto" | "low" | "medium" | "high")}>
                    <option value="auto">Automatic</option><option value="low">Quick</option><option value="medium">Balanced</option><option value="high">Thorough</option>
                  </select>
                </label>
                <label className="build-tools-select">Permission mode
                  <select value={agent.permissionMode} onChange={(event) => agent.setPermissionMode(event.target.value as "default" | "acceptEdits" | "plan" | "bypass")}>
                    <option value="default">Ask before changes</option><option value="acceptEdits">Accept edits</option><option value="plan">Plan only</option><option value="bypass">Bypass permissions</option>
                  </select>
                </label>
                <div className="build-tools-divider" />
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowGuide(true); }}>Help and guide</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); agent.mcpOauthStatus(); setShowMcpOauth(true); }}>MCP sign-in</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowPlugins(true); }}>Plugins</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); agent.listCheckpoints(); setShowCheckpoints(true); }}>Checkpoints</button>
                <button role="menuitem" onClick={() => { setShowBuildTools(false); setShowSettings(true); }}>Settings and connectors</button>
              </div>}
            </div>
            <button type="button" className="chip" onClick={() => setShowReaGuide(true)} title="REA guide"><Icon name="search" size={14} /> REA</button>
            <button type="button" className="chip" onClick={() => setShowPublish(true)} disabled={agent.sessionLoading} title="Publish"><Icon name="arrow" size={14} /> Publish</button>
            <button
              className="icon-btn theme-toggle-btn"
              onClick={() =>
                setThemePref(themePref === "dark" ? "light" : themePref === "light" ? "system" : "dark")
              }
              title={`Theme: ${themePref}${themePref === "system" ? ` (currently ${theme})` : ""} — click to change`}
              aria-label="Toggle theme"
            >
              {themePref === "system" ? <Icon name="model" size={16} /> : theme === "dark" ? <Icon name="sun" size={16} /> : <Icon name="moon" size={16} />}
              <span className="theme-toggle-label">{themePref === "system" ? "Auto" : theme === "dark" ? "Dark" : "Light"}</span>
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                agent.mcpOauthStatus();
                setShowMcpOauth(true);
              }}
              title="MCP server sign-in"
            >
              <Icon name="network" />
            </button>
            <button
              className="icon-btn"
              onClick={() => setShowPlugins(true)}
              title="Plugins"
            >
              <Icon name="market" />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                agent.listCheckpoints();
                setShowCheckpoints(true);
              }}
              title="Checkpoints"
            >
              <Icon name="clock" />
            </button>
            <CollabPresence agent={agent} />
            <button className={`icon-btn${isGeneralChatSurface ? " chat-settings-button" : ""}`} onClick={() => setShowSettings(true)} title="Settings">
              <Icon name="settings" />
            </button>
          </div>}
        </header>
        )}

        {maxTransition && (
          <div style={{position:'fixed',inset:0,zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(10,10,14,0.94)',backdropFilter:'blur(8px)'}}>
            <div style={{textAlign:'center',color:'#fff',fontFamily:'Inter,system-ui,sans-serif'}}>
              <div style={{fontSize:13,letterSpacing:2,opacity:.7,marginBottom:10}}>SPYRO TECHNOLOGIES</div>
              <div style={{fontSize:34,fontWeight:700,marginBottom:10}}>Taking you to Spyro Max</div>
              <div style={{fontSize:14,opacity:.85}}>Build <span style={{opacity:.5}}>→</span> Secure <span style={{opacity:.5}}>→</span> Deploy</div>
            </div>
          </div>
        )}
        {showTryMaxPopup && view === "home" && (
          <div style={{position:'fixed',inset:0,zIndex:1200,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.45)',padding:16}}>
            <div style={{width:'min(560px,100%)',background:'#141418',border:'1px solid #2a2a33',borderRadius:18,padding:24,color:'#fff',boxShadow:'0 20px 60px rgba(0,0,0,.45)'}}>
              <div style={{fontSize:12,opacity:.7,letterSpacing:1}}>NEW IN SPYRO</div>
              <div style={{fontSize:30,fontWeight:700,marginTop:8}}>Spyro Max Agent</div>
              <p style={{opacity:.82,lineHeight:1.5,marginTop:10}}>Build full-stack apps, secure keys/env, and deploy — all in one place.</p>
              <div style={{display:'flex',gap:10,margin:'18px 0'}}>
                {['Build','Secure','Deploy'].map((step,i)=>(<div key={step} style={{flex:1,padding:'14px 10px',borderRadius:12,background:'#1d1d24',border:'1px solid #30303a',textAlign:'center'}}><div style={{fontSize:11,opacity:.6}}>0{i+1}</div><div style={{fontWeight:600,marginTop:4}}>{step}</div></div>))}
              </div>
              <div style={{display:'flex',gap:10,justifyContent:'flex-end'}}>
                <button className="ghost" onClick={()=>{ localStorage.setItem('spyro-try-max-seen','1'); setShowTryMaxPopup(false); }}>Later</button>
                <button className="primary" onClick={()=>{ localStorage.setItem('spyro-try-max-seen','1'); setShowTryMaxPopup(false); setMaxTransition(true); window.setTimeout(()=>{ window.location.assign(window.location.port === '5173' ? 'http://127.0.0.1:8791/max-ui/' : `${window.location.origin}/max-ui/`); },900); }}>Try now</button>
              </div>
            </div>
          </div>
        )}
        {!agent.connected ? (
          <div className="skel-wrap">
            <div className="skel skel-title" />
            <div className="skel skel-line" />
            <div className="skel skel-line short" />
            <div className="skel skel-block" />
            <span className="skel-note">Connecting to the local server…</span>
          </div>
        ) : view === "max" ? (
          <section className="max-builder-embed" aria-label="Spyro Max">
            <div className="max-builder-toolbar">
              <button className="ghost" onClick={() => setView("home")} style={{marginRight:8}}>← Home</button>
              <span>Spyro Max Builder</span>
              <span style={{marginLeft:'auto', fontSize:12, opacity:0.8}}>Build · Secure · Deploy</span>
            </div>
            <SpyroMaxWorkspace />
          </section>
        ) : view === "ide" ? !ideFolder ? (
          <IdeOpenFolder
            cwd={agent.cwd}
            projects={ideProjects}
            onOpen={openIdeFolder}
            onCreate={createProjectFolder}
            home={agent.cwd}
            onClose={() => {
              leaveIde();
            }}
          />
        ) : (
          <IdeShell
            cwd={ideFolder}
            chatOpen={ideChatOpen}
            onToggleChat={() => setIdeChatOpen((o) => !o)}
            onOpenFullChat={enterIde}
            onLeave={leaveIde}
            onOpenFolder={openIdeFolder}
            shells={agent.shells}
            extraDirs={agent.extraDirs}
            onOpenServer={(u) => { setPreviewUrl(u); setShowPreview(true); }}
            onRunFile={(p) => {
              // Serve the file from the IDE folder and show it in the preview tab.
              const rel = ideFolder && p.startsWith(ideFolder) ? p.slice(ideFolder.length + 1) : p.replace(/^\/+/, "");
              setPreviewUrl(`/preview/${rel.split("/").map(encodeURIComponent).join("/")}`);
              setShowPreview(true);
            }}
            onOpenSettings={() => setShowIdeSettings(true)}
            settings={ideSettings.settings}
            previewUrl={previewUrl}
            onClosePreview={() => setShowPreview(false)}
            onUrlChange={setPreviewUrl}
            fsTick={agent.fsTick}
            fsChange={agent.fsChange}
            aiWriting={agent.running}
            onShellStart={agent.shellStart}
            shellOutput={agent.shellOutput}
            shellRunning={agent.shellRunning}
            shellCwd={agent.shellCwd}
            onShellKill={agent.shellKill}
            statusLine={agent.statusLine}
            statusLineError={agent.statusLineError}
            chat={<div className="ide-agent">{chatPanel}</div>}
          />
        ) : view === "video" ? (
          <OpenChatCutPanel
            cwd={agent.cwd}
            servers={agent.mcpServers}
            tools={agent.mcpTools}
            onBack={closeVideoWorkspace}
            onRefresh={agent.reloadMcp}
            onSendPrompt={sendVideoRequest}
          />
        ) : view === "agents" ? (
          <AgentStudio
            cwd={agent.cwd}
            onBack={() => setView("chat")}
            onLaunch={launchBetaAgent}
            work={agent.subagent}
            onOpenWorkspace={(path) => void openIdeFolder(path)}
            busy={agent.running || agent.sessionLoading}
          />
        ) : (
          chatPanel
        )}

      </main>

      {/* Docked beside the chat — except in the IDE, where it is an editor tab. */}
      {showPreview && (previewUrl || (isBuildSurface && buildPreviewOpen)) && view !== "ide" && (
        <PreviewPanel
          url={previewUrl}
          initialMode={buildPreviewOpen ? "code" : "preview"}
          cwd={agent.cwd}
          onClose={() => setShowPreview(false)}
          shells={agent.shells}
          shellOutput={agent.shellOutput}
          shellRunning={agent.shellRunning}
          shellCwd={agent.shellCwd}
          onShellStart={agent.shellStart}
          onShellKill={agent.shellKill}
          fsTick={agent.fsTick}
          fsChange={agent.fsChange}
          aiWriting={agent.running}
          pty={{
            id: "pty-main",
            onStart: agent.ptyStart,
            onInput: agent.ptyInput,
            onResize: agent.ptyResize,
            onKill: agent.ptyKill,
            register: agent.registerPty,
            exitCode: agent.ptyExits["pty-main"],
          }}
        />
      )}
      {(previewUrl || (isBuildSurface && buildPreviewOpen)) && !showPreview && view !== "ide" && (
        <div className="preview-rail">
          <button className="preview-reopen" onClick={() => setShowPreview(true)} title="Show preview">
            ▣ preview
          </button>
        </div>
      )}

      {showFiles && agent.cwd && (
        <aside className="file-drawer">
          <div className="file-drawer-head">
            <span>Files</span>
            <button className="icon-btn" onClick={() => setShowFiles(false)}>
              ×
            </button>
          </div>
          <FileTree cwd={agent.cwd} onOpenFile={(p) => setViewPath(p)} />
        </aside>
      )}

      {showSettings && (
        <SettingsPanel
          model={agent.model}
          presets={agent.presets}
          apiKeys={agent.apiKeys}
          onSave={agent.setModelConfig}
          onClose={() => setShowSettings(false)}
          permissionRules={agent.permissions}
          onSavePermissions={agent.setPermissions}
          account={account}
          onChangePassword={changePassword}
          onSignOut={signOut}
        />
      )}

      {showPublish && isBuildSurface && (
        <PublishPanel
          cwd={agent.cwd}
          defaultName={title}
          onClose={() => setShowPublish(false)}
          onShellStart={agent.shellStart}
          shellOutput={agent.shellOutput}
          shellRunning={agent.shellRunning}
        />
      )}

      {showReaGuide && (isBuildSurface || view === "max") && (
        <ReaGuide
          onClose={() => setShowReaGuide(false)}
          connected={agent.mcpServers.some((server) => server.name === "rea" && server.connected)}
          configured={agent.mcpServers.some((server) => server.name === "rea")}
          onRefresh={agent.reloadMcp}
        />
      )}

      {showFolder && (
        <FolderPicker
          cwd={agent.cwd}
          onSelect={(p) => {
            if (folderMode === "addDir") agent.addDir(p);
            else agent.setWorkspaceCwd(p);
            setShowFolder(false);
          }}
          onClose={() => setShowFolder(false)}
        />
      )}

      {showPlugins && (
        <PluginsPanel
          marketplaces={agent.marketplaces}
          installed={agent.installedPlugins}
          onClose={() => setShowPlugins(false)}
          onAddMarketplace={(r) => agent.pluginAddMarketplace(r)}
          onRemoveMarketplace={(n) => agent.pluginRemoveMarketplace(n)}
          onInstall={(n, m) => agent.pluginInstall(n, m)}
          onUninstall={(n) => agent.pluginUninstall(n)}
          onToggle={(n, e) => agent.pluginToggle(n, e)}
          onUpdate={(n) => agent.pluginUpdate(n)}
        />
      )}

      {agent.subagent && (
        <AgentWorkPhone
          work={agent.subagent}
          open={agentPhoneOpen}
          busy={agent.running || agent.sessionLoading}
          profile={agent.agents.find((profile) => profile.name.toLowerCase() === agent.subagent?.name.toLowerCase())}
          onSend={(message) => {
            const work = agent.subagent;
            if (!work || agent.running) return;
            const targetWorkspace = agent.workspace === "legacy" ? "ask" : agent.workspace;
            setView("chat");
            agent.submit(
              `Continue the beta agent conversation with ${JSON.stringify(work.name)}. This is a fresh isolated run, so use the notes from the previous run as context.\n\n` +
              `Previous task: ${work.description}\n\nPrevious notes:\n${work.text.slice(-10000)}\n\nUser follow-up: ${message}\n\n` +
              `Use the task tool with subagent_type ${JSON.stringify(work.name)}. Respect its configured permissions and report the new findings in the main chat.`,
              [], conversationMode, [], targetWorkspace,
            );
          }}
          onStop={agent.cancel}
          onOpenWorkspace={(path) => void openIdeFolder(path)}
          onClose={() => {
            setAgentPhoneOpen(false);
            setAgentPhoneDismissedId(agent.subagent?.id || "");
          }}
          onReopen={() => setAgentPhoneOpen(true)}
        />
      )}

      {showCheckpoints && (
        <CheckpointsPanel
          checkpoints={agent.checkpoints}
          onClose={() => setShowCheckpoints(false)}
          onRewind={(id) => {
            agent.rewindCheckpoint(id);
            setShowCheckpoints(false);
          }}
        />
      )}

      {showMcpOauth && (
        <McpOAuthPanel
          servers={agent.mcpOauthServers}
          currentUrl={agent.mcpOauthUrl}
          onClose={() => setShowMcpOauth(false)}
          onStatus={agent.mcpOauthStatus}
          onStart={agent.mcpOauthStart}
          onSubmitCode={agent.mcpOauthSubmit}
          onDisconnect={agent.mcpOauthDisconnect}
          onConnectGithubCli={() => {
            agent.shellStart("gh auth login --web --hostname github.com --git-protocol https", agent.cwd, "github-mcp-login");
            setShowMcpOauth(false);
            setView("chat");
            agent.pushSystem("GitHub sign-in started in the terminal. Follow GitHub’s device sign-in steps there. When it finishes, return to Connectors and refresh GitHub.");
          }}
        />
      )}

      {showIdeSettings && ideFolder && (
        <IdeSettingsPanel
          folder={ideFolder}
          settings={ideSettings.settings}
          onChange={ideSettings.save}
          onClose={() => setShowIdeSettings(false)}
        />
      )}
      {showGuide && <GuidePanel onClose={() => setShowGuide(false)} />}
      {view === "home" && (
        <div className="home-main-screen">
          <HomeView
            screen="choose"
            onOpenMaxBuilder={() => setShowMaxChoice(true)}
            onOpenInChat={(path) => {
              agent.setCwd(path);
              void agent.newSession("ask", true).catch(() => {});
              setView("chat");
            }}
            onCreateNew={() => {
              void agent.newSession("ask", false).catch(() => {});
              setView("chat");
            }}
            onStartIdea={(idea, mode, template, referenceUrl) => {
              void (async () => {
                await agent.newSession("ask", false).catch(() => {});
                startIdea(idea, mode, template, referenceUrl);
                setView("chat");
              })();
            }}
            onUseTemplate={(template) => {
              void (async () => {
                await agent.newSession("ask", false).catch(() => {});
                void useTemplate(template);
                setView("chat");
              })();
            }}
            onFiles={() => {}}
            attachments={[]}
            onRemoveAttachment={() => {}}
            uploadsPending={uploadsPending}
            onOpenSettings={() => setShowSettings(true)}
            busy={agent.running || agent.sessionLoading}
            provider={agent.model?.provider || ""}
            folder={agent.cwd}
            mcpServers={agent.mcpServers}
            onOpenVideo={openVideoWorkspace}
            onRefreshMcp={() => agent.reloadMcp()}
            onOpenMcpOAuth={() => { agent.mcpOauthStatus(); setShowMcpOauth(true); }}
            onOpenAgents={() => setView("agents")}
          />
        </div>
      )}
      {showAgentInvite && view === "home" && (
        <div className="modal-overlay agent-invite-overlay" onClick={closeAgentInvite}>
          <section className="agent-invite-modal" role="dialog" aria-modal="true" aria-labelledby="agent-invite-title" onClick={(e) => e.stopPropagation()}>
            <button className="agent-invite-dismiss" onClick={closeAgentInvite} aria-label="Close beta agent invitation">×</button>
            <div className="agent-invite-modal-mark"><Icon name="sparkles" size={24} /></div>
            <span className="agent-studio-eyebrow">BETA · BUILT INTO YOUR PROJECT</span>
            <h2 id="agent-invite-title">Meet your project agents.</h2>
            <p>Work with real specialists who can plan tasks, explore ideas, and run checks in their own project copies.</p>
            <div className="agent-invite-people">{agent.agents.filter((profile) => profile.beta !== false).map((profile) => <span key={profile.name}>{profile.avatar ? <img src={profile.avatar} alt="" /> : profile.name.slice(0, 1)}<b>{profile.name}</b></span>)}</div>
            <div className="agent-invite-modal-actions">
              <button className="agent-invite-later" onClick={closeAgentInvite}>Maybe later</button>
              <button className="agent-invite-primary" onClick={() => { closeAgentInvite(); setView("agents"); }}>Explore Agent Studio <Icon name="arrow" size={15} /></button>
            </div>
          </section>
        </div>
      )}
      {showMaxChoice && (
        <div className="modal-overlay max-choice-overlay" onClick={() => setShowMaxChoice(false)}>
          <section className="max-choice-dialog" role="dialog" aria-modal="true" aria-labelledby="max-choice-title" onClick={(event) => event.stopPropagation()}>
            <button className="agent-invite-dismiss" onClick={() => setShowMaxChoice(false)} aria-label="Close Spyro Max choice">×</button>
            <div className="agent-invite-modal-mark"><Icon name="sparkles" size={24} /></div>
            <span className="agent-studio-eyebrow">SPYRO MAX BUILDER</span>
            <h2 id="max-choice-title">Use our smartest building agent?</h2>
            <p>Spyro Max Builder by Spyro Technologies — the full agentic workspace for building, running, and refining projects.</p>
            <div className="agent-invite-modal-actions">
              <button className="agent-invite-later" onClick={() => setShowMaxChoice(false)}>Keep using Studio</button>
              <button className="agent-invite-primary" onClick={() => { setShowMaxChoice(false); void openSpyroMax(); }}>Open Spyro Max Builder <Icon name="arrow" size={15} /></button>
            </div>
          </section>
        </div>
      )}
      {showDiscordReminder && !discordJoined && (
        <div className="modal-overlay" onClick={dismissDiscordReminder}>
          <div className="discord-reminder-modal" onClick={(e) => e.stopPropagation()}>
            <div className="discord-reminder-header">
              <span className="discord-logo"><Icon name="chat" size={24} /></span>
              <h3>Join Our Discord Community</h3>
            </div>
            <p>Get the latest updates, ask questions, share your projects, and connect with other Spyro Studio users.</p>
            <div className="discord-benefits">
              <h4>Benefits:</h4>
              <ul>
                <li><Icon name="network" size={15} /> Real-time updates & announcements</li>
                <li><Icon name="chat" size={15} /> Community support & tips</li>
                <li><Icon name="sparkles" size={15} /> Early access to new features</li>
                <li><Icon name="plus" size={15} /> Invite friends for extra benefits</li>
              </ul>
            </div>
            <div className="discord-reminder-actions">
              <button className="btn-primary" onClick={handleDiscordJoin}>
                Join Discord <Icon name="arrow" size={15} />
              </button>
              <button className="btn-secondary" onClick={dismissDiscordReminder}>
                Remind me tomorrow
              </button>
            </div>
          </div>
        </div>
      )}
      {workflowStarterIdea !== null && (
        <WorkflowStarter
          initialIdea={workflowStarterIdea}
          connected={agent.mcpServers.some((server) => server.name === "n8n" && server.connected)}
          connectedUrl={agent.mcpServers.find((server) => server.name === "n8n")?.url}
          onClose={() => {
            const idea = workflowStarterIdea;
            setWorkflowStarterIdea(null);
            setInput(idea);
          }}
          onContinueChat={() => {
            const idea = workflowStarterIdea;
            setWorkflowStarterIdea(null);
            setConversationMode("assistant");
            setView("chat");
            agent.submit(idea, [], "assistant", [], "ask");
          }}
          onRefresh={agent.reloadMcp}
          onSubmit={(prompt) => {
            setWorkflowStarterIdea(null);
            setConversationMode("assistant");
            setView("chat");
            agent.submit(prompt, [], "assistant", [], "ask");
          }}
        />
      )}
      <ErrorDialog
        info={errDialog}
        onClose={() => setErrDialog(null)}
        onStop={agent.cancel}
        runLocation={`${runSurface} · ${agent.cwd || "Current workspace"}`}
        runTask={currentRunRequest?.kind === "user" ? currentRunRequest.text : undefined}
      />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} />

      {showClean && (
        <div className="modal-overlay" onClick={() => setShowClean(false)}>
          <div className="modal clean-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Tidy up sessions</h2>
            <p className="clean-sub">
              {junkSessions.length} of {agent.sessions.length} look like noise — 0–2 messages, or a
              title like “hii”. They can be deleted; anything with real work is kept.
            </p>
            <div className="clean-list">
              {junkSessions.slice(0, 40).map((s) => (
                <div key={s.id} className="clean-row">
                  <span className="clean-title">{s.title || "New session"}</span>
                  <span className="clean-count">{s.messageCount ?? 0} msgs</span>
                </div>
              ))}
              {junkSessions.length > 40 && (
                <div className="clean-row clean-more">+{junkSessions.length - 40} more</div>
              )}
              {junkSessions.length === 0 && <div className="clean-row clean-more">Nothing to clean.</div>}
            </div>
            <div className="clean-actions">
              <button className="btn-ghost" onClick={() => setShowClean(false)}>
                Cancel
              </button>
              <button
                className="btn-primary"
                disabled={junkSessions.length === 0}
                onClick={() => {
                  for (const s of junkSessions) agent.deleteSession(s.id);
                  setShowClean(false);
                }}
              >
                Delete {junkSessions.length} session{junkSessions.length === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showOnboarding && (
        <Onboarding
          providers={agent.providers}
          freeProviders={agent.freeProviders}
          savedKeys={agent.apiKeys}
          initialProvider={agent.model?.provider}
          initialBaseUrl={agent.model?.baseUrl}
          initialModel={agent.model?.model}
          onSave={(cfg) => {
            agent.setModelConfig({
              provider: cfg.provider,
              model: cfg.model,
              baseUrl: cfg.baseUrl,
              apiKey: cfg.apiKey ?? "",
            });
            setShowOnboarding(false);
          }}
          onSkip={() => setShowOnboarding(false)}
        />
      )}

      {viewPath && <FileViewer path={viewPath} onClose={() => setViewPath(null)} />}
    </div>
  );
}
