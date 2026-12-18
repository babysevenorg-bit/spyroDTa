import { DEFAULT_BASE_URLS } from "./config.js";

export interface RemoteModel {
  id: string;
  name?: string;
  context?: number;
  free?: boolean;
  /** Provider-reported or conservative catalog hints; absence means unknown. */
  capabilities?: ModelCapabilities;
}

export interface ModelCapabilities {
  text?: boolean;
  imageInput?: boolean;
  imageGeneration?: boolean;
  videoInput?: boolean;
  videoGeneration?: boolean;
  audio?: boolean;
}

function modelCapabilities(model: any, provider: string, id: string): ModelCapabilities | undefined {
  const architecture = model.architecture || model.capabilities || {};
  const input = architecture.input_modalities || model.input_modalities || [];
  const output = architecture.output_modalities || model.output_modalities || [];
  const inputKinds = new Set(Array.isArray(input) ? input.map((value: unknown) => String(value).toLowerCase()) : []);
  const outputKinds = new Set(Array.isArray(output) ? output.map((value: unknown) => String(value).toLowerCase()) : []);
  const normalized = `${id} ${model.name || ""}`.toLowerCase();
  // NVIDIA's OpenAI-compatible /models response commonly omits modality
  // metadata. Keep this list to documented chat models so the UI can identify
  // models that accept images/video without treating every NIM as a chat LLM.
  const nvidiaVisionChat = provider === "nvidia" && /(?:kimi-k(?:2\.5|3\.1)|cosmos3-nano-reasoner|paligemma|nemotron.*(?:vl|vision)|llama.*vision)/.test(normalized);
  const nvidiaVideoChat = provider === "nvidia" && /(?:kimi-k(?:2\.5|3\.1)|cosmos3-nano-reasoner|paligemma|nemotron-?3\.5.*super.*vl|nemotron.*super.*vl.*3\.5)/.test(normalized);
  const imageGeneration = outputKinds.has("image") || /(?:flux|stable-diffusion|imagegen|imagen|dall-e)/.test(normalized);
  const videoGeneration = outputKinds.has("video") || /(?:video-generation|stable-video|sora|veo|cosmos-predict)/.test(normalized);
  const videoInput = inputKinds.has("video") || nvidiaVideoChat || /(?:video|omni)/.test(normalized) && /(?:vision|vl|omni)/.test(normalized);
  const imageInput = inputKinds.has("image") || nvidiaVisionChat || /(?:vision|vl|llava|pixtral|nemotron.*vl|omni)/.test(normalized);
  const audio = inputKinds.has("audio") || outputKinds.has("audio") || /(?:audio|speech|parakeet|canary)/.test(normalized);
  const text = outputKinds.has("text") || (!imageGeneration && !videoGeneration && provider !== "nvidia") || /(?:nemotron|llama|qwen|deepseek|mistral|gemma|gpt|claude|kimi|phi|cosmos.*reasoner|paligemma)/.test(normalized);
  const result: ModelCapabilities = { text, imageInput, imageGeneration, videoInput, videoGeneration, audio };
  return Object.values(result).some(Boolean) ? result : undefined;
}

interface ListOpts {
  provider: string;
  baseUrl?: string;
  apiKey?: string;
  /** Request timeout in milliseconds (defaults: 15000, Ollama 8000). */
  timeoutMs?: number;
}

function deriveOllamaRoot(baseUrl?: string): string {
  const b = baseUrl || "http://localhost:11434/v1";
  try {
    const u = new URL(b);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "http://localhost:11434";
  }
}

/** Fetch the list of available models from the provider, normalized. */
export async function listModels(opts: ListOpts): Promise<RemoteModel[]> {
  const { provider } = opts;

  if (provider === "ollama") {
    return listOllama(opts);
  }
  if (provider === "anthropic") {
    return listAnthropic(opts);
  }
  // openrouter / openai / openai-compatible → OpenAI /models convention
  return listOpenAICompat(opts);
}

async function listOpenAICompat({ provider, baseUrl, apiKey, timeoutMs }: ListOpts): Promise<RemoteModel[]> {
  const base = (baseUrl || DEFAULT_BASE_URLS[provider] || DEFAULT_BASE_URLS.openai).replace(/\/$/, "");

  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "http://localhost";
    headers["X-Title"] = "Spyro Studio";
  }

  const res = await fetch(`${base.replace(/\/$/, "")}/models`, {
    headers,
    signal: AbortSignal.timeout(timeoutMs ?? 15000),
  });
  if (!res.ok) throw new Error(`${provider} models HTTP ${res.status}`);
  const data = (await res.json()) as any;
  const arr: any[] = data.data || data.models || [];

  return arr
    .map((m) => {
      const id: string = m.id || m.name || "";
      const free =
        id.endsWith(":free") ||
        m.pricing?.prompt === "0" ||
        m.pricing?.prompt === 0 ||
        m.free === true;
      return {
        id,
        name: m.name || id,
        context: m.context_length || m.context || undefined,
        free,
        capabilities: modelCapabilities(m, provider, id),
      };
    })
    .filter((m) => m.id);
}

async function listOllama({ baseUrl, timeoutMs }: ListOpts): Promise<RemoteModel[]> {
  const root = deriveOllamaRoot(baseUrl);
  const res = await fetch(`${root}/api/tags`, { signal: AbortSignal.timeout(timeoutMs ?? 8000) });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = (await res.json()) as any;
  const arr: any[] = data.models || [];
  return arr.map((m) => ({
    id: m.name,
    name: m.name,
    context: m.details?.context_length || undefined,
    free: true,
    capabilities: modelCapabilities(m, "ollama", m.name),
  }));
}

async function listAnthropic({ baseUrl, apiKey, timeoutMs }: ListOpts): Promise<RemoteModel[]> {
  if (!apiKey) throw new Error("Anthropic requires an API key to list models.");
  const base = (baseUrl || "https://api.anthropic.com/v1").replace(/\/$/, "");
  const res = await fetch(`${base}/models`, {
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    signal: AbortSignal.timeout(timeoutMs ?? 15000),
  });
  if (!res.ok) throw new Error(`anthropic models HTTP ${res.status}`);
  const data = (await res.json()) as any;
  const arr: any[] = data.data || [];
  return arr.map((m) => ({
    id: m.id,
    name: m.display_name || m.id,
    free: false,
    capabilities: modelCapabilities(m, "anthropic", m.id),
  }));
}
