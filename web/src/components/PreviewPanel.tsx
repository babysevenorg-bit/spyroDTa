import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";
import { OfficeEditor } from "./OfficeEditor";
import { PtyTerminal } from "./PtyTerminal";
import { ModelViewer } from "./ModelViewer";

const OFFICE_DOCUMENT_PREVIEW_PREFIX = "/office-preview/";
import type { ShellInfo } from "../types";

type Device = "desktop" | "tablet" | "mobile";
type FileNode = { name: string; path: string; type: "file" | "dir"; children?: FileNode[] };

function PreviewTerminal({
  cwd, shells, shellOutput, shellRunning, shellCwd, onShellStart, onShellKill,
}: {
  cwd?: string;
  shells: ShellInfo[];
  shellOutput: Record<string, string>;
  shellRunning: Record<string, string | null>;
  shellCwd: Record<string, string>;
  onShellStart: (command: string, cwd: string, terminalId: string) => void;
  onShellKill: (id: string, signal?: "SIGINT" | "SIGKILL" | "SIGTERM") => void;
}) {
  const [terminalId] = useState(() => `preview_${Math.random().toString(36).slice(2, 10)}`);
  const [command, setCommand] = useState("");
  const [echo, setEcho] = useState("");
  const runningId = shellRunning[terminalId] || null;
  const output = `${echo}${shellOutput[terminalId] || ""}`;
  const normalize = (path: string) => path.replace(/\\/g, "/").replace(/\/$/, "");
  const root = cwd ? normalize(cwd) : "";
  const projectShells = shells
    .filter((shell) => !root || normalize(shell.cwd) === root || normalize(shell.cwd).startsWith(`${root}/`))
    .slice(-5).reverse();
  const run = () => {
    const next = command.trim();
    if (!next || runningId) return;
    setEcho((value) => `${value}$ ${next}\n`);
    setCommand("");
    onShellStart(next, shellCwd[terminalId] || cwd || ".", terminalId);
  };
  return (
    <section className="preview-terminal" aria-label="Project terminal">
      <div className="preview-terminal-head"><span><Icon name="terminal" size={14} /> Terminal</span><small>{cwd?.split(/[\\/]/).filter(Boolean).at(-1) || "project workspace"}</small></div>
      <div className="preview-terminal-output" aria-live="polite">
        {projectShells.map((shell) => <div className="preview-terminal-background" key={shell.id}>
          <div><i className={shell.done ? "done" : "running"} /> <code>{shell.command}</code><small>{shell.done ? `exit ${shell.exitCode ?? "?"}` : "running"}</small></div>
          {shell.tail && <pre>{shell.tail}</pre>}
        </div>)}
        {output && <pre className="preview-terminal-own-output">{output}</pre>}
        {!projectShells.length && !output && <div className="preview-terminal-empty">Run project commands here. This uses the same local shell as Spyro.</div>}
      </div>
      <form className="preview-terminal-input" onSubmit={(event) => { event.preventDefault(); run(); }}>
        <span title={shellCwd[terminalId] || cwd}>{runningId ? "…" : `${(shellCwd[terminalId] || cwd || "project").split(/[\\/]/).filter(Boolean).at(-1)} $`}</span>
        <input aria-label="Terminal command" value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={(event) => {
          if (event.ctrlKey && event.key.toLowerCase() === "c" && runningId) { event.preventDefault(); onShellKill(runningId, "SIGINT"); }
        }} placeholder={runningId ? "Command running · Ctrl+C to stop" : "Enter a command…"} disabled={Boolean(runningId)} autoComplete="off" spellCheck={false} />
        {runningId ? <button type="button" onClick={() => onShellKill(runningId, "SIGINT")}>Stop</button> : <button type="submit" disabled={!command.trim()}>Run</button>}
      </form>
    </section>
  );
}

const DEVICE_LABEL: Record<Device, string> = { desktop: "Desktop", tablet: "Tablet", mobile: "Mobile" };
function DeviceIcon({ device }: { device: Device }) {
  return device === "desktop" ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>
  ) : device === "tablet" ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M12 18h.01"/></svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/></svg>
  );
}

