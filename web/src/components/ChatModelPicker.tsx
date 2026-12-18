import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelConfig } from "../types";
import { getActivatedModels, isModelActivated } from "../activatedModels";

interface ModelOption { id: string; name?: string; free?: boolean; capabilities?: { text?: boolean; imageInput?: boolean; imageGeneration?: boolean; videoInput?: boolean; videoGeneration?: boolean; audio?: boolean } }
type ChatModelCategory = "all" | "photo" | "video";
const PROVIDER_LABELS: Record<string, string> = {
  openrouter: "OpenRouter", nvidia: "NVIDIA NIM", openai: "OpenAI", anthropic: "Anthropic",
  huggingface: "Hugging Face", groq: "Groq", cerebras: "Cerebras", gemini: "Google Gemini",
  mistral: "Mistral", together: "Together AI", github: "GitHub Models", deepseek: "DeepSeek",
  xai: "xAI", ollama: "Ollama · local", "openai-compatible": "OpenAI compatible",
};

export function ChatModelPicker({
  model,
  providers,
  apiKeys,
  presets,
  onSelect,
  onSettings,
  disabled = false,
}: {
  model: ModelConfig;
  providers: Record<string, string>;
  apiKeys: Record<string, string>;
  presets: ModelConfig[];
  onSelect: (next: ModelConfig) => void;
  onSettings: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState(model.provider);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ChatModelCategory>("all");
  const [activatedModels, setActivatedModels] = useState(() => getActivatedModels());
  const rootRef = useRef<HTMLDivElement>(null);
  const cache = useRef<Record<string, ModelOption[]>>({});
  const providerIds = useMemo(() => {
    const ids = Object.keys(providers);
    const configured = ids.filter((id) => Boolean(apiKeys[id]) || id === model.provider);
    return configured.length ? configured : [model.provider];
  }, [providers, apiKeys, model.provider]);

  useEffect(() => {
    if (!open) return;
    setActivatedModels(getActivatedModels());
    let cancelled = false;
    const presetModels = presets.filter((item) => item.provider === provider).map((item) => ({ id: item.model }));
    const activeModel = model.provider === provider ? [{ id: model.model }] : [];
    const fallback = [...activeModel, ...presetModels];
    if (cache.current[provider]) setModels(cache.current[provider]);
    else setModels(fallback);
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ provider });
    if (provider === model.provider && model.baseUrl) params.set("baseUrl", model.baseUrl);
    void fetch(`/api/models?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not load ${PROVIDER_LABELS[provider] || provider} models.`);
        if (cancelled) return;
        const available = Array.isArray(data.models) ? data.models as ModelOption[] : [];
        const combined = [...available, ...fallback];
        const unique = [...new Map(combined.filter((item) => item.id).map((item) => [item.id, item])).values()];
        cache.current[provider] = unique;
        setModels(unique);
        if (!available.length) setError("Showing saved model options. Open Settings to connect a provider or refresh its model list.");
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setModels(fallback);
        setError(reason instanceof Error ? reason.message : "Could not load provider models.");
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  // Refresh provider catalogs whenever the panel opens or the chosen provider changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, provider, model.provider, model.model, model.baseUrl, presets]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const filtered = models.filter((item) => {
    if (!(provider === model.provider && item.id === model.model) && !activatedModels.some((active) => active.provider === provider && active.model === item.id)) return false;
    if (item.capabilities?.text === false || item.capabilities?.imageGeneration || item.capabilities?.videoGeneration) return false;
    if (category === "photo" && !item.capabilities?.imageInput) return false;
    if (category === "video" && !item.capabilities?.videoInput) return false;
    return `${item.id} ${item.name || ""}`.toLowerCase().includes(query.trim().toLowerCase());
  });
  const chooseModel = (item: ModelOption) => {
    const baseUrl = provider === model.provider ? model.baseUrl || providers[provider] : providers[provider];
    const apiKey = apiKeys[provider] || (provider === model.provider ? model.apiKey : "") || "";
    onSelect({ provider, model: item.id, baseUrl, apiKey });
    setOpen(false);
  };

  return (
    <div className="chat-model-picker" ref={rootRef}>
      <button type="button" className="composer-chip chat-model-trigger" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => { setProvider(model.provider); setOpen((value) => !value); }} title={`Change model · ${PROVIDER_LABELS[model.provider] || model.provider} · ${model.model}`}>
        <span className="chat-model-provider">{PROVIDER_LABELS[model.provider] || model.provider}</span><span className="chat-model-name">{model.model}</span><span aria-hidden="true">⌄</span>
      </button>
      {open && <div className="chat-model-menu" role="dialog" aria-label="Choose provider and model">
        <div className="chat-model-menu-head"><div><strong>Choose a model</strong><small>Switch provider or model for this chat</small></div><button type="button" onClick={onSettings}>Settings</button></div>
        <input aria-label="Search models" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search models…" autoFocus />
        <div className="chat-model-categories" role="group" aria-label="Filter chat models by media input">
          {([ ["all", "All chat models"], ["photo", "Photo input"], ["video", "Video input"] ] as const).map(([id, label]) => <button type="button" key={id} className={category === id ? "active" : ""} aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>)}
        </div>
        <div className="chat-model-browser">
          <nav className="chat-model-providers" aria-label="Configured providers">
            {providerIds.map((id) => <button type="button" key={id} className={provider === id ? "active" : ""} aria-pressed={provider === id} onClick={() => { setProvider(id); setQuery(""); }}>
              <span>{PROVIDER_LABELS[id] || id}</span>{id === model.provider && <small>current</small>}
            </button>)}
            {!providerIds.length && <div className="chat-model-message">Add a provider key in Settings to browse its models.</div>}
          </nav>
          <div className="chat-model-options" role="listbox" aria-label={`${PROVIDER_LABELS[provider] || provider} models`}>
            <div className="chat-model-provider-heading">{PROVIDER_LABELS[provider] || provider}{loading ? " · Loading…" : ""}{activatedModels.some((active) => active.provider === provider) ? " · Activated models" : ""}</div>
            {error && <div className="chat-model-message">{error}</div>}
            {filtered.map((item) => <button type="button" role="option" aria-selected={provider === model.provider && item.id === model.model} key={item.id} onClick={() => chooseModel(item)} title={item.name || item.id}>
              <span>{item.name || item.id}{item.free && <small className="chat-model-free">FREE</small>}{item.capabilities?.imageInput && <small className="chat-model-free">PHOTO</small>}{item.capabilities?.videoInput && <small className="chat-model-free">VIDEO</small>}{isModelActivated(provider, item.id) && <small className="chat-model-activated">ACTIVATED</small>}</span>{provider === model.provider && item.id === model.model && <span aria-hidden="true">✓</span>}
            </button>)}
            {!loading && !filtered.length && !error && <div className="chat-model-message">No models found for this provider.</div>}
          </div>
        </div>
      </div>}
    </div>
  );
}
