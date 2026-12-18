import { useEffect, useRef, useState } from "react";
import { modelUseGuide } from "./model-guide";
import { isModelActivated, setModelActivated } from "../activatedModels";

interface RemoteModel {
  id: string;
  name?: string;
  context?: number;
  free?: boolean;
  capabilities?: { text?: boolean; imageInput?: boolean; imageGeneration?: boolean; videoInput?: boolean; videoGeneration?: boolean; audio?: boolean };
}

type ModelCategory = "all" | "text" | "photo" | "video" | "image-generation" | "video-generation" | "audio";
const MODEL_CATEGORIES: Array<{ id: ModelCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "text", label: "Chat" },
  { id: "photo", label: "Photo input" },
  { id: "video", label: "Video input" },
  { id: "image-generation", label: "Image generation" },
  { id: "video-generation", label: "Video generation" },
  { id: "audio", label: "Audio" },
];

function matchesCategory(model: RemoteModel, category: ModelCategory): boolean {
  const caps = model.capabilities || {};
  switch (category) {
    case "text": return caps.text !== false && !caps.imageGeneration && !caps.videoGeneration;
    case "photo": return Boolean(caps.imageInput);
    case "video": return Boolean(caps.videoInput);
    case "image-generation": return Boolean(caps.imageGeneration);
    case "video-generation": return Boolean(caps.videoGeneration);
    case "audio": return Boolean(caps.audio);
    default: return true;
  }
}

/**
 * Sensible starting model per provider. OpenRouter alone lists hundreds of
 * models, so without a recommendation people just stare at the list.
 */
const RECOMMENDED: Record<string, string[]> = {
  openrouter: ["qwen/qwen3-coder:free", "z-ai/glm-4.5-air:free", "deepseek/deepseek-chat-v3-0324:free"],
  huggingface: ["meta-llama/Llama-3.1-8B-Instruct"],
  groq: ["llama-3.3-70b-versatile"],
  gemini: ["gemini-2.0-flash"],
  cerebras: ["llama-3.3-70b"],
  mistral: ["mistral-small-latest"],
  nvidia: ["nvidia/nemotron-3-super-120b-a12b"],
  together: ["meta-llama/Llama-3.3-70B-Instruct-Turbo"],
  github: ["openai/gpt-4o-mini"],
  deepseek: ["deepseek-chat"],
  xai: ["grok-2-latest"],
  openai: ["gpt-4o-mini"],
  anthropic: ["claude-sonnet-4-5"],
  ollama: ["qwen2.5-coder", "llama3.2"],
  "openai-compatible": [],
};

const HINTS: Record<string, string> = {
  openrouter: "One key reaches 300+ models. Free ones are marked “free”.",
  huggingface: "Free credits on a free account.",
  groq: "Free tier, very fast inference.",
  gemini: "Generous free tier.",
  cerebras: "Free developer credits.",
  mistral: "Free tier on the smaller models.",
  nvidia: "Free credits for open models.",
  together: "Low cost, strong coding models.",
  github: "Works with GitHub Copilot subscriptions.",
};

