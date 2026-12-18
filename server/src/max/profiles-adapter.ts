import type { IncomingMessage, ServerResponse } from "node:http";

const DEFAULT_PROVIDER_BASE_URLS: Record<string,string> = {
  openrouter: "https://openrouter.ai/api/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  pollinations: "https://gen.pollinations.ai/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
};
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

function patchSpyroConfig(patch: { apiKeys?: Record<string,string>, apiBaseUrls?: Record<string,string|undefined>, model?: any }) {
  try {
    const configPath = join(homedir(), ".claude-free", "config.json");
    const cfg = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
    if (patch.apiKeys) cfg.apiKeys = { ...(cfg.apiKeys || {}), ...patch.apiKeys };
    if (patch.apiBaseUrls) cfg.apiBaseUrls = { ...(cfg.apiBaseUrls || {}), ...patch.apiBaseUrls };
    if (patch.model) cfg.model = { ...(cfg.model || {}), ...patch.model };
    mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
    const tmp = configPath + ".tmp";
    writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    renameSync(tmp, configPath);
  } catch { /* best effort */ }
}

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
};

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

type Store = { connections: any[]; profiles: Record<string, any>; metaProfiles: Record<string, any>; activeProfile?: string; activeMetaProfile?: string };
const file = join(homedir(), ".claude-free", "max-profiles.json");
function load(): Store {
  try { return { connections: [], profiles: {}, metaProfiles: {}, ...JSON.parse(readFileSync(file, "utf8")) }; } catch { return { connections: [], profiles: {}, metaProfiles: {} }; }
}
function save(store: Store) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}
const id = () => Math.random().toString(36).slice(2, 10);

