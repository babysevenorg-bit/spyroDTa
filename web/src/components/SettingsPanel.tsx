import { useState, useEffect } from "react";
import { Icon } from "./Icon";
import type { ModelConfig, PermissionRules, DetectedServer, ProviderStatus } from "../types";
import { ConnectPhonePanel } from "./ConnectPhonePanel";
import { SpyroBoxPanel } from "./SpyroBoxPanel";
import { CapDemoPanel } from "./CapDemoPanel";

interface SandboxSupport {
  bwrap: boolean;
  unshare: boolean;
  prlimit: boolean;
  strongest: string;
}

interface SandboxEngineStatus {
  nsjail?: boolean;
  bwrap?: boolean;
  unshare?: boolean;
  prlimit?: boolean;
  strongest?: string;
  installCommand?: string;
  note?: string;
}

function SandboxEngineCard() {
  const [status, setStatus] = useState<SandboxEngineStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [needsSudo, setNeedsSudo] = useState(false);
  const [sudoPassword, setSudoPassword] = useState("");
  const load = async () => {
    try {
      const r = await fetch("/api/sandbox/engine");
      const d = await r.json();
      setStatus(d);
    } catch (e: any) {
      setMsg(e?.message || "Could not load sandbox engine status.");
    }
  };
  useEffect(() => { void load(); }, []);
  const install = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/sandbox/engine/install-nsjail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sudoPassword: sudoPassword || undefined }),
      });
      const d = await r.json();
      if (d.ok) {
        setMsg(d.alreadyInstalled ? "nsjail is already installed." : "nsjail installed. It will be used for new command runs.");
        setNeedsSudo(false);
        setSudoPassword("");
        await load();
      } else {
        setNeedsSudo(!!d.needsSudo);
        const base = d.needsSudo
          ? "Sudo password required to install nsjail. Enter your password and press Install."
          : (d.error || "Install failed.");
        setMsg(d.note ? `${base}\n\n${d.note}\n\nManual install:\n${d.installCommand || ""}` : base);
        if (d.support) setStatus(d.support);
        if (d.installCommand && status) setStatus((s) => ({ ...(s || {}), installCommand: d.installCommand }));
      }
    } catch (e: any) {
      setMsg(e?.message || "Install failed.");
    } finally {
      setBusy(false);
    }
  };
  const strongest = status?.strongest || "unknown";
  return (
    <div className="api-section">
      <div className="api-section-title">Command sandbox engine</div>
      <div className="api-hint">
        Spyro sandboxes agent shell commands. Preferred engine: <b>nsjail</b> (powerful). Fallback: bwrap/prlimit/policy.
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
        <span className="chip">Active/strongest: {strongest}</span>
        <span className="chip">nsjail: {status?.nsjail ? "installed" : "not installed"}</span>
        <span className="chip">bwrap: {status?.bwrap ? "available" : "missing"}</span>
      </div>
      {status && !status.nsjail && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {needsSudo && (
            <input
              type="password"
              value={sudoPassword}
              onChange={(e) => setSudoPassword(e.target.value)}
              placeholder="Sudo password"
              style={{ minWidth: 220 }}
            />
          )}
          <button className="btn" onClick={() => void install()} disabled={busy || (needsSudo && !sudoPassword)}>{busy ? "Installing…" : needsSudo ? "Install with sudo" : "Download & install nsjail"}</button>
          <code style={{ fontSize: 12, opacity: 0.8 }}>{status.installCommand}</code>
        </div>
      )}
      {msg && <pre style={{ whiteSpace: "pre-wrap", marginTop: 10, fontSize: 12, opacity: 0.9 }}>{msg}</pre>}
    </div>
  );
}
import { ModelBrowser } from "./ModelBrowser";
import { modelUseGuide } from "./model-guide";
import { SandboxApiKeys } from "./SandboxApiKeys";