export function PreviewPanel({
  url,
  initialMode = "preview",
  cwd,
  onClose,
  onUrlChange: _onUrlChange,
  shells,
  shellOutput,
  shellRunning,
  shellCwd,
  onShellStart,
  onShellKill,
  fsTick = 0,
  fsChange,
  aiWriting = false,
  pty,
}: {
  url: string | null;
  initialMode?: "preview" | "code";
  cwd?: string;
  onClose: () => void;
  onUrlChange?: (u: string) => void;
  shells?: ShellInfo[];
  shellOutput?: Record<string, string>;
  shellRunning?: Record<string, string | null>;
  shellCwd?: Record<string, string>;
  onShellStart?: (command: string, cwd: string, terminalId: string) => void;
  onShellKill?: (id: string, signal?: "SIGINT" | "SIGKILL" | "SIGTERM") => void;
  fsTick?: number;
  fsChange?: { paths: string[]; at?: number };
  aiWriting?: boolean;
  pty?: {
    id: string;
    onStart: (id: string, cwd?: string, cols?: number, rows?: number) => void;
    onInput: (id: string, input: string) => void;
    onResize: (id: string, cols: number, rows: number) => void;
    onKill: (id: string) => void;
    register: (id: string, handlers: { write: (d: string) => void; reset: () => void }) => void;
    exitCode?: number | null;
  };
}) {
  const [current, setCurrent] = useState(url || "");
  const safeShells = Array.isArray(shells) ? shells : [];
  const safeShellOutput = shellOutput || {};
  const safeShellRunning = shellRunning || {};
  const safeShellCwd = shellCwd || {};
  const [status, setStatus] = useState<"unknown" | "up" | "down" | "checking">("unknown");
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [device, setDevice] = useState<Device>("desktop");
  const [deviceMenu, setDeviceMenu] = useState(false);
  const [chatHidden, setChatHidden] = useState(false);
  const [mode, setMode] = useState<"preview" | "code">(initialMode);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalMode, setTerminalMode] = useState<"commands" | "pty">("commands");
  const [ptyKey, setPtyKey] = useState(0);
  const [tree, setTree] = useState<FileNode | null>(null);
  const [file, setFile] = useState("");
  const [source, setSource] = useState("");
  const [savedSource, setSavedSource] = useState("");
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [saving, setSaving] = useState(false);
  const processedFsTick = useRef(0);
  const refreshRequest = useRef(0);
  const sourceRef = useRef(source);
  const savedSourceRef = useRef(savedSource);
  const wasWriting = useRef(aiWriting);

  useEffect(() => { sourceRef.current = source; }, [source]);
  useEffect(() => { savedSourceRef.current = savedSource; }, [savedSource]);
  useEffect(() => {
    if (wasWriting.current && !aiWriting && current) setMode("preview");
    wasWriting.current = aiWriting;
  }, [aiWriting, current]);
  useEffect(() => {
    if (aiWriting) setTerminalOpen(true);
  }, [aiWriting]);

  useEffect(() => {
    setCurrent(url || "");
    if (url?.startsWith(OFFICE_DOCUMENT_PREVIEW_PREFIX)) setMode("preview");
  }, [url]);
  const isOfficeDocumentPreview = current.startsWith(OFFICE_DOCUMENT_PREVIEW_PREFIX);
  const officePath = isOfficeDocumentPreview ? decodeURIComponent(current.slice(OFFICE_DOCUMENT_PREVIEW_PREFIX.length)) : "";
  const officeExt = officePath.split(".").pop()?.toLowerCase() || "";
  const officeTitle = ["xlsx", "xls", "ods", "csv", "tsv"].includes(officeExt)
    ? "Spreadsheet preview"
    : ["docx", "doc", "odt", "rtf"].includes(officeExt)
      ? "Word preview"
      : ["pptx", "ppt", "odp"].includes(officeExt)
        ? "PowerPoint preview"
        : officeExt === "pdf"
          ? "PDF preview"
          : "Document preview";
  const modelExtMatch = current.match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
  const modelExt = (modelExtMatch?.[1] || "").toLowerCase();
  const isModelPreview = !isOfficeDocumentPreview && ["glb", "gltf"].includes(modelExt);
  const modelName = isModelPreview ? decodeURIComponent((current.split("/").pop() || "model").split("?")[0]) : "";
  useEffect(() => {
    refreshRequest.current += 1;
    setTree(null);
    setFile("");
    setSource("");
    setSavedSource("");
  }, [cwd]);
  useEffect(() => {
    if (!fsTick || fsTick === processedFsTick.current) return;
    processedFsTick.current = fsTick;
    const normalizePath = (path: string) => path.replace(/\\/g, "/").replace(/\/$/, "");
    const touched = (fsChange?.paths || []).map(normalizePath);
    const requestId = ++refreshRequest.current;
    let cancelled = false;
    void (async () => {
      try {
        const treeResponse = await fetch(`/api/fs/tree?path=${encodeURIComponent(cwd || "")}&depth=6`);
        const treeData = await treeResponse.json();
        if (treeResponse.ok && treeData.tree && !cancelled && requestId === refreshRequest.current) {
          setTree(treeData.tree);
          if (mode === "code" && touched.length) {
            const changedFiles: FileNode[] = [];
            const walk = (node?: FileNode) => {
              if (!node) return;
              if (node.type === "file") changedFiles.push(node);
              else node.children?.forEach(walk);
            };
            walk(treeData.tree);
            const latestChanged = [...touched].reverse().map((path) => changedFiles.find((entry) => normalizePath(entry.path) === path)).find(Boolean);
            const canFollow = aiWriting || sourceRef.current === savedSourceRef.current;
            if (latestChanged && canFollow) {
              setFile(latestChanged.path);
              const fileResponse = await fetch(`/api/fs/read?path=${encodeURIComponent(latestChanged.path)}`);
              const fileData = await fileResponse.json();
              if (fileResponse.ok && !fileData.error && !fileData.binary && !cancelled && requestId === refreshRequest.current) {
                const content = fileData.content ?? "";
                setSource(content);
                setSavedSource(content);
                setCodeError("");
              }
            }
          }
        }
      } catch (error) {
        if (!cancelled && mode === "code") setCodeError(error instanceof Error ? error.message : "Could not refresh project files.");
      }
    })();
    return () => { cancelled = true; };
  }, [fsTick, fsChange, cwd, mode]);
  useEffect(() => {
    if (!deviceMenu) return;
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Element && !event.target.closest(".preview-device-panel, .preview-device-trigger")) setDeviceMenu(false);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setDeviceMenu(false); };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [deviceMenu]);

  useEffect(() => {
    if (!current) {
      setStatus("unknown");
      setLoading(false);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    setStatus("checking");
    setLoading(true);
    const probe = async () => {
      let up = false;
      try {
        if (current.startsWith("/")) {
          const res = await fetch(current, { method: "HEAD", cache: "no-store" });
          up = res.ok;
        } else {
          const res = await fetch(`/api/probe?url=${encodeURIComponent(current)}`, { cache: "no-store" });
          const data = await res.json();
          up = Boolean(data.up);
        }
      } catch { /* retry while the local server starts or restarts */ }
      if (stopped) return;
      if (up) {
        failures = 0;
        setStatus("up");
        timer = setTimeout(probe, 5000);
      } else {
        failures += 1;
        if (failures >= 3) setStatus("down");
        else setStatus("checking");
        timer = setTimeout(probe, Math.min(500 * 2 ** failures, 2000));
      }
    };
    void probe();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [current, reloadKey]);

  const files = useMemo(() => {
    const rows: FileNode[] = [];
    const walk = (node?: FileNode) => {
      if (!node) return;
      if (node.type === "file") rows.push(node);
      else node.children?.forEach(walk);
    };
    walk(tree || undefined);
    return rows;
  }, [tree]);

  const loadFile = async (path: string) => {
    setFile(path);
    setCodeLoading(true);
    setCodeError("");
    try {
      if (/\.(glb|gltf)$/i.test(path)) {
        setSource("");
        setSavedSource("");
        return;
      }
      const res = await fetch(`/api/fs/read?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read this file.");
      if (data.binary) throw new Error("This file is binary and cannot be shown as source code.");
      setSource(data.content ?? "");
      setSavedSource(data.content ?? "");
    } catch (error) {
      setCodeError(error instanceof Error ? error.message : "Could not read this file.");
    } finally {
      setCodeLoading(false);
    }
  };

  useEffect(() => {
    setTree(null);
    setFile("");
    setSource("");
    setSavedSource("");
    setCodeError("");
  }, [cwd]);

  useEffect(() => {
    if (mode !== "code" || !cwd || tree) return;
    let cancelled = false;
    void (async () => {
      setCodeError("");
      try {
        const res = await fetch(`/api/fs/tree?path=${encodeURIComponent(cwd)}&depth=6`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not load project files.");
        if (cancelled) return;
        setTree(data.tree);
        const found: FileNode[] = [];
        const walk = (node?: FileNode) => {
          if (!node) return;
          if (node.type === "file") found.push(node);
          else node.children?.forEach(walk);
        };
        walk(data.tree);
        const initial = found.find((entry) => /(^|\/)(index\.(html|tsx?|jsx?)|app\.(tsx?|jsx?))$/i.test(entry.path)) || found[0];
        if (initial && !cancelled) void loadFile(initial.path);
      } catch (error) {
        if (!cancelled) setCodeError(error instanceof Error ? error.message : "Could not load project files.");
      }
    })();
    return () => { cancelled = true; };
  // loadFile changes with render state; mode/cwd/tree deliberately own this fetch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, cwd, tree]);

  const saveCode = async () => {
    if (!file || source === savedSource || saving || aiWriting) return;
    setSaving(true);
    setCodeError("");
    try {
      const res = await fetch("/api/fs/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, content: source }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not save this file.");
      setSavedSource(source);
    } catch (error) {
      setCodeError(error instanceof Error ? error.message : "Could not save this file.");
    } finally {
      setSaving(false);
    }
  };

  const changeMode = (next: "preview" | "code") => {
    if (mode === "code" && source !== savedSource && !window.confirm("You have unsaved code changes. Leave Code view without saving?")) return;
    setMode(next);
    if (next === "preview") setReloadKey((key) => key + 1);
  };

  return (
    <aside className={`preview max-preview${chatHidden ? " chat-hidden" : ""}${mode === "code" ? " code-mode" : ""}`}>
      <div className="preview-toolbar">
        <div className="preview-toolbar-left">
          <button type="button" className="preview-toggle-chat" title={chatHidden ? "Show chat" : "Expand preview"} aria-label={chatHidden ? "Show chat panel" : "Hide chat panel"} aria-expanded={!chatHidden} onClick={() => setChatHidden((hidden) => !hidden)}>
            <svg className="ptc-icon ptc-expand" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m7-6-3-3 3-3"/></svg>
            <svg className="ptc-icon ptc-collapse" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></svg>
          </button>
          {!isOfficeDocumentPreview && <span className="preview-toolbar-divider" />}
          {!isOfficeDocumentPreview && <div className="preview-responsive-group">
            <button type="button" className="preview-device-trigger" title={DEVICE_LABEL[device]} aria-label={`Preview size: ${DEVICE_LABEL[device]}`} aria-haspopup="dialog" aria-expanded={deviceMenu} onClick={() => setDeviceMenu((open) => !open)}>
              <span className="preview-device-current"><DeviceIcon device={device} /></span>
              <span className="preview-device-label">{DEVICE_LABEL[device]}</span>
            </button>
          </div>}
        </div>

        <div className="preview-toolbar-center">
          {isOfficeDocumentPreview && <span className="preview-document-title">{officeTitle}{aiWriting ? " · Updating live" : ""}</span>}
          {!isOfficeDocumentPreview && <div className="pane-mode" role="group" aria-label="Preview or code">
            <button type="button" className={`pane-mode-btn${mode === "preview" ? " active" : ""}`} aria-pressed={mode === "preview"} onClick={() => changeMode("preview")}><span aria-hidden="true">◉</span><span>Preview</span></button>
            <button type="button" className={`pane-mode-btn${mode === "code" ? " active" : ""}`} aria-pressed={mode === "code"} onClick={() => changeMode("code")}><span aria-hidden="true">⌘</span><span>Code</span>{source !== savedSource && <span className="pane-mode-dot" aria-label="Unsaved changes" />}</button>
          </div>}
          {mode === "preview" ? (
            <button type="button" className="preview-reload" onClick={() => setReloadKey((key) => key + 1)} title="Reload preview" aria-label="Reload preview">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
              <span>Reload</span>
            </button>
          ) : mode === "code" ? (
            <button type="button" className="preview-reload save" onClick={() => void saveCode()} disabled={saving || aiWriting || source === savedSource} title="Save code" aria-label="Save code">{aiWriting ? "Writing…" : saving ? "Saving…" : "Save"}</button>
          ) : null}
        </div>

        <div className="preview-toolbar-right">
          <div className="preview-history-group">
            {current && !isOfficeDocumentPreview ? <a className="pv-open" href={current} target="_blank" rel="noreferrer" title="Open in a new tab" aria-label="Open preview in a new tab"><Icon name="globe" size={14} /><span>Open</span></a> : null}
            {!current ? <span className="pv-open disabled" title="Preview appears when the app starts"><Icon name="globe" size={14} /><span>Open</span></span> : null}
            <button type="button" className="pv-close" onClick={onClose} title="Close preview" aria-label="Close preview"><Icon name="close" size={14} /></button>
          </div>
        </div>
      </div>

      {deviceMenu && !isOfficeDocumentPreview && (
        <div className="preview-device-panel" role="dialog" aria-label="Preview size">
          <div className="device-panel-header"><span>Preview size</span><button type="button" className="device-panel-close" onClick={() => setDeviceMenu(false)} aria-label="Close">×</button></div>
          <div className="device-panel-body">
            {(["desktop", "tablet", "mobile"] as Device[]).map((size) => (
              <button type="button" key={size} className={`device-panel-option${device === size ? " selected" : ""}`} aria-pressed={device === size} onClick={() => { setDevice(size); setDeviceMenu(false); }}>
                <span className="device-option-icon"><DeviceIcon device={size} /></span><span className="device-option-label">{DEVICE_LABEL[size]}</span>{device === size && <span className="device-option-check">✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {mode === "preview" ? (
        <>
          {isOfficeDocumentPreview ? (
            <OfficeEditor key={`${officePath}-${reloadKey}`} path={officePath} aiWriting={aiWriting} />
          ) : isModelPreview ? (
            <ModelViewer src={current} name={modelName} />
          ) : (
            <div className={`preview-body device-${device}`}>
              {!current ? <div className="preview-building-state"><span className="preview-building-orbit" aria-hidden="true"><i /><i /><i /></span><strong>Your preview is getting ready</strong><p>Spyro is writing the project files. The live app will appear here as soon as it starts.</p></div> : loading && status !== "down" && <div className="preview-loading">Loading preview…</div>}
              {status === "down" && <div className="preview-down"><strong>Nothing answering on {current}</strong><p>The app may still be starting. Check the terminal below for its startup output, then reload the preview.</p><button type="button" onClick={() => setReloadKey((key) => key + 1)}>Retry</button></div>}
              {current && <iframe key={`${current}-${reloadKey}`} className="preview-frame" src={current} title="App preview" sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads" onLoad={() => { setLoading(false); setStatus("up"); }} />}
            </div>
          )}
          {!isOfficeDocumentPreview && <section className={`preview-terminal-drawer${terminalOpen ? " open" : ""}`} aria-label="Project terminal">
            <button type="button" className="preview-terminal-toggle" aria-expanded={terminalOpen} onClick={() => setTerminalOpen((open) => !open)}>
              <span className="preview-terminal-chevron" aria-hidden="true">⌃</span><Icon name="terminal" size={14} /><span>Terminal</span>
              {safeShells.some((shell) => !shell.done && (!cwd || shell.cwd === cwd || shell.cwd.startsWith(`${cwd}/`))) && <i className="preview-terminal-running" aria-label="Commands running" />}
              <small>{safeShells.filter((shell) => !cwd || shell.cwd === cwd || shell.cwd.startsWith(`${cwd}/`)).length ? `${safeShells.filter((shell) => !cwd || shell.cwd === cwd || shell.cwd.startsWith(`${cwd}/`)).length} project ${safeShells.filter((shell) => !cwd || shell.cwd === cwd || shell.cwd.startsWith(`${cwd}/`)).length === 1 ? "task" : "tasks"}` : "Ready"}</small>
            </button>
            {terminalOpen && <>
              {pty && <div className="preview-terminal-modebar">
                <button type="button" className={`shell-mode-btn${terminalMode === "commands" ? " active" : ""}`} onClick={() => setTerminalMode("commands")}>Commands</button>
                <button type="button" className={`shell-mode-btn${terminalMode === "pty" ? " active" : ""}`} onClick={() => setTerminalMode("pty")}>PTY</button>
                {terminalMode === "pty" && <button type="button" className="shell-mode-btn" onClick={() => { pty.onKill(pty.id); setTimeout(() => setPtyKey((k) => k + 1), 150); }}>Restart</button>}
              </div>}
              {terminalMode === "pty" && pty ? (
                <div className="shell-pty-wrap preview-pty-wrap">
                  <PtyTerminal key={ptyKey} id={pty.id} cwd={cwd} active={terminalOpen && terminalMode === "pty"} onStart={pty.onStart} onInput={pty.onInput} onResize={pty.onResize} register={pty.register} />
                </div>
              ) : (
                <PreviewTerminal cwd={cwd} shells={safeShells} shellOutput={safeShellOutput} shellRunning={safeShellRunning} shellCwd={safeShellCwd} onShellStart={onShellStart || (() => undefined)} onShellKill={onShellKill || (() => undefined)} />
              )}
            </>}
          </section>}
        </>
      ) : mode === "code" ? (
        <div className="preview-code-view">
          <nav className="preview-code-files" aria-label="Project files">
            <div className="preview-code-files-title">Project files</div>
            {files.map((entry) => <button type="button" key={entry.path} className={file === entry.path ? "active" : ""} title={entry.path} onClick={() => {
              if (source !== savedSource && !window.confirm("You have unsaved code changes. Discard them and open another file?")) return;
              void loadFile(entry.path);
            }}>{cwd ? entry.path.slice(cwd.length).replace(/^[/\\]/, "") : entry.name}</button>)}
            {!cwd && <p>Open a project folder to browse its code.</p>}
          </nav>
          <div className="preview-code-editor">
            <div className="preview-code-title">{file ? file.split(/[\\/]/).pop() : "Select a file"}{aiWriting ? <span className="preview-code-writing">Spyro is writing · editing paused</span> : source !== savedSource && <span>Unsaved</span>}</div>
            {codeLoading ? <div className="preview-code-message">Loading file…</div> : codeError ? <div className="preview-code-message error">{codeError}</div> : file ? (
              /\.(glb|gltf)$/i.test(file)
                ? <ModelViewer src={`/preview/?path=${encodeURIComponent(file)}`} name={file.split(/[\\/]/).pop() || "model"} />
                : <textarea spellCheck={false} aria-label={`Code for ${file}`} value={source} disabled={aiWriting} onChange={(event) => setSource(event.target.value)} />
            ) : <div className="preview-code-message">{aiWriting ? "Waiting for the first project files…" : "Select a project file to view and edit it."}</div>}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