export function ModelBrowser({
  value,
  onChange,
  provider,
  baseUrl,
  apiKey,
}: {
  value: string;
  onChange: (v: string) => void;
  provider: string;
  baseUrl: string;
  apiKey: string;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<RemoteModel[]>([]);
  const [query, setQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(provider === "openrouter");
  const [category, setCategory] = useState<ModelCategory>("all");
  const [, setActivationVersion] = useState(0);
  const lastFetch = useRef("");

  const suggestion = RECOMMENDED[provider]?.[0] || "";
  const hint = HINTS[provider];

  const fetchModels = async (auto = false) => {
    setOpen(true);
    const sig = `${provider}|${baseUrl}|${apiKey ? "key" : ""}`;
    if (auto && lastFetch.current === sig) return;
    lastFetch.current = sig;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ provider, baseUrl, apiKey });
      const res = await fetch(`/api/models?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const list: RemoteModel[] = data.models || [];
      setModels(list);
      // Nothing chosen yet (or the current one isn't available) → use the
      // recommended model so the app is usable immediately.
      if (list.length) {
        const ids = new Set(list.map((m) => m.id));
        const want = suggestion && ids.has(suggestion)
          ? suggestion
          : (RECOMMENDED[provider] || []).find((r) => ids.has(r));
        if (want && (!value || !ids.has(value))) onChange(want);
      }
    } catch (err: any) {
      if (!auto) setError(err.message || "Failed to load models");
      setModels([]);
    } finally {
      setLoading(false);
    }
  };

  // Once a key is present, load the provider's models automatically so the
  // list is ready before the user asks for it.
  useEffect(() => {
    if (apiKey || provider === "ollama" || provider === "openai-compatible") {
      const t = setTimeout(() => fetchModels(true), 400);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, baseUrl, apiKey]);

  useEffect(() => {
    setFreeOnly(provider === "openrouter");
    lastFetch.current = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  const filtered = models.filter((m) => {
    if (freeOnly && !m.free) return false;
    if (!matchesCategory(m, category)) return false;
    const q = query.toLowerCase();
    if (!q) return true;
    return m.id.toLowerCase().includes(q) || (m.name || "").toLowerCase().includes(q);
  });

  return (
    <div className="mb-wrap">
      <label>
        Model
        <button className="btn-browse" onClick={() => (open ? setOpen(false) : fetchModels(false))}>
          {open ? "Close" : loading ? "Loading…" : "Browse models"}
        </button>
      </label>

      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={suggestion || "model id, e.g. qwen/qwen3-coder:free"}
      />

      {!value && suggestion && (
        <div className="mb-hint">
          {hint ? hint + " " : ""}
          Suggested: <button className="mb-suggest" onClick={() => onChange(suggestion)}>{suggestion}</button>
        </div>
      )}
      {value && <div className="model-use-hint"><strong>{modelUseGuide(provider, value).label}</strong> · {modelUseGuide(provider, value).detail}</div>}
      <div className="model-guide-legend">Quick tasks · Everyday work · Coding · Deep work / research</div>

      {open && (
        <div className="model-panel">
          <div className="model-panel-controls">
            <div className="model-search-wrap">
              <svg className="model-search-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
              <input
                className="model-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models by name or ID…"
              />
              {query && <button type="button" className="model-search-clear" onClick={() => setQuery("")} aria-label="Clear search">×</button>}
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => setFreeOnly(e.target.checked)}
              />
              <span>Free only</span>
            </label>
          </div>
          <div className="model-category-filters" role="group" aria-label="Filter models by capability">
            {MODEL_CATEGORIES.map((item) => (
              <button
                type="button"
                key={item.id}
                className={category === item.id ? "active" : ""}
                aria-pressed={category === item.id}
                onClick={() => setCategory(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {loading && <div className="model-status">Loading models…</div>}
          {error && <div className="model-status model-error">{error}</div>}
          {!loading && !error && filtered.length === 0 && (
            <div className="model-status">
              {models.length === 0
                ? "No models returned. Check the API key and base URL."
                : "No matches."}
            </div>
          )}

          <ul className="model-list">
            {filtered.map((m) => {
              const rec = RECOMMENDED[provider]?.includes(m.id);
              const use = modelUseGuide(provider, m.id);
              const brand = (m.id.split("/")[0] || m.name || m.id).trim();
              const letter = brand.charAt(0).toUpperCase();
              const providerIconSlug: Record<string, string> = { openrouter: "openrouter", huggingface: "huggingface", groq: "groq", cerebras: "cerebras", gemini: "googlegemini", mistral: "mistralai", nvidia: "nvidia", together: "togetherdotai", github: "github", ollama: "ollama", anthropic: "anthropic", openai: "openai", deepseek: "deepseek", xai: "x", "openai-compatible": "openai" };
              const pslug = providerIconSlug[provider];
              const iconUrl = pslug ? `https://cdn.simpleicons.org/${pslug}/${m.id === value ? "D97757" : "A3A09A"}` : "";
              return (
                <li
                  key={m.id}
                  className={`model-item ${m.id === value ? "selected" : ""}`}
                >
                  <span className="model-item-icon" aria-hidden="true">
                    {iconUrl ? <img src={iconUrl} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; e.currentTarget.parentElement?.setAttribute("data-fallback", letter); }} /> : letter}
                  </span>
                  <span className="model-id">
                    {rec && <span className="rec-badge">recommended</span>}
                    <span className="use-badge">{use.label}</span>
                    <span className="model-name">{m.name || m.id}</span>
                    {m.name && m.name !== m.id && <span className="model-id-sub">{m.id}</span>}
                  </span>
                  <span className="model-meta">
                    {m.capabilities?.imageInput && <span className="ctx-badge">vision</span>}
                    {m.capabilities?.imageGeneration && <span className="ctx-badge">image gen</span>}
                    {m.capabilities?.videoInput && <span className="ctx-badge">video input</span>}
                    {m.capabilities?.videoGeneration && <span className="ctx-badge">video gen</span>}
                    {m.capabilities?.audio && <span className="ctx-badge">audio</span>}
                    {m.free && <span className="free-badge">free</span>}
                    {m.context && <span className="ctx-badge">{(m.context / 1000).toFixed(0)}k</span>}
                    <button type="button" className={`model-activate ${isModelActivated(provider, m.id) ? "activated" : ""}`} aria-pressed={isModelActivated(provider, m.id)} onClick={() => { setModelActivated(provider, m.id, !isModelActivated(provider, m.id)); setActivationVersion((v) => v + 1); }}>
                      {isModelActivated(provider, m.id) ? "Activated ✓" : "Activate"}
                    </button>
                    <button type="button" className="model-use" onClick={() => { onChange(m.id); setOpen(false); }} title="Set as the default chat model">Use for chat</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {open && !loading && models.length > 0 && (
        <div className="model-count">{filtered.length} of {models.length} models</div>
      )}
    </div>
  );
}