function parseRules(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const PROVIDER_HELP: Record<string, { label: string; keyHint: string; keyUrl?: string; needsKey: boolean; badge?: string }> = {
  openrouter: {
    label: "OpenRouter",
    keyHint: "One key → Claude, GPT, Llama, and free models (50 free req/day).",
    keyUrl: "https://openrouter.ai/keys",
    needsKey: true,
  },
  huggingface: {
    label: "Hugging Face",
    keyHint: "Free credits on a free account. Routes to 100+ open models.",
    keyUrl: "https://huggingface.co/settings/tokens",
    needsKey: true,
  },
  groq: {
    label: "Groq",
    keyHint: "Free tier — extremely fast inference on open models.",
    keyUrl: "https://console.groq.com/keys",
    needsKey: true,
  },
  cerebras: {
    label: "Cerebras",
    keyHint: "Free tier — very fast wafer-scale inference.",
    keyUrl: "https://cloud.cerebras.ai",
    needsKey: true,
  },
  gemini: {
    label: "Google Gemini",
    keyHint: "Free tier via Google AI Studio.",
    keyUrl: "https://aistudio.google.com/apikey",
    needsKey: true,
  },
  mistral: {
    label: "Mistral",
    keyHint: "Free tier on the smaller Mistral models.",
    keyUrl: "https://console.mistral.ai/api-keys",
    needsKey: true,
  },
  nvidia: {
    label: "NVIDIA NIM",
    keyHint: "Free developer credits for NVIDIA-hosted open models.",
    keyUrl: "https://build.nvidia.com",
    needsKey: true,
  },
  together: {
    label: "Together AI",
    keyHint: "Free trial credits; strong open-model catalog.",
    keyUrl: "https://api.together.ai/settings/api-keys",
    needsKey: true,
  },
  github: {
    label: "GitHub Models",
    keyHint: "Free with a GitHub personal access token.",
    keyUrl: "https://github.com/settings/tokens",
    needsKey: true,
  },
  deepseek: {
    label: "DeepSeek",
    keyHint: "Very low cost; strong coding models.",
    keyUrl: "https://platform.deepseek.com/api_keys",
    needsKey: true,
  },
  xai: {
    label: "xAI (Grok)",
    keyHint: "Your xAI API key (paid).",
    keyUrl: "https://console.x.ai",
    needsKey: true,
  },
  pollinations: {
    label: "Pollinations AI",
    keyHint: "API key required. Free usage via Quest/Pollen balance (balance-based); no simple fixed free-token tier.",
    keyUrl: "https://enter.pollinations.ai",
    needsKey: true,
    badge: "NEW",
  },
  zai: {
    label: "Z.AI (GLM)",
    keyHint: "Z.AI API key. Free GLM-4.7-Flash / 4.5-Flash available; flagships paid per token.",
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
    needsKey: true,
    badge: "NEW",
  },
  zhipu: {
    label: "GLM / Zhipu",
    keyHint: "Zhipu/BigModel API key. Free Flash models available; paid tiers for flagship GLM models.",
    keyUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    needsKey: true,
    badge: "NEW",
  },
  cohere: {
    label: "Cohere",
    keyHint: "Free trial API key (no credit card). Uses Cohere's OpenAI-compatible endpoint.",
    keyUrl: "https://dashboard.cohere.com/api-keys",
    needsKey: true,
    badge: "FREE",
  },
  cloudflare: {
    label: "Cloudflare Workers AI",
    keyHint: "Free daily quota (no credit card). Set Base URL with your account ID and use a Cloudflare API token.",
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    needsKey: true,
    badge: "FREE",
  },
  ovhcloud: {
    label: "OVHcloud AI Endpoints",
    keyHint: "Free anonymous tier (no key, no signup, rate-limited). You can add a token later for higher limits.",
    keyUrl: "https://endpoints.ai.cloud.ovh.net/",
    needsKey: false,
    badge: "NO KEY",
  },
  siliconflow: {
    label: "SiliconFlow",
    keyHint: "Free models available (no credit card; identity verification may be required).",
    keyUrl: "https://cloud.siliconflow.com/account/ak",
    needsKey: true,
    badge: "FREE",
  },
  kilocode: {
    label: "Kilo Code",
    keyHint: "Free models with no credit card and no API key required (per provider catalog).",
    keyUrl: "https://kilo.ai",
    needsKey: false,
    badge: "NO KEY",
  },
  ollama: {
    label: "Ollama (local)",
    keyHint: "No API key needed. Run `ollama serve` and pull a model.",
    needsKey: false,
  },
  openai: {
    label: "OpenAI",
    keyHint: "Your OpenAI secret key.",
    keyUrl: "https://platform.openai.com/api-keys",
    needsKey: true,
  },
  anthropic: {
    label: "Anthropic",
    keyHint: "Your Anthropic API key.",
    keyUrl: "https://console.anthropic.com/settings/keys",
    needsKey: true,
  },
  "openai-compatible": {
    label: "OpenAI-compatible (custom)",
    keyHint: "Any /v1 compatible server (LM Studio, llama.cpp, vLLM, …).",
    needsKey: true,
  },
};


export function SettingsPanel({
  model,
  presets,
  apiKeys,
  onSave,
  onClose,
  permissionRules,
  onSavePermissions,
  account,
  onChangePassword,
  onSignOut,
}: {
  model: ModelConfig | null;
  presets: ModelConfig[];
  apiKeys: Record<string, string>;
  onSave: (cfg: ModelConfig) => void;
  onClose: () => void;
  permissionRules?: PermissionRules;
  onSavePermissions?: (r: PermissionRules) => void;
  /** The local account this device is signed in to. */
  account?: { name: string; email: string; createdAt: number } | null;
  onChangePassword?: (current: string, next: string) => Promise<any>;
  onSignOut?: () => void;
}) {
  const initialProvider = model?.provider || "openrouter";
  const [provider, setProvider] = useState(initialProvider);
  const [activeSection, setActiveSection] = useState("general");
  const [health, setHealth] = useState<Record<string, ProviderStatus>>({});
  const [checking, setChecking] = useState(true);
  const [showDown, setShowDown] = useState(false);
  const [sandbox, setSandbox] = useState<SandboxSupport | null>(null);
  const [showAcct, setShowAcct] = useState(false);
  const [pwNow, setPwNow] = useState("");
  const [pwNext, setPwNext] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwOk, setPwOk] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const desktopBridge = (window as any).cfDesktop?.server;
  const [desktopServer, setDesktopServer] = useState<any>(null);
  const [serverPort, setServerPort] = useState("");
  const [serverBusy, setServerBusy] = useState(false);
  const [serverMessage, setServerMessage] = useState("");

  useEffect(() => {
    const readSettings = desktopBridge
      ? desktopBridge.getConfig()
      : fetch("/api/server/settings").then(async (response) => {
          const config = await response.json();
          if (!response.ok) throw new Error(config.error || "Could not read server settings.");
          return config;
        });
    readSettings.then((config: any) => {
      setDesktopServer(config);
      setServerPort(String(config.port));
      if (config.restartRequired) setServerMessage(`Port ${config.port} is saved and will take effect after restarting Spyro.`);
    }).catch(() => setServerMessage("Could not read the server settings."));
  }, []);

  const saveServerPort = async (requestedPort = Number(serverPort)) => {
    setServerBusy(true);
    setServerMessage("");
    try {
      const result = desktopBridge
        ? await desktopBridge.setPort(requestedPort)
        : await fetch("/api/server/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ port: requestedPort }),
          }).then((response) => response.json());
      if (!result.ok) {
        setServerMessage(result.error || "Could not update the server port.");
        return;
      }
      setDesktopServer(result);
      setServerPort(String(result.port));
      setServerMessage(desktopBridge
        ? "Local server restarted with the new port."
        : result.restartRequired
          ? `Port ${result.port} saved. Restart Spyro to apply it.`
          : "Server port is already active.");
    } catch {
      setServerMessage("Could not update the local server.");
    } finally {
      setServerBusy(false);
    }
  };

  const savePw = async () => {
    setPwErr("");
    setPwOk("");
    setPwBusy(true);
    try {
      const j = await onChangePassword?.(pwNow, pwNext);
      if (j?.error) setPwErr(j.error);
      else {
        setPwOk("Password updated. Other sessions were signed out.");
        setPwNow("");
        setPwNext("");
        setShowAcct(false);
      }
    } catch {
      setPwErr("Could not reach the local server.");
    } finally {
      setPwBusy(false);
    }
  };

  const refreshHealth = () => {
    setChecking(true);
    fetch("/api/providers/health")
      .then((r) => r.json())
      .then((j) => {
        const map: Record<string, ProviderStatus> = {};
        for (const p of j.providers || []) map[p.id] = p;
        setHealth(map);
      })
      .catch(() => {})
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    refreshHealth();
    fetch("/api/sandbox")
      .then((r) => r.json())
      .then(setSandbox)
      .catch(() => {});
  }, []);

  const healthOf = (id: string): ProviderStatus | undefined => health[id];
  // A provider is hidden when it is unreachable — unless it is the one the
  // user already has selected, so the current choice never disappears.
  const reachable = (id: string) => {
    const h = healthOf(id);
    if (!h || h.health !== "down") return true;
    return id === provider;
  };
  const [modelName, setModelName] = useState(model?.model || "");
  const [apiKey, setApiKey] = useState(apiKeys?.[initialProvider] || model?.apiKey || "");
  const [baseUrl, setBaseUrl] = useState(model?.baseUrl || "");
  const [showKey, setShowKey] = useState(false);

  // Preferences (local UI + agent behavior)
  type Prefs = {
    theme: "dark" | "light" | "midnight" | "forest" | "sunset";
    accent: string;
    font: "inter" | "system" | "serif" | "mono";
    fontSize: "small" | "medium" | "large";
    uiLanguage: string;
    aiLanguage: string;
    country: string;
    compactMode: boolean;
    apiPinHash: string;
  };
  const PREFS_KEY = "spyro_preferences_v1";
  const defaultPrefs: Prefs = {
    theme: "dark",
    accent: "#D97757",
    font: "inter",
    fontSize: "medium",
    uiLanguage: "English",
    aiLanguage: "English",
    country: "Kenya",
    compactMode: false,
    apiPinHash: "",
  };
  const loadPrefs = (): Prefs => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return defaultPrefs;
      return { ...defaultPrefs, ...JSON.parse(raw) };
    } catch { return defaultPrefs; }
  };
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [prefSaved, setPrefSaved] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pinUnlock, setPinUnlock] = useState("");
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [pinMsg, setPinMsg] = useState("");

  const hashPin = async (value: string) => {
    const enc = new TextEncoder().encode(value);
    const buf = await crypto.subtle.digest("SHA-256", enc);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  };

  const applyPrefs = (p: Prefs) => {
    const root = document.documentElement;
    root.dataset.theme = p.theme;
    root.style.setProperty("--spyro-accent", p.accent);
    const fontMap: Record<string, string> = {
      inter: '"Inter", system-ui, -apple-system, sans-serif',
      system: 'system-ui, -apple-system, Segoe UI, sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
      mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
    };
    root.style.setProperty("--spyro-font", fontMap[p.font] || fontMap.inter);
    const sizeMap: Record<string, string> = { small: "14px", medium: "16px", large: "18px" };
    root.style.setProperty("--spyro-font-size", sizeMap[p.fontSize] || "16px");
    root.dataset.compact = p.compactMode ? "true" : "false";
  };

  useEffect(() => { applyPrefs(prefs); }, [prefs]);

  const savePrefs = async (next: Prefs) => {
    setPrefs(next);
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    applyPrefs(next);
    // Persist agent-facing preferences to server config (best-effort).
    try {
      await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { aiLanguage: next.aiLanguage, country: next.country, uiLanguage: next.uiLanguage } }),
      });
    } catch { /* local prefs still apply */ }
    setPrefSaved(true);
    setTimeout(() => setPrefSaved(false), 1500);
  };
  const [saved, setSaved] = useState(false);
  const [allow, setAllow] = useState((permissionRules?.allow || []).join("\n"));
  const [deny, setDeny] = useState((permissionRules?.deny || []).join("\n"));
  const [ask, setAsk] = useState((permissionRules?.ask || []).join("\n"));
  const [localServers, setLocalServers] = useState<DetectedServer[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  useEffect(() => {
    setAllow((permissionRules?.allow || []).join("\n"));
    setDeny((permissionRules?.deny || []).join("\n"));
    setAsk((permissionRules?.ask || []).join("\n"));
  }, [permissionRules]);

  const scanLocal = async () => {
    setScanning(true);
    setScanError(null);
    try {
      const res = await fetch("/api/local/scan");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setLocalServers(data.servers || []);
    } catch (err: any) {
      setScanError(err.message || "Scan failed");
      setLocalServers([]);
    } finally {
      setScanning(false);
    }
  };

  const pickLocalModel = (s: DetectedServer, modelId: string) => {
    setProvider(s.provider);
    setModelName(modelId);
    setBaseUrl(s.baseUrl);
    setApiKey("");
  };

  const hasDown = Object.values(health).some((h) => h.health === "down");
  const downProviders = Object.values(health)
    .filter((h) => h.health === "down")
    .map((h) => h.id);
  const dot = (id: string) => {
    const h = healthOf(id);
    if (!h) return "○";
    return h.health === "ok" ? "●" : h.health === "needs-key" ? "◐" : "○";
  };

  const help = PROVIDER_HELP[provider];

  const applyPreset = (p: ModelConfig) => {
    setProvider(p.provider);
    setModelName(p.model);
    setBaseUrl(p.baseUrl || "");
    // Load the key remembered for this provider (empty if none).
    setApiKey(apiKeys?.[p.provider] || "");
  };

  const switchProvider = (p: string) => {
    setProvider(p);
    const preset = presets.find((x) => x.provider === p);
    const localDefault =
      p === "ollama"
        ? "http://localhost:11434/v1"
        : p === "openai-compatible"
          ? "http://localhost:1234/v1"
          : "";
    setBaseUrl(preset?.baseUrl || localDefault);
    // Show the key saved for the new provider; never carry the old one over.
    setApiKey(apiKeys?.[p] || "");
  };

  const save = () => {
    onSave({
      provider,
      model: modelName,
      // Always send a string: "" clears the provider's key, a value sets it.
      // (Switching providers without touching the field keeps the saved key.)
      apiKey: apiKey,
      baseUrl: baseUrl || undefined,
    });
    onSavePermissions?.({
      allow: parseRules(allow),
      deny: parseRules(deny),
      ask: parseRules(ask),
    });
    setSaved(true);
    setTimeout(onClose, 500);
  };

  const navigateTo = (section: string) => {
    setActiveSection(section);
  };

  return (
    <div className="settings-workspace">
      <aside className="settings-sidebar">
        <div className="settings-brand"><span className="settings-brand-mark"><Icon name="settings" size={18} /></span><div><strong>Spyro</strong><small>Settings</small></div></div>
        <nav aria-label="Settings sections" className="settings-nav">
          <div className="settings-nav-group">
            <div className="settings-nav-label">Workspace</div>
            <button className={activeSection === "general" ? "active" : ""} onClick={() => navigateTo("general")}><Icon name="settings" size={15} /> General</button>
            <button className={activeSection === "preferences" ? "active" : ""} onClick={() => navigateTo("preferences")}><Icon name="sparkles" size={15} /> Preferences</button>
            <button className={activeSection === "permissions" ? "active" : ""} onClick={() => navigateTo("permissions")}><Icon name="lock" size={15} /> Permissions</button>
          </div>
          <div className="settings-nav-group">
            <div className="settings-nav-label">AI &amp; Models</div>
            <button className={activeSection === "api" ? "active" : ""} onClick={() => navigateTo("api")}><Icon name="model" size={15} /> Models &amp; API</button>
            <button className={activeSection === "sandbox" ? "active" : ""} onClick={() => navigateTo("sandbox")}><Icon name="terminal" size={15} /> Sandbox API</button>
            <button className={activeSection === "playground" ? "active" : ""} onClick={() => navigateTo("playground")}><Icon name="sparkles" size={15} /> API Playground</button>
          </div>
          <div className="settings-nav-group">
            <div className="settings-nav-label">Support</div>
            <button className={activeSection === "community" ? "active" : ""} onClick={() => navigateTo("community")}><Icon name="chat" size={15} /> Community</button>
          </div>
        </nav>
        <div className="settings-sidebar-foot"><span className="settings-local-dot" /> Running locally on this device</div>
      </aside>
      <main className="settings-main">
        <header className="settings-topbar"><div><span>WORKSPACE SETTINGS</span><strong>Configure Spyro for your workflow</strong></div><button className="settings-close" onClick={onClose} aria-label="Close settings">×</button></header>
        <div className="settings-content">
        {activeSection === "general" && <>
        <div id="settings-general" className="settings-section-heading"><div><span>GENERAL</span><h1>General</h1><p>Manage your local Spyro workspace and account on this device.</p></div></div>
        {account && (
          <div className="acct-box">
            <div className="acct-row">
              <div className="acct-id">
                <span className="acct-avatar">{(account.name || "?").trim().charAt(0).toUpperCase()}</span>
                <div>
                  <div className="acct-name">{account.name}</div>
                  <div className="acct-email">
                    {account.email} · local account on this device
                  </div>
                </div>
              </div>
              <button className="acct-btn" onClick={() => setShowAcct((v) => !v)}>
                {showAcct ? "Cancel" : "Change password"}
              </button>
            </div>

            {showAcct && (
              <div className="acct-form">
                <label>
                  Current password
                  <input
                    type="password"
                    value={pwNow}
                    onChange={(e) => setPwNow(e.target.value)}
                    autoComplete="current-password"
                  />
                </label>
                <label>
                  New password
                  <input
                    type="password"
                    value={pwNext}
                    onChange={(e) => setPwNext(e.target.value)}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                  />
                </label>
                {pwErr && <div className="acct-err">{pwErr}</div>}
                {pwOk && <div className="acct-ok">{pwOk}</div>}
                <div className="acct-actions">
                  <button className="acct-btn primary" disabled={pwBusy || !pwNow || !pwNext} onClick={savePw}>
                    {pwBusy ? "Updating…" : "Update password"}
                  </button>
                </div>
              </div>
            )}

            <div className="acct-foot">
              <span>Spyro Studio is free and closed-source. Your account, keys and code never leave this machine.</span>
              <button className="acct-btn danger" onClick={() => onSignOut?.()}>
                Sign out
              </button>
            </div>
          </div>
        )}

        <h2>Model &amp; API Settings</h2>

        <section id="settings-server" className="desktop-server-settings" aria-labelledby="desktop-server-title">
            <div className="desktop-server-heading">
              <div>
                <h3 id="desktop-server-title">Local server</h3>
                <p>Spyro runs its server on this computer and starts it automatically with the app.</p>
              </div>
              <span className="desktop-server-status"><i /> {desktopServer?.restartRequired ? "Restart needed" : "Running"}</span>
            </div>
            <label htmlFor="desktop-server-port">Port</label>
            <div className="desktop-server-row">
              <span className="desktop-server-host">127.0.0.1</span>
              <input id="desktop-server-port" type="number" min="1024" max="65535" value={serverPort}
                onChange={(event) => setServerPort(event.target.value)} disabled={serverBusy} />
              <button className="acct-btn primary" onClick={() => void saveServerPort()} disabled={serverBusy || !serverPort || Number(serverPort) === desktopServer?.port}>
                {serverBusy ? (desktopBridge ? "Restarting…" : "Saving…") : (desktopBridge ? "Apply" : "Save")}
              </button>
              <button className="acct-btn" onClick={() => {
                const defaultPort = desktopServer?.defaultPort || 8791;
                setServerPort(String(defaultPort));
                void saveServerPort(defaultPort);
              }} disabled={serverBusy || Number(serverPort) === (desktopServer?.defaultPort || 8791)}>
                Restore default
              </button>
            </div>
            <div className="desktop-server-url">App address <code>{desktopServer?.url || window.location.origin}</code></div>
            {serverMessage && <div className="desktop-server-message" role="status">{serverMessage}</div>}
            <div className="desktop-server-note">Localhost only · default port 8791 · browser installs apply changes after restart</div>
          </section>

          <section id="settings-max-backend" className="desktop-server-settings" aria-labelledby="desktop-max-title" style={{marginTop:16}}>
            <div className="desktop-server-heading">
              <div>
                <h3 id="desktop-max-title">Spyro Max backend</h3>
                <p>Max runs inside Spyro Main by default (same local server). Advanced: point to an external Max backend.</p>
              </div>
              <span className="desktop-server-status"><i /> Embedded</span>
            </div>
            <label htmlFor="max-backend-mode">Mode</label>
            <div className="desktop-server-row">
              <select id="max-backend-mode" defaultValue={localStorage.getItem('spyro-max-backend-mode') || 'embedded'} onChange={(e)=>{ localStorage.setItem('spyro-max-backend-mode', e.target.value); }}>
                <option value="embedded">Embedded (recommended)</option>
                <option value="external">External URL (advanced)</option>
              </select>
              <input id="max-backend-url" type="text" defaultValue={localStorage.getItem('spyro-max-backend-url') || 'http://127.0.0.1:8791'} placeholder="http://127.0.0.1:8791" onBlur={(e)=>localStorage.setItem('spyro-max-backend-url', e.target.value)} />
            </div>
            <div className="desktop-server-note">Default: embedded Max backend on Spyro Main server (port 8791). External mode is for advanced/self-hosted setups.</div>
          </section>

          <SpyroBoxPanel />
          <CapDemoPanel />
          <ConnectPhonePanel />
        </>}

        {activeSection === "api" && <>
        <div id="settings-api" className="settings-section-heading"><div><span>MODEL CONNECTION</span><h1>Models &amp; API</h1><p>Choose the model Spyro uses and configure its provider.</p></div></div>
        <div className="api-section-title" style={{ marginTop: 0 }}>Provider</div>
        <div className="prov-health">
          <span className="prov-health-counts">
            {checking
              ? "Checking provider availability…"
              : `${Object.values(health).filter((h) => h.health === "ok").length} ready · ${
                  Object.values(health).filter((h) => h.health === "needs-key").length
                } need a key · ${downProviders.length} down`}
          </span>
          <button className="composer-chip" onClick={refreshHealth} title="Re-check providers">
            {checking ? "…" : "Recheck"}
          </button>
          {hasDown && (
            <label className="prov-showdown">
              <input type="checkbox" checked={showDown} onChange={(e) => setShowDown(e.target.checked)} />
              show down
            </label>
          )}
        </div>
        <div className="provider-catalog">
          {([
            { label: "Fast & free tiers", ids: ["openrouter", "ovhcloud", "kilocode", "cohere", "cloudflare", "siliconflow", "huggingface", "groq", "cerebras", "gemini", "mistral", "nvidia", "together", "github", "pollinations", "zai", "zhipu"] },
            { label: "Local", ids: ["ollama", "openai-compatible"] },
            { label: "Direct providers", ids: ["anthropic", "openai", "deepseek", "xai"] },
          ] as { label: string; ids: string[] }[]).map((group) => {
            const ids = group.ids.filter((id) => showDown || reachable(id) || id === provider);
            if (!ids.length) return null;
            return (
              <div key={group.label} className="provider-group">
                <div className="provider-group-label">{group.label}</div>
                <div className="provider-grid">
                  {ids.map((id) => {
                    const info = PROVIDER_HELP[id];
                    const status = health[id]?.health;
                    const state = !status ? "unknown" : status === "ok" ? "ready" : status === "needs-key" ? "key" : "down";
                    const iconSlug: Record<string, string> = {
                      openrouter: "openrouter",
                      huggingface: "huggingface",
                      groq: "groq",
                      cerebras: "cerebras",
                      gemini: "googlegemini",
                      mistral: "mistralai",
                      nvidia: "nvidia",
                      together: "togetherdotai",
                      github: "github",
                      ollama: "ollama",
                      anthropic: "anthropic",
                      openai: "openai",
                      deepseek: "deepseek",
                      xai: "x",
                      "openai-compatible": "openai",
                      pollinations: "pollinations",
                      zai: "zhipuai",
                      zhipu: "zhipuai",
                      cohere: "cohere",
                      cloudflare: "cloudflare",
                      ovhcloud: "ovh",
                    };
                    const iconDomain: Record<string, string> = {
                      siliconflow: "siliconflow.com",
                      kilocode: "kilo.ai",
                      ovhcloud: "ovhcloud.com",
                    };
                    const slug = iconSlug[id];
                    const domain = iconDomain[id];
                    const iconUrl = slug
                      ? `https://cdn.simpleicons.org/${slug}/${provider === id ? "D97757" : "A3A09A"}`
                      : domain
                        ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`
                        : "";
                    const letter = (info?.label || id).trim().charAt(0).toUpperCase();
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`provider-card${provider === id ? " active" : ""}${state === "down" ? " is-down" : ""}`}
                        onClick={() => switchProvider(id)}
                        title={info?.keyHint || id}
                      >
                        <span className="provider-card-icon">
                          {iconUrl ? <img src={iconUrl} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; e.currentTarget.parentElement?.setAttribute("data-fallback", letter); }} /> : letter}
                        </span>
                        <span className="provider-card-copy">
                          <strong>{info?.label || id}{info?.badge ? <span className="provider-new-badge">{info.badge}</span> : null}</strong>
                          <small>{state === "ready" ? "Ready" : state === "key" ? "API key needed" : state === "down" ? "Unavailable" : "Checking…"}</small>
                        </span>
                        <span className={`provider-card-dot ${state}`} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {hasDown && !showDown && <div className="api-hint">Some providers are hidden because they look unreachable. Enable “show down” to see them.</div>}
        </div>

        {sandbox && (
          <div className="sandbox-card">
            <div className="sandbox-head">
              <span>Command sandbox</span>
              <span className="sandbox-layer">
                {sandbox.strongest === "bwrap"
                  ? "bubblewrap (full isolation)"
                  : sandbox.strongest === "netns"
                    ? "network namespace"
                    : sandbox.strongest === "rlimits"
                      ? "kernel resource limits"
                      : "policy only"}
              </span>
            </div>
            <div className="sandbox-body">
              {sandbox.strongest === "bwrap" ? (
                <>Commands run in an isolated namespace: the filesystem is read-only except your
                workspace, and the network is blocked unless a command opts in.</>
              ) : sandbox.strongest === "netns" ? (
                <>No bubblewrap here, so the network is isolated and destructive commands are
                blocked by policy.</>
              ) : sandbox.strongest === "rlimits" ? (
                <>This host blocks namespace creation, so isolation is limited to kernel resource
                limits (CPU time, process and file counts) plus policy blocking of destructive
                commands. Filesystem and network isolation are <strong>not</strong> enforced.</>
              ) : (
                <>Only policy checks are active — no kernel isolation available on this host.</>
              )}
            </div>
          </div>
        )}

        {/* ── API Settings ─────────────────────────────── */}
        <div id="settings-keys" className="api-section">
          <div className="api-section-title">API Settings</div>
          <label>
            API Key
            {help && !help.needsKey && <span className="badge-none">not required</span>}
            {help?.needsKey && apiKeys?.[provider] && (
              <span className="badge-none">saved for {provider}</span>
            )}
          </label>
          <div className="key-row">
            <input
              type={showKey && (!prefs.apiPinHash || pinUnlocked) ? "text" : "password"}
              value={apiKey}
              onChange={(e) => {
                if (prefs.apiPinHash && !pinUnlocked) return;
                setApiKey(e.target.value);
              }}
              onPaste={(e) => {
                if (prefs.apiPinHash && !pinUnlocked) {
                  e.preventDefault();
                  setPinMsg("Unlock API PIN in Preferences to paste/change keys.");
                  setActiveSection("preferences");
                }
              }}
              placeholder={prefs.apiPinHash && !pinUnlocked ? "Unlock API PIN in Preferences to edit keys" : (help?.needsKey ? "Paste your API key" : "Leave empty")}
              readOnly={!!prefs.apiPinHash && !pinUnlocked}
              disabled={!help?.needsKey}
            />
            {help?.needsKey && (
              <>
                <button className="btn-eye" onClick={() => {
                  if (prefs.apiPinHash && !pinUnlocked) { setPinMsg("Enter your API PIN in Preferences to reveal keys."); setActiveSection("preferences"); return; }
                  setShowKey((s) => !s);
                }}>
                  {showKey && (!prefs.apiPinHash || pinUnlocked) ? "Hide" : "Show"}
                </button>
                <button
                  className="btn-eye"
                  onClick={() => {
                    if (prefs.apiPinHash && !pinUnlocked) { setPinMsg("Unlock API PIN in Preferences to change keys."); setActiveSection("preferences"); return; }
                    setApiKey("");
                  }}
                  title="Forget the saved key for this provider"
                >
                  Clear
                </button>
              </>
            )}
          </div>
          {prefs.apiPinHash && !pinUnlocked && <div className="api-hint">API keys are locked by your PIN. Go to <b>Preferences → API Security</b> to unlock.</div>}
          {help && (
            <div className="api-hint">
              {help.keyHint}
              {help.needsKey && (
                <> Keys are stored per provider, so you can switch anytime.</>
              )}
              {help.keyUrl && (
                <>
                  {" "}
                  <a className="provider-key-link" href={help.keyUrl} target="_blank" rel="noreferrer">
                    Get API key →
                  </a>
                </>
              )}
            </div>
          )}

          <label>
            Base URL
            <span className="badge-none">already set</span>
          </label>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://..."
          />
          <div className="api-hint">
            Pre-filled automatically for {provider} — you normally don&apos;t need to touch this.
            Only change it for self-hosted or proxy endpoints.
          </div>
          {provider === "openai-compatible" && (
            <div className="api-hint">
              Example: <code>https://api.groq.com/openai/v1</code> or{" "}
              <code>http://localhost:1234/v1</code>
            </div>
          )}

          {/* Model picker lives below the key: browsing a provider's model list
              needs the key, and this ordering stops people guessing model ids. */}
          <ModelBrowser
            value={modelName}
            onChange={setModelName}
            provider={provider}
            baseUrl={baseUrl}
            apiKey={apiKey}
          />
        </div>

        <div id="settings-local-models" className="api-section">
          <div className="api-section-title">
            Local models
            <button className="btn-browse" onClick={scanLocal} disabled={scanning}>
              {scanning ? "Scanning…" : "Scan for local models"}
            </button>
          </div>
          <div className="api-hint">
            Run a local server (Ollama, LM Studio, llama.cpp, vLLM, Jan) and we'll
            detect it automatically. Local models need no API key.
          </div>
          {scanError && <div className="model-status model-error">{scanError}</div>}
          {localServers && localServers.length === 0 && !scanning && (
            <div className="model-status">No local servers found.</div>
          )}
          {localServers && localServers.length > 0 && (
            <div className="local-list">
              {localServers.map((s) => (
                <div key={s.id} className={`local-server ${s.reachable ? "on" : "off"}`}>
                  <div className="local-server-head">
                    <span className={`local-dot ${s.reachable ? "on" : "off"}`} />
                    <span className="local-label">{s.label}</span>
                    <span className="local-url">{s.baseUrl}</span>
                    {!s.reachable && <span className="local-off-tag">not running</span>}
                  </div>
                  {s.reachable && s.models.length > 0 && (
                    <div className="local-models">
                      {s.models.map((m) => (
                        <button
                          key={m.id}
                          className="local-model-btn"
                          onClick={() => pickLocalModel(s, m.id)}
                        >
                          {m.name || m.id}
                          {m.context ? ` ${(m.context / 1000).toFixed(0)}k` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {!s.reachable && <div className="local-hint">{s.hint}</div>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="presets">
          <div className="presets-label">Quick presets · choose by task</div>
          <div className="preset-list">
            {presets.map((p, i) => (
              <button key={i} className="preset-btn" onClick={() => applyPreset(p)}>
                <span className="preset-use">{modelUseGuide(p.provider, p.model).label}</span>
                {p.model}
                {p.provider !== "openrouter" ? ` (${p.provider})` : ""}
              </button>
            ))}
          </div>
        </div>
        </>}

        {(activeSection === "sandbox" || activeSection === "playground") && <>
        <div id="sandbox-api-title" className="settings-section-heading"><div><span>SANDBOX</span><h1>Sandbox API</h1><p>Local sandbox API keys and playground for testing.</p></div></div>
        <SandboxEngineCard />
        <SandboxApiKeys />
        </>}

        {activeSection === "preferences" && <>
        <div id="settings-preferences" className="settings-section-heading"><div><span>PREFERENCES</span><h1>Preferences</h1><p>Personalize Spyro's look, language, and API security on this device.</p></div></div>

        <div className="api-section">
          <div className="api-section-title">Appearance & theme</div>
          <div className="api-hint">Choose a theme, accent color, and layout density.</div>
          <label>Theme</label>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'8px 0 12px'}}>
            {([
              ['dark','Dark'],['light','Light'],['midnight','Midnight'],['forest','Forest'],['sunset','Sunset']
            ] as const).map(([id,label])=>(
              <button key={id} className={`composer-chip${prefs.theme===id?' active':''}`} onClick={()=>void savePrefs({...prefs,theme:id})}>{label}</button>
            ))}
          </div>
          <label>Accent color</label>
          <div style={{display:'flex',gap:10,alignItems:'center',margin:'8px 0 12px',flexWrap:'wrap'}}>
            <input type="color" value={prefs.accent} onChange={(e)=>void savePrefs({...prefs,accent:e.target.value})} style={{width:52,height:36,padding:2}} />
            {['#D97757','#3B82F6','#10B981','#A855F7','#EF4444','#F59E0B'].map((c)=>(
              <button key={c} onClick={()=>void savePrefs({...prefs,accent:c})} title={c} style={{width:28,height:28,borderRadius:999,border:prefs.accent===c?'2px solid #fff':'1px solid rgba(0,0,0,.2)',background:c,cursor:'pointer'}} />
            ))}
            <span className="api-hint" style={{margin:0}}>Used for highlights and active controls.</span>
          </div>
          <label className="prov-showdown" style={{marginTop:4}}>
            <input type="checkbox" checked={prefs.compactMode} onChange={(e)=>void savePrefs({...prefs,compactMode:e.target.checked})} />
            Compact mode (denser spacing)
          </label>
        </div>

        <div className="api-section">
          <div className="api-section-title">Fonts</div>
          <div className="api-hint">Pick the font style and size used across Spyro Studio.</div>
          <label>Font style</label>
          <select value={prefs.font} onChange={(e)=>void savePrefs({...prefs,font:e.target.value as Prefs['font']})}>
            <option value="inter">Inter (modern)</option>
            <option value="system">System (native)</option>
            <option value="serif">Serif (classic)</option>
            <option value="mono">Mono (developer)</option>
          </select>
          <label style={{marginTop:10}}>Font size</label>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'8px 0'}}>
            {(['small','medium','large'] as const).map((s)=>(
              <button key={s} className={`composer-chip${prefs.fontSize===s?' active':''}`} onClick={()=>void savePrefs({...prefs,fontSize:s})}>{s[0].toUpperCase()+s.slice(1)}</button>
            ))}
          </div>
        </div>

        <div className="api-section">
          <div className="api-section-title">Language & region</div>
          <div className="api-hint">These preferences help the AI understand your context and reply in your preferred language.</div>
          <label>App language</label>
          <select value={prefs.uiLanguage} onChange={(e)=>void savePrefs({...prefs,uiLanguage:e.target.value})}>
            {['English','Swahili','French','Spanish','German','Portuguese','Arabic','Hindi','Chinese (Simplified)'].map((l)=><option key={l} value={l}>{l}</option>)}
          </select>
          <label style={{marginTop:10}}>AI reply language</label>
          <select value={prefs.aiLanguage} onChange={(e)=>void savePrefs({...prefs,aiLanguage:e.target.value})}>
            {['English','Swahili','French','Spanish','German','Portuguese','Arabic','Hindi','Chinese (Simplified)','Same as app language'].map((l)=><option key={l} value={l}>{l}</option>)}
          </select>
          <div className="api-hint">The agent will be instructed to prefer this language when replying.</div>
          <label style={{marginTop:10}}>Country / region</label>
          <select value={prefs.country} onChange={(e)=>void savePrefs({...prefs,country:e.target.value})}>
            {['Kenya','United States','United Kingdom','Canada','Nigeria','South Africa','India','Germany','France','Brazil','United Arab Emirates','Australia','Global / Other'].map((c)=><option key={c} value={c}>{c}</option>)}
          </select>
          <div className="api-hint">Used as context so the agent gives more locally relevant examples (currency, services, regulations, etc.).</div>
        </div>

        <div className="api-section">
          <div className="api-section-title">API security (PIN lock)</div>
          <div className="api-hint">Set a PIN to protect API keys in Settings. When locked, keys are hidden and can’t be revealed, pasted, or cleared until you unlock.</div>
          {!prefs.apiPinHash ? (
            <>
              <label>Create API PIN</label>
              <input type="password" value={pinDraft} onChange={(e)=>setPinDraft(e.target.value)} placeholder="Enter a strong PIN (4+ characters)" />
              <label style={{marginTop:10}}>Confirm PIN</label>
              <input type="password" value={pinConfirm} onChange={(e)=>setPinConfirm(e.target.value)} placeholder="Confirm PIN" />
              <div style={{display:'flex',gap:8,marginTop:10,alignItems:'center'}}>
                <button className="btn" onClick={async ()=>{
                  if (pinDraft.trim().length < 4) { setPinMsg('PIN must be at least 4 characters.'); return; }
                  if (pinDraft !== pinConfirm) { setPinMsg('PINs do not match.'); return; }
                  const h = await hashPin(pinDraft);
                  await savePrefs({...prefs, apiPinHash: h});
                  setPinDraft(''); setPinConfirm(''); setPinUnlocked(true); setPinMsg('API PIN set. Keys are now protected.');
                }}>Set PIN</button>
                {pinMsg && <span className="api-hint" style={{margin:0}}>{pinMsg}</span>}
              </div>
            </>
          ) : (
            <>
              <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',margin:'8px 0'}}>
                <span className="chip">{pinUnlocked ? 'Unlocked' : 'Locked'}</span>
                <span className="api-hint" style={{margin:0}}>PIN protection is active for provider API keys.</span>
              </div>
              {!pinUnlocked ? (
                <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
                  <input type="password" value={pinUnlock} onChange={(e)=>setPinUnlock(e.target.value)} placeholder="Enter PIN to unlock" style={{maxWidth:260}} />
                  <button className="btn" onClick={async ()=>{
                    const h = await hashPin(pinUnlock);
                    if (h === prefs.apiPinHash) { setPinUnlocked(true); setPinUnlock(''); setPinMsg('API keys unlocked for this session.'); }
                    else { setPinMsg('Incorrect PIN.'); }
                  }}>Unlock</button>
                </div>
              ) : (
                <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
                  <button className="btn" onClick={()=>{ setPinUnlocked(false); setPinMsg('API keys locked.'); }}>Lock now</button>
                </div>
              )}
              <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginTop:10}}>
                <button className="btn-danger" onClick={async ()=>{
                  if (!pinUnlocked) { setPinMsg('Unlock first to remove PIN.'); return; }
                  await savePrefs({...prefs, apiPinHash: ''}); setPinUnlocked(false); setPinUnlock(''); setPinMsg('PIN removed.');
                }}>Remove PIN</button>
                {pinMsg && <span className="api-hint" style={{margin:0}}>{pinMsg}</span>}
              </div>
            </>
          )}
        </div>

        <div className="api-section">
          <div className="api-section-title">Memory / Brain</div>
          <div className="api-hint">Spyro stores durable local memory (profile + facts) and project notes in SPYRO.md. Use this to review or clear local brain data.</div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>
            <button className="btn" onClick={async ()=>{ try{ const r=await fetch('/api/brain'); const d=await r.json(); alert(`Brain facts: ${(d.facts||[]).length}\nProfile: ${d.profile?.name||'(none)'}\nStorage: ${d.storage||'local'}`);}catch(e:any){alert(e?.message||'Failed');}}}>View brain status</button>
            <button className="btn-danger" onClick={async ()=>{ if(!confirm('Clear local brain facts/profile? SPYRO.md files will not be deleted.')) return; await fetch('/api/brain',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'clear'})}); alert('Brain cleared.'); }}>Clear brain</button>
          </div>
        </div>

        <div className="api-section">
          <div className="api-section-title">Install & startup health</div>
          <div className="api-hint">Checks local install/launcher paths so Spyro can be reopened after reboot.</div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>
            <button className="btn" onClick={async ()=>{ try{ const r=await fetch('/api/install-health'); const d=await r.json(); const lines=(d.entries||[]).map((e:any)=>`${e.exists?'✅':'❌'} ${e.name||'(no name)'} — ${e.path}\n   ${e.exec||'(no exec)'}`); alert(`Version: ${d.version}\nConfig: ${d.configDir}\n\nLaunchers:\n${lines.join('\n')}`);}catch(e:any){alert(e?.message||'Failed');}}}>Check install health</button>
          </div>
        </div>

        <div className="api-section">
          <div className="api-section-title">More preferences</div>
          <div className="api-hint">Quick ideas you can use now:</div>
          <ul className="api-hint" style={{marginTop:8, paddingLeft:18, lineHeight:1.7}}>
            <li><b>Auto-save chats:</b> keeps your local sessions available after restart (already enabled by default).</li>
            <li><b>Default model per task:</b> use a fast free model for chat and a stronger model for coding (set in Models &amp; API).</li>
            <li><b>Privacy mode:</b> avoid pasting secrets; use the API PIN lock before sharing your screen.</li>
            <li><b>Workspace trust:</b> review Permissions before enabling auto-approve in unfamiliar projects.</li>
          </ul>
          {prefSaved && <div className="api-hint" style={{color:'#7ee787'}}>Preferences saved.</div>}
        </div>
        </>}

        {activeSection === "permissions" && <>
        <div id="settings-permissions" className="settings-section-heading"><div><span>ACCESS</span><h1>Permissions</h1><p>Control what tools Spyro can use and what needs approval.</p></div></div>
        <div className="api-section">
          <div className="api-section-title">Rules</div>
          <div className="api-hint">
            One rule per line. A rule is a tool name (<code>bash</code>) or a tool with a
            pattern (<code>bash(rm:*)</code>, <code>write_file(src/*)</code>). Deny wins
            over ask, and ask wins over allow.
          </div>
          <label>Deny (always blocked)</label>
          <textarea
            rows={2}
            value={deny}
            onChange={(e) => setDeny(e.target.value)}
            placeholder="bash(rm:*), write_file(/etc/*)"
          />
          <label>Ask (always confirm)</label>
          <textarea
            rows={2}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            placeholder="bash(git push:*), edit_file(**) "
          />
          <label>Allow (never confirm)</label>
          <textarea
            rows={2}
            value={allow}
            onChange={(e) => setAllow(e.target.value)}
            placeholder="read_file, grep, glob"
          />
        </div>
        </>}

        {activeSection === "community" && <>
        <div id="settings-community" className="settings-section-heading"><div><span>COMMUNITY</span><h1>Community</h1><p>Updates, support, and feedback.</p></div></div>
        <div className="api-section">
          <div className="api-section-title">Discord</div>
          <div className="api-hint">
            Join our Discord for updates, support, and to invite friends for extra benefits.
          </div>
          <label>Discord Status</label>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
            <span className="discord-logo"><Icon name="chat" size={24} /></span>
            <div>
              <strong>Spyro Studio Discord</strong>
              <br />
              <small style={{ color: "var(--text-dim)" }}>Get updates, ask questions, share projects</small>
            </div>
          </div>
          <button className="btn-secondary" style={{ width: "100%" }} onClick={() => {
            window.open("https://discord.com/invite/QZQ27rFVn", "_blank", "noopener");
          }}>
            Open Discord <Icon name="arrow" size={15} />
          </button>
          <div className="api-hint" style={{ marginTop: "12px" }}>
            <strong>Invite Friends:</strong> Share <code>https://discord.com/invite/QZQ27rFVn</code> with others.
            When they join, you both get early access to new features and priority support.
          </div>
        </div>
        </>}

        {(activeSection === "api" || activeSection === "permissions" || activeSection === "general") && (
        <div className="modal-actions">
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
          {(activeSection === "api" || activeSection === "permissions") && (
          <button className="btn-primary" onClick={save}>
            {saved ? <>Saved <Icon name="check" size={15} /></> : "Save"}
          </button>
          )}
        </div>
        )}
        </div>
      </main>
    </div>
  );
}
