import type { Provider } from "../types.js";
import type { ModelConfig } from "../config.js";
import { DEFAULT_BASE_URLS } from "../config.js";
import { OpenAICompatibleProvider } from "./openai.js";
import { AnthropicProvider } from "./anthropic.js";
import { FallbackProvider } from "./fallback.js";

function createSingleProvider(
  cfg: ModelConfig,
  reasoningEffort: "auto" | "low" | "medium" | "high" = "auto",
): Provider {
  if (cfg.provider === "anthropic") {
    if (!cfg.apiKey) throw new Error("Anthropic requires an API key.");
    return new AnthropicProvider({
      model: cfg.model,
      baseUrl: cfg.baseUrl || "https://api.anthropic.com/v1",
      apiKey: cfg.apiKey,
    });
  }

  // Every other provider speaks the OpenAI chat-completions protocol, so we
  // only need to resolve the right base URL for the chosen provider id.
  const baseUrl =
    cfg.baseUrl ||
    DEFAULT_BASE_URLS[cfg.provider] ||
    DEFAULT_BASE_URLS["openai-compatible"] ||
    "http://localhost:8000/v1";

  return new OpenAICompatibleProvider({
    name: cfg.provider,
    model: cfg.model,
    reasoningEffort,
    baseUrl,
    apiKey: cfg.apiKey,
    headers: cfg.headers,
  });
}

export function createProvider(
  cfg: ModelConfig,
  reasoningEffort: "auto" | "low" | "medium" | "high" = "auto",
): Provider {
  const primary = createSingleProvider(cfg, reasoningEffort);
  const fallbacks = (cfg.fallbacks || []).filter(Boolean);
  if (!fallbacks.length) return primary;
  const providers = [primary, ...fallbacks.map((f) => createSingleProvider({ ...cfg, ...f } as ModelConfig, reasoningEffort))];
  return new FallbackProvider(providers);
}

export { OpenAICompatibleProvider, AnthropicProvider, FallbackProvider };