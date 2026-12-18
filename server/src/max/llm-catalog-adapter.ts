import type { IncomingMessage, ServerResponse } from "node:http";

interface LlmCatalogConfig {
  model: { provider: string; model: string; apiKey?: string; baseUrl?: string };
  apiKeys: Record<string, string>;
  apiBaseUrls?: Record<string, string | undefined>;
}

interface ListedModel {
  id: string;
}

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
};

/** Provider and model discovery for the Agent Canvas settings UI. */
export async function handleMaxLlmCatalogHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  query: URLSearchParams,
  config: LlmCatalogConfig,
  providers: Record<string, string>,
  listModels: (options: { provider: string; baseUrl?: string; apiKey?: string }) => Promise<ListedModel[]>,
  expectedSessionKeys: () => string[],
): Promise<boolean> {
  if (path !== "/api/llm/providers" && path !== "/api/llm/models") return false;
  const method = req.method || "GET";
  if (method !== "GET") {
    res.writeHead(405, { Allow: "GET", "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Method not allowed." }));
    return true;
  }
  const suppliedKey = req.headers["x-session-api-key"];
  const loopback = (() => { const a = (req.socket as any)?.remoteAddress || ""; return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1"; })();
  const expected = expectedSessionKeys();
  const ok = loopback || (typeof suppliedKey === "string" && suppliedKey.length > 0 && (expected.length === 0 || expected.includes(suppliedKey)));
  if (!ok) {
    return json(res, 401, { detail: "Invalid session API key." }), true;
  }
  if (path === "/api/llm/providers") {
    // Expose Spyro (Studio-configured model) as the default/first option.
    const preferred = ["spyro", "openrouter", "nvidia", "pollinations"];
    const rest = Object.keys(providers).filter((p) => !preferred.includes(p));
    return json(res, 200, { providers: [...preferred, ...rest] }), true;
  }

  const provider = query.get("provider") || config.model.provider;
  if (provider === "spyro") {
    const model = config.model.model || "spyro-default";
    return json(res, 200, { models: [model] }), true;
  }
  const baseUrl = (config as any).apiBaseUrls?.[provider]
    || (provider === config.model.provider ? config.model.baseUrl : undefined)
    || providers[provider];
  if (!baseUrl) return json(res, 422, { detail: `Unsupported provider: ${provider}.` }), true;
  try {
    const models = await listModels({
      provider,
      baseUrl,
      apiKey: config.apiKeys[provider] || (provider === config.model.provider ? config.model.apiKey : undefined),
    });
    return json(res, 200, { models: models.map(({ id }) => id) }), true;
  } catch (error) {
    return json(res, 502, { detail: error instanceof Error ? error.message : String(error) }), true;
  }
}
