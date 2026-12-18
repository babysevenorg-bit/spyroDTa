import type { PermissionRules } from "./infra/permissions.js";
import { emptyRules } from "./infra/permissions.js";
import { loadProjectSettings } from "./infra/settings.js";
import { readFileSync, existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypass";

/** How a mode maps onto the two primitives we actually enforce. */
export function resolvePermissionMode(mode: PermissionMode): {
  autoApprove: boolean;
  planMode: boolean;
} {
  switch (mode) {
    case "acceptEdits":
      return { autoApprove: true, planMode: false };
    case "plan":
      return { autoApprove: false, planMode: true };
    case "bypass":
      return { autoApprove: true, planMode: false };
    case "default":
    default:
      return { autoApprove: false, planMode: false };
  }
}

export type ProviderId =
  | "openrouter"
  | "ollama"
  | "openai"
  | "anthropic"
  | "openai-compatible"
  | "huggingface"
  | "groq"
  | "cerebras"
  | "gemini"
  | "mistral"
  | "nvidia"
  | "together"
  | "deepseek"
  | "xai"
  | "github"
  | "pollinations"
  | "zai"
  | "zhipu"
  | "cohere"
  | "cloudflare"
  | "ovhcloud"
  | "siliconflow"
  | "kilocode";

export interface ModelConfig {
  provider: ProviderId;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  temperature?: number;
  maxTokens?: number;
  /** Optional fallback models/endpoints tried on rate limit or provider error. */
  fallbacks?: Array<Pick<ModelConfig, "provider"|"model"|"apiKey"|"baseUrl"|"headers">>;
}

export interface UserPreferences {
  aiLanguage?: string;
  country?: string;
  uiLanguage?: string;
}

export interface ServerConfig {
  model: ModelConfig;
  autoApprove: boolean;
  /** User preferences (language, region) used to personalize agent replies. */
  preferences?: UserPreferences;
  /** Owner / trademark registration for Spyro Technologies. */
  owner?: {
    name: string;
    trademark: string;
    license?: string;
    tier: "owner" | "standard";
  };
  /** Bearer token used by the n8n Spyro node. */
  spyroIntegrationToken?: string;
  /** Dedicated bearer token for the OpenChatCut local agent integration. */
  spyroOpenChatCutToken?: string;
  /** Local listener port advertised to editor integrations. */
  spyroIntegrationPort?: number;
  /** Whether Spyro's built-in Scrapling web research connector is enabled. */
  scraplingEnabled?: boolean;
  /** Local-only sandbox keys are stored as one-way hashes, never plaintext. */
  sandboxApiKeys?: {
    id: string;
    label: string;
    /** Agent keys may use Spyro tools; Web SDK keys are model-chat only. */
    kind?: "agent" | "web";
    hash: string;
    createdAt: number;
    revokedAt?: number;
    revokedReason?: string;
    tier: "standard" | "growth";
    usageDate: string;
    requestsToday: number;
    overLimitAttempts: number;
    lastUsedAt?: number;
    projectPath?: string;
    reviewDate?: string;
    reviewedAt?: number;
  }[];
  sandboxGlobalUsage?: { date: string; requests: number };
  sandboxGlobalReviewUsage?: { date: string; reviews: number };
  /**
   * Claude-Code-style permission mode. Derives autoApprove + planMode so the
   * existing enforcement paths stay in one place.
   *   default      - ask before running anything
   *   acceptEdits  - auto-apply file edits, still ask before shell commands
   *   plan         - read-only research, propose before acting
   *   bypass       - run everything without asking
   */
  permissionMode?: PermissionMode;
  /**
   * Extra folders the agent may also work in, like Claude Code's `--add-dir`.
   * The primary cwd stays the default for new files; these are for reading and
   * editing alongside it.
   */
  extraDirs?: string[];
  /**
   * How hard the model should think. Maps to the provider's own knob
   * (OpenAI reasoning_effort, Anthropic thinking budget, Ollama think).
   * "auto" leaves it to the provider default.
   */
  reasoningEffort?: "auto" | "low" | "medium" | "high";
  cwd: string;
  port: number;
  /** Extra provider presets the UI can switch between. */
  presets: ModelConfig[];
  /**
   * Per-provider API keys. Stored separately so the user can switch providers
   * and keys freely without one key overwriting or locking another.
   */
  apiKeys: Record<string, string>;
  /** Per-provider base URLs (OpenAI-compatible/OpenRouter/NVIDIA proxies etc). */
  apiBaseUrls?: Record<string, string | undefined>;
  permissions: PermissionRules;
  /**
   * Custom status line (Claude Code parity). The command is run with a JSON
   * payload on stdin; its first stdout line is displayed in the UI.
   */
  statusLine?: { type: "command"; command: string };
}

const CONFIG_DIR = join(homedir(), ".claude-free");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");

/**
 * Absolute path to the Spyro Studio app's own source tree.
 * The agent must NEVER write here — that's what broke it before.
 * This is computed from the compiled server location, not from cwd,
 * so it stays correct no matter where the agent is pointed.
 */
export const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Read the release version from source/package metadata or the portable VERSION file. */
export function getAppVersion(): string {
  if (process.env.SPYRO_APP_VERSION) return process.env.SPYRO_APP_VERSION;
  for (const file of [join(APP_ROOT, "package.json"), join(APP_ROOT, "VERSION")]) {
    if (!existsSync(file)) continue;
    try {
      if (file.endsWith("package.json")) {
        const value = JSON.parse(readFileSync(file, "utf8")).version;
        if (typeof value === "string" && value.trim()) return value.trim().replace(/^v/i, "");
      } else {
        const value = readFileSync(file, "utf8").trim();
        if (value) return value.replace(/^v/i, "");
      }
    } catch {
      // Try the next packaged version source.
    }
  }
  return "unknown";
}

/** Default port for the Spyro Studio server. */
export const DEFAULT_PORT = 8791;
/** The old default, kept so an existing config does not pin the conflict. */
export const LEGACY_DEFAULT_PORT = 8787;

/** The Spyro Technologies trademark, applied across the backend, desktop shell, and UI. */
export const SPYRO_BRAND = "Spyro Technologies";
export const SPYRO_TRADEMARK = "Spyro Technologies";

/** Default owner registration applied to a fresh install. */
export const DEFAULT_OWNER = {
  name: "Spyro Technologies",
  trademark: "Spyro Technologies",
  tier: "owner" as const,
};

/** The agent's dedicated workspace — a plain folder, outside the app. */
export const DEFAULT_WORKSPACE = join(homedir(), "claude-projects");

const LEGACY_NVIDIA_MODEL = "nvidia/llama-3.1-nemotron-ultra-253b-v1";
const CURRENT_NVIDIA_MODEL = "nvidia/nemotron-3-super-120b-a12b";

function normalizeModel(provider: ProviderId, model: string): string {
  return provider === "nvidia" && model === LEGACY_NVIDIA_MODEL
    ? CURRENT_NVIDIA_MODEL
    : model;
}

export const DEFAULT_PRESETS: ModelConfig[] = [
  // --- Free OpenRouter models (no extra signup) ---
  { provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free", baseUrl: "https://openrouter.ai/api/v1" },
  { provider: "openrouter", model: "qwen/qwen3-coder:free", baseUrl: "https://openrouter.ai/api/v1" },
  { provider: "openrouter", model: "deepseek/deepseek-chat-v3-0324:free", baseUrl: "https://openrouter.ai/api/v1" },
  { provider: "openrouter", model: "z-ai/glm-4.5-air:free", baseUrl: "https://openrouter.ai/api/v1" },
  { provider: "openrouter", model: "anthropic/claude-3.5-sonnet", baseUrl: "https://openrouter.ai/api/v1" },

  // --- Other free tiers (bring your own free key) ---
  {
    provider: "huggingface",
    model: "meta-llama/Llama-3.1-8B-Instruct",
    baseUrl: "https://router.huggingface.co/v1",
  },
  {
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    baseUrl: "https://api.groq.com/openai/v1",
  },
  { provider: "cerebras", model: "llama-3.3-70b", baseUrl: "https://api.cerebras.ai/v1" },
  {
    provider: "gemini",
    model: "gemini-2.0-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  { provider: "mistral", model: "mistral-small-latest", baseUrl: "https://api.mistral.ai/v1" },
  {
    provider: "nvidia",
    model: CURRENT_NVIDIA_MODEL,
    baseUrl: "https://integrate.api.nvidia.com/v1",
  },
  { provider: "together", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo", baseUrl: "https://api.together.xyz/v1" },
  { provider: "github", model: "openai/gpt-4o-mini", baseUrl: "https://models.github.ai/inference" },
  { provider: "deepseek", model: "deepseek-chat", baseUrl: "https://api.deepseek.com/v1" },
  { provider: "xai", model: "grok-2-latest", baseUrl: "https://api.x.ai/v1" },
  { provider: "pollinations", model: "openai", baseUrl: "https://gen.pollinations.ai/v1" },
  { provider: "zai", model: "glm-4.7-flash", baseUrl: "https://api.z.ai/api/paas/v4" },
  { provider: "zhipu", model: "glm-4.7-flash", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  { provider: "cohere", model: "command-r7b-12-2024", baseUrl: "https://api.cohere.ai/compatibility/v1" },
  { provider: "ovhcloud", model: "Olala-v1.0-mini-7A1B", baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1" },
  { provider: "siliconflow", model: "Qwen/Qwen2.5-7B-Instruct", baseUrl: "https://api.siliconflow.cn/v1" },
  { provider: "kilocode", model: "kilo-auto/free", baseUrl: "https://api.kilo.ai/api/gateway" },
  { provider: "cloudflare", model: "@cf/meta/llama-3.1-8b-instruct", baseUrl: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1" },

  // --- Local ---
  { provider: "ollama", model: "qwen2.5-coder:7b", baseUrl: "http://localhost:11434/v1" },
  { provider: "ollama", model: "qwen2.5-coder:1.5b", baseUrl: "http://localhost:11434/v1" },
  { provider: "openai", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" },
  {
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    baseUrl: "https://api.anthropic.com/v1",
  },
];

export const DEFAULT_BASE_URLS: Record<string, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://localhost:11434/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  "openai-compatible": "http://localhost:8000/v1",
  // Free-tier / OpenAI-compatible providers (verified reachable).
  huggingface: "https://router.huggingface.co/v1",
  groq: "https://api.groq.com/openai/v1",
  cerebras: "https://api.cerebras.ai/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  mistral: "https://api.mistral.ai/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  together: "https://api.together.xyz/v1",
  deepseek: "https://api.deepseek.com/v1",
  xai: "https://api.x.ai/v1",
  github: "https://models.github.ai/inference",
  pollinations: "https://gen.pollinations.ai/v1",
  zai: "https://api.z.ai/api/paas/v4",
  zhipu: "https://open.bigmodel.cn/api/paas/v4",
  cohere: "https://api.cohere.ai/compatibility/v1",
  cloudflare: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1",
  ovhcloud: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
  siliconflow: "https://api.siliconflow.cn/v1",
  kilocode: "https://api.kilo.ai/api/gateway",
};

/** Providers that offer a usable free tier, with how to get a key. */
export const FREE_PROVIDER_INFO: Record<string, { label: string; freeTier: string; keyUrl: string }> = {
  huggingface: { label: "Hugging Face", freeTier: "Free credits on a free account", keyUrl: "https://huggingface.co/settings/tokens" },
  groq: { label: "Groq", freeTier: "Free tier, very fast", keyUrl: "https://console.groq.com/keys" },
  cerebras: { label: "Cerebras", freeTier: "Free tier, fast", keyUrl: "https://cloud.cerebras.ai" },
  gemini: { label: "Google Gemini", freeTier: "Free tier via AI Studio", keyUrl: "https://aistudio.google.com/apikey" },
  mistral: { label: "Mistral", freeTier: "Free tier (small models)", keyUrl: "https://console.mistral.ai/api-keys" },
  nvidia: { label: "NVIDIA NIM", freeTier: "Free developer credits", keyUrl: "https://build.nvidia.com" },
  together: { label: "Together AI", freeTier: "Free trial credits", keyUrl: "https://api.together.ai/settings/api-keys" },
  github: { label: "GitHub Models", freeTier: "Free with a GitHub token", keyUrl: "https://github.com/settings/tokens" },
  deepseek: { label: "DeepSeek", freeTier: "Very low cost", keyUrl: "https://platform.deepseek.com/api_keys" },
  xai: { label: "xAI", freeTier: "Paid", keyUrl: "https://console.x.ai" },
  openrouter: { label: "OpenRouter", freeTier: "Free models (50/day)", keyUrl: "https://openrouter.ai/keys" },
  pollinations: { label: "Pollinations AI", freeTier: "Quest credits / free key (balance-based)", keyUrl: "https://enter.pollinations.ai" },
  zai: { label: "Z.AI (GLM)", freeTier: "Free GLM Flash models / paid flagships", keyUrl: "https://z.ai/manage-apikey/apikey-list" },
  zhipu: { label: "GLM / Zhipu", freeTier: "Free Flash models / paid API", keyUrl: "https://open.bigmodel.cn/usercenter/apikeys" },
  cohere: { label: "Cohere", freeTier: "Free trial key (no credit card)", keyUrl: "https://dashboard.cohere.com/api-keys" },
  cloudflare: { label: "Cloudflare Workers AI", freeTier: "Free daily quota (no credit card); needs account ID + API token", keyUrl: "https://dash.cloudflare.com/profile/api-tokens" },
  ovhcloud: { label: "OVHcloud AI Endpoints", freeTier: "Free anonymous tier (no key/signup, rate-limited)", keyUrl: "https://endpoints.ai.cloud.ovh.net/" },
  siliconflow: { label: "SiliconFlow", freeTier: "Free models (no credit card; verification may be required)", keyUrl: "https://cloud.siliconflow.com/account/ak" },
  kilocode: { label: "Kilo Code", freeTier: "Free models (no credit card, no key required)", keyUrl: "https://kilo.ai" },
};

/**
 * Env var names that can supply a default key for each provider.
 * These are only defaults — a key saved from the UI always wins, so the
 * user is never locked to whichever key happens to be exported.
 */
const PROVIDER_ENV_KEYS: Record<string, string[]> = {
  openrouter: ["OPENROUTER_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  huggingface: ["HF_TOKEN", "HUGGINGFACE_API_KEY", "HUGGINGFACEHUB_API_TOKEN"],
  groq: ["GROQ_API_KEY"],
  cerebras: ["CEREBRAS_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  nvidia: ["NVIDIA_API_KEY"],
  together: ["TOGETHER_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  xai: ["XAI_API_KEY"],
  github: ["GITHUB_TOKEN"],
  ollama: [],
  "openai-compatible": [],
  pollinations: ["POLLINATIONS_API_KEY"],
  zai: ["ZAI_API_KEY", "ZHIPU_API_KEY"],
  zhipu: ["ZHIPU_API_KEY", "BIGMODEL_API_KEY"],
  cohere: ["COHERE_API_KEY"],
  cloudflare: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_KEY"],
  ovhcloud: ["OVHCLOUD_API_KEY"],
  siliconflow: ["SILICONFLOW_API_KEY"],
  kilocode: ["KILOCODE_API_KEY", "KILO_API_KEY"],
};

function envKeyFor(provider: string): string | undefined {
  for (const name of PROVIDER_ENV_KEYS[provider] || []) {
    if (process.env[name]) return process.env[name];
  }
  return undefined;
}

/** All provider keys, with env defaults filled in and saved keys taking precedence. */
export function resolveApiKeys(file: Partial<ServerConfig>): Record<string, string> {
  const apiKeys: Record<string, string> = {};
  for (const p of Object.keys(DEFAULT_BASE_URLS)) {
    const k = envKeyFor(p);
    if (k) apiKeys[p] = k;
  }
  // A generic API_KEY applies to the active provider only.
  const active = file.model?.provider;
  if (process.env.API_KEY && active) apiKeys[active] = process.env.API_KEY;
  // Migrate a legacy single stored key into the per-provider map.
  if (file.model?.apiKey && file.model.provider) {
    apiKeys[file.model.provider] = file.model.apiKey;
  }
  // Keys saved from the UI always win.
  for (const [p, k] of Object.entries(file.apiKeys || {})) {
    if (typeof k === "string") apiKeys[p] = k;
  }
  return apiKeys;
}

export function readConfigFile(): Partial<ServerConfig> {
  if (!existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return {};
  }
}

export function writeConfigFile(cfg: Partial<ServerConfig>): void {
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true });
  const merged = { ...readConfigFile(), ...cfg };
  writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), { mode: 0o600 });
  chmodSync(CONFIG_PATH, 0o600);
}

export function loadConfig(): ServerConfig {
  const file = readConfigFile();
  const cwd0 = process.env.CLAUDE_FREE_CWD || file.cwd || DEFAULT_WORKSPACE;
  const settings = loadProjectSettings(cwd0);

  const provider = (process.env.PROVIDER as ModelConfig["provider"]) ||
    file.model?.provider ||
    "openrouter";
  const model = normalizeModel(
    provider,
    process.env.MODEL || settings.model || file.model?.model || DEFAULT_PRESETS[0].model,
  );
  const presets = file.presets?.length ? file.presets : DEFAULT_PRESETS;

  // Per-provider keys: env defaults, then UI-saved keys (which always win).
  const apiKeys = resolveApiKeys(file);
  const apiKey = apiKeys[provider] ?? file.model?.apiKey;
  const baseUrl = process.env.BASE_URL || file.model?.baseUrl ||
    DEFAULT_BASE_URLS[provider];

  const modelCfg: ModelConfig = {
    provider,
    model,
    apiKey,
    baseUrl,
    temperature: file.model?.temperature ?? settings.temperature ?? 0,
    maxTokens: file.model?.maxTokens ?? settings.maxTokens ?? 8192,
    headers: file.model?.headers,
  };

  // The agent's working folder must be a real workspace, NOT the app's own source.
  // Fall back to the default workspace if none is set or if it's set to the app root.
  let cwd = process.env.CLAUDE_FREE_CWD || file.cwd || DEFAULT_WORKSPACE;
  if (resolve(cwd) === APP_ROOT) {
    cwd = DEFAULT_WORKSPACE;
  }
  // Create the workspace on first run so it's always usable.
  try {
    if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true });
  } catch {
    // ignore — non-fatal
  }

  const apiBaseUrls = (file as any).apiBaseUrls && typeof (file as any).apiBaseUrls === 'object' ? (file as any).apiBaseUrls : {};
  // ensure current provider baseUrl is available
  if (modelCfg.baseUrl) apiBaseUrls[provider] = modelCfg.baseUrl;
  return {
    model: modelCfg,
    autoApprove: file.autoApprove ?? settings.autoApprove ?? true,
    preferences: file.preferences && typeof file.preferences === "object" ? {
      aiLanguage: typeof file.preferences.aiLanguage === "string" ? file.preferences.aiLanguage : undefined,
      country: typeof file.preferences.country === "string" ? file.preferences.country : undefined,
      uiLanguage: typeof file.preferences.uiLanguage === "string" ? file.preferences.uiLanguage : undefined,
    } : undefined,
    reasoningEffort: file.reasoningEffort ?? "auto",
    extraDirs: Array.isArray(file.extraDirs) ? file.extraDirs.filter((d) => typeof d === "string") : [],
    permissionMode: file.permissionMode ?? ((file.autoApprove ?? settings.autoApprove) === false ? "default" : "bypass"),
    owner: file.owner || DEFAULT_OWNER,
    cwd,
    // 8787 is Turbopack's default, so any Next.js 16 project the user runs
    // fails with EADDRINUSE. Our own port stays out of the way.
    port: Number(
      process.env.PORT ||
        // A saved 8787 was just the old default, not a deliberate choice.
        (file.port && file.port !== LEGACY_DEFAULT_PORT ? file.port : DEFAULT_PORT),
    ),
    presets: presets.map((preset) => ({
      ...preset,
      model: normalizeModel(preset.provider, preset.model),
    })),
    apiKeys,
    apiBaseUrls,
    permissions: file.permissions || settings.permissions || emptyRules(),
  };
}

export function saveModelConfig(cfg: ModelConfig, apiKeys?: Record<string, string>, apiBaseUrls?: Record<string, string | undefined>): void {
  // Persist the full per-provider key map so switching providers never
  // drops another provider's saved key. Falls back to merging the file.
  let keys: Record<string, string>;
  const file = readConfigFile();
  if (apiKeys) {
    keys = { ...apiKeys };
    if (cfg.apiKey) keys[cfg.provider] = cfg.apiKey;
    else delete keys[cfg.provider];
  } else {
    keys = { ...(file.apiKeys || {}) };
    if (cfg.apiKey) keys[cfg.provider] = cfg.apiKey;
    else delete keys[cfg.provider];
  }
  const baseUrls = { ...(((file as any).apiBaseUrls as any) || {}), ...(apiBaseUrls || {}) };
  if (cfg.baseUrl) baseUrls[cfg.provider] = cfg.baseUrl;
  writeConfigFile({ model: cfg, apiKeys: keys, apiBaseUrls: baseUrls } as any);
}

export { CONFIG_PATH };