/** Minimal local profile/provider-connection endpoints for Max onboarding/UI. */
export async function handleMaxProfilesHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  config?: any,
): Promise<boolean> {
  const method = (req.method || "GET").toUpperCase();
  const store = load();

  if (path === "/api/llm/provider-connections") {
    if (method === "GET") return json(res, 200, store.connections.map((c:any)=>({ ...c, api_key: undefined }))), true;
    if (method === "POST") {
      const b = await body(req);
      const now = Date.now() / 1000;
      const conn = { id: id(), display_name: b.display_name || b.provider || "Provider", provider: b.provider || "openai", base_url: b.base_url ?? null, created_at: now, updated_at: now, api_key_set: !!b.api_key, api_key: typeof b.api_key === 'string' ? b.api_key : '' };
      store.connections.push(conn); save(store);
      const provider = String(conn.provider || '').trim();
      if (provider && conn.api_key) patchSpyroConfig({ apiKeys: { [provider]: conn.api_key }, apiBaseUrls: conn.base_url ? { [provider]: String(conn.base_url) } : undefined });
      if (config && provider) {
        config.apiKeys = { ...(config.apiKeys||{}), ...(conn.api_key ? { [provider]: conn.api_key } : {}) };
        config.apiBaseUrls = { ...(config.apiBaseUrls||{}), ...(conn.base_url ? { [provider]: String(conn.base_url) } : {}) };
      }
      return json(res, 200, { ...conn, api_key: undefined }), true;
    }
  }
  const connMatch = path.match(/^\/api\/llm\/provider-connections\/([^/]+)$/);
  if (connMatch) {
    const connId = decodeURIComponent(connMatch[1]);
    const idx = store.connections.findIndex((c) => c.id === connId);
    if (method === "PATCH") {
      if (idx < 0) return json(res, 404, { detail: "Not found" }), true;
      const b = await body(req);
      store.connections[idx] = { ...store.connections[idx], ...b, api_key: b.api_key ? b.api_key : store.connections[idx].api_key, api_key_set: b.api_key ? true : store.connections[idx].api_key_set, updated_at: Date.now()/1000 };
      save(store);
      const provider = String(store.connections[idx].provider || '').trim();
      const key = typeof store.connections[idx].api_key === 'string' ? store.connections[idx].api_key : '';
      const base = store.connections[idx].base_url;
      if (provider && (key || base)) patchSpyroConfig({ apiKeys: key ? { [provider]: key } : undefined, apiBaseUrls: base ? { [provider]: String(base) } : undefined });
      if (config && provider) {
        config.apiKeys = { ...(config.apiKeys||{}), ...(key ? { [provider]: key } : {}) };
        config.apiBaseUrls = { ...(config.apiBaseUrls||{}), ...(base ? { [provider]: String(base) } : {}) };
      }
      return json(res, 200, { ...store.connections[idx], api_key: undefined }), true;
    }
    if (method === "DELETE") {
      if (idx < 0) return json(res, 404, { detail: "Not found" }), true;
      const [removed] = store.connections.splice(idx,1); save(store); return json(res, 200, removed), true;
    }
  }

  if (path === "/api/profiles") {
    if (method === "GET") {
      const names = Object.keys(store.profiles);
      // Provide a default Spyro profile so Max sees LLM as configured (uses Studio/Spyro model).
      if (names.length === 0) {
        const spyro = { model: "spyro", provider: "spyro", base_url: null, api_key_set: true, provider_connection_id: null, provider_connection_broken: false };
        return json(res, 200, { profiles: [{ name: "spyro", ...spyro }], active_profile: "spyro" }), true;
      }
      const profiles = names.map((name) => ({ name, ...store.profiles[name], provider_connection_id: store.profiles[name]?.provider_connection_id ?? null, provider_connection_broken: false, api_key_set: true }));
      return json(res, 200, { profiles, active_profile: store.activeProfile ?? names[0] ?? null }), true;
    }
  }
  const profMatch = path.match(/^\/api\/profiles\/([^/]+)(?:\/(activate|rename))?$/);
  if (profMatch) {
    const name = decodeURIComponent(profMatch[1]);
    const action = profMatch[2];
    if (!action && method === "GET") {
      const p = store.profiles[name] || (name === "spyro" ? { model: "spyro", provider: "spyro", base_url: null } : null);
      if (!p) return json(res, 404, { detail: "Not found" }), true;
      return json(res, 200, { name, config: p, api_key_set: true }), true;
    }
    if (!action && method === "POST") {
      const b = await body(req); store.profiles[name] = b; save(store);
      const provider = typeof b?.provider === 'string' ? b.provider : (typeof b?.llm?.provider === 'string' ? b.llm.provider : undefined);
      const model = typeof b?.model === 'string' ? b.model : (typeof b?.llm?.model === 'string' ? b.llm.model : undefined);
      const baseUrl = typeof b?.base_url === 'string' ? b.base_url : (typeof b?.llm?.base_url === 'string' ? b.llm.base_url : undefined);
      const apiKey = typeof b?.api_key === 'string' ? b.api_key : (typeof b?.llm?.api_key === 'string' ? b.llm.api_key : undefined);
      const resolvedBase = baseUrl || DEFAULT_PROVIDER_BASE_URLS[provider || ""] || undefined;
      if (provider) {
        patchSpyroConfig({ apiKeys: apiKey ? { [provider]: apiKey } : undefined, apiBaseUrls: resolvedBase ? { [provider]: resolvedBase } : undefined, model: model ? { provider, model, ...(apiKey?{apiKey}:{}) , ...(resolvedBase?{baseUrl:resolvedBase}:{}) } : undefined });
        if (config) {
          if (apiKey) config.apiKeys = { ...(config.apiKeys||{}), [provider]: apiKey };
          if (resolvedBase) config.apiBaseUrls = { ...(config.apiBaseUrls||{}), [provider]: resolvedBase };
          if (model) config.model = { ...(config.model||{}), provider, model, ...(apiKey?{apiKey}:{}) , ...(resolvedBase?{baseUrl:resolvedBase}:{}) };
        }
      }
      return json(res, 200, { name, message: "saved" }), true;
    }
    if (!action && method === "DELETE") { delete store.profiles[name]; save(store); return json(res, 200, { name, message: "deleted" }), true; }
    if (action === "activate" && method === "POST") { 
      store.activeProfile = name; save(store); 
      const p = store.profiles[name] || {};
      const provider = p.provider || p?.llm?.provider;
      const model = p.model || p?.llm?.model;
      const baseUrl = p.base_url || p?.llm?.base_url;
      const apiKey = p.api_key || p?.llm?.api_key;
      const resolvedBase = baseUrl || DEFAULT_PROVIDER_BASE_URLS[provider || ""] || undefined;
      if (provider && model) {
        patchSpyroConfig({ apiKeys: apiKey ? { [provider]: apiKey } : undefined, apiBaseUrls: resolvedBase ? { [provider]: resolvedBase } : undefined, model: { provider, model, ...(apiKey?{apiKey}:{}) , ...(resolvedBase?{baseUrl:resolvedBase}:{}) } });
        if (config) {
          if (apiKey) config.apiKeys = { ...(config.apiKeys||{}), [provider]: apiKey };
          if (resolvedBase) config.apiBaseUrls = { ...(config.apiBaseUrls||{}), [provider]: resolvedBase };
          config.model = { ...(config.model||{}), provider, model, ...(apiKey?{apiKey}:{}) , ...(resolvedBase?{baseUrl:resolvedBase}:{}) };
        }
      }
      return json(res, 200, { name, message: "activated", model: model ?? null, llm: p ?? null }), true; }
    if (action === "rename" && method === "POST") { const b = await body(req); const nn=b.new_name||name; if(store.profiles[name]){store.profiles[nn]=store.profiles[name]; delete store.profiles[name];} save(store); return json(res,200,{name:nn,message:"renamed"}), true; }
  }

  if (path === "/api/meta-profiles") {
    if (method === "GET") {
      const profiles = Object.keys(store.metaProfiles).map((name) => ({ name, ...store.metaProfiles[name] }));
      return json(res, 200, { meta_profiles: profiles, active_meta_profile: store.activeMetaProfile ?? null }), true;
    }
  }
  const metaMatch = path.match(/^\/api\/meta-profiles\/([^/]+)(?:\/(activate))?$/);
  if (metaMatch) {
    const name = decodeURIComponent(metaMatch[1]); const action = metaMatch[2];
    if (!action && method === "GET") { const p=store.metaProfiles[name]; if(!p) return json(res,404,{detail:"Not found"}),true; return json(res,200,{name, config:p}),true; }
    if (!action && method === "POST") { const b=await body(req); store.metaProfiles[name]=b; save(store); return json(res,200,{name,message:"saved"}),true; }
    if (!action && method === "DELETE") { delete store.metaProfiles[name]; save(store); return json(res,200,{name,message:"deleted"}),true; }
    if (action === "activate" && method === "POST") { store.activeMetaProfile=name; save(store); return json(res,200,{name,message:"activated"}),true; }
  }

  if (path === "/api/v1/settings" && method === "GET") {
    const m = config?.model || {};
    return json(res, 200, {
      llm_api_key_set: !!(m.apiKey || (m.provider && config?.apiKeys?.[m.provider])),
      llm_model: m.model || "spyro",
      llm_provider: m.provider || "spyro",
      llm_base_url: m.baseUrl || "",
      agent: "openhands",
      language: "en",
      confirmation_mode: false,
    }), true;
  }

  // Agent profiles (ACP/OpenHands profile selector) - return a default Spyro profile.
  const defaultAgentProfile = {
    id: "spyro-default",
    name: "Spyro Max",
    description: "Spyro Max agent powered by the Spyro/Studio model.",
    agent_kind: "openhands",
    is_builtin: true,
    is_app_default: true,
    active: true,
  };
  if (path === "/api/agent-profiles" && method === "GET") {
    return json(res, 200, { profiles: [defaultAgentProfile], active_agent_profile_id: "spyro-default" }), true;
  }
  const agentProf = path.match(/^\/api\/agent-profiles\/([^/]+)(?:\/(activate|rename))?$/);
  if (agentProf) {
    const name = decodeURIComponent(agentProf[1]);
    const action = agentProf[2];
    if (!action && method === "GET") {
      if (name === "spyro-default" || name === "Spyro Max") {
        return json(res, 200, { profile: { ...defaultAgentProfile, agent: { kind: "openhands", llm_profile_ref: "spyro" } } }), true;
      }
      return json(res, 404, { detail: "Not found" }), true;
    }
    if (action === "activate" && method === "POST") {
      return json(res, 200, { active_agent_profile_id: "spyro-default", message: "activated" }), true;
    }
  }

  // Frontend feature/config probes sometimes used by Max UI.
  if (path === "/api/options/config" && method === "GET") {
    return json(res, 200, { APP_MODE: "oss", FEATURE_FLAGS: { ENABLE_BILLING: false, HIDE_LLM_SETTINGS: false } }), true;
  }

  // Settings schema used by LLM profile form.
  if ((path === "/api/v1/settings/schema" || path === "/api/settings/schema" || path === "/api/v1/settings/agent-schema" || path === "/api/v1/settings/conversation-schema") && method === "GET") {
    return json(res, 200, {
      sections: [
        {
          key: "llm",
          title: "LLM",
          fields: [
            { key: "llm.model", label: "Model", type: "string", default: "spyro" },
            { key: "llm.api_key", label: "API Key", type: "string", default: "" },
            { key: "llm.base_url", label: "Base URL", type: "string", default: "" }
          ]
        }
      ]
    }), true;
  }

  // Settings/secrets endpoints expected by the Max UI (return safe defaults).
  if (path === "/api/settings" && method === "GET") {
    const m = config?.model || {};
    const provider = m.provider || "spyro";
    const key = m.apiKey || config?.apiKeys?.[provider] || "";
    return json(res, 200, {
      llm_api_key_set: !!key,
      llm_model: m.model || "spyro",
      llm_provider: provider,
      llm_base_url: m.baseUrl || config?.apiBaseUrls?.[provider] || "",
      agent: "openhands",
      language: "en",
      confirmation_mode: false,
      llm_api_key: null,
      secrets: [],
      mcp_config: { sse_servers: [], stdio_servers: [], shttp_servers: [] },
    }), true;
  }
  if (path === "/api/settings" && (method === "POST" || method === "PUT" || method === "PATCH")) {
    const b = await body(req);
    // Persist common LLM settings into Spyro config so Node Max can use them.
    const provider = b?.llm_provider || b?.provider || b?.llm?.provider;
    const model = b?.llm_model || b?.model || b?.llm?.model;
    const apiKey = b?.llm_api_key || b?.api_key || b?.llm?.api_key;
    const baseUrl = b?.llm_base_url || b?.base_url || b?.llm?.base_url;
    const apiKeys = (b?.api_keys && typeof b.api_keys === 'object') ? b.api_keys : undefined;
    const apiBaseUrls = (b?.api_base_urls && typeof b.api_base_urls === 'object') ? b.api_base_urls : undefined;
    const patch: any = {};
    if (apiKeys) patch.apiKeys = apiKeys;
    if (apiBaseUrls) patch.apiBaseUrls = apiBaseUrls;
    if (provider && apiKey) patch.apiKeys = { ...(patch.apiKeys||{}), [provider]: apiKey };
    if (provider && baseUrl) patch.apiBaseUrls = { ...(patch.apiBaseUrls||{}), [provider]: baseUrl };
    if (provider || model || apiKey || baseUrl) patch.model = { ...(provider?{provider}:{}), ...(model?{model}:{}), ...(apiKey?{apiKey}:{}), ...(baseUrl?{baseUrl}:{}) };
    if (Object.keys(patch).length) {
      patchSpyroConfig(patch);
      if (config) {
        if (patch.apiKeys) config.apiKeys = { ...(config.apiKeys||{}), ...patch.apiKeys };
        if (patch.apiBaseUrls) config.apiBaseUrls = { ...(config.apiBaseUrls||{}), ...patch.apiBaseUrls };
        if (patch.model) config.model = { ...(config.model||{}), ...patch.model };
      }
    }
    return json(res, 200, { ok: true }), true;
  }
  if ((path === "/api/secrets" || path === "/api/settings/secrets" || path === "/api/v1/settings/secrets") && method === "GET") {
    return json(res, 200, { secrets: [] }), true;
  }
  if ((path === "/api/secrets" || path === "/api/settings/secrets" || path === "/api/v1/settings/secrets") && (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE")) {
    await body(req);
    return json(res, 200, { ok: true, secrets: [] }), true;
  }

  return false;
}
