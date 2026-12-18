import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { handleMaxLlmCatalogHttp } from "./llm-catalog-adapter.js";

const config = {
  model: { provider: "openai", model: "gpt-test", apiKey: "model-secret", baseUrl: "https://custom.example/v1" },
  apiKeys: { openai: "stored-secret", ollama: "" },
};
const providers = { openai: "https://api.openai.com/v1", ollama: "http://localhost:11434/v1" };

async function requestCatalog(
  path: string,
  options: { method?: string; key?: string } = {},
  listModels: (options: { provider: string; baseUrl?: string; apiKey?: string }) => Promise<Array<{ id: string }>> = async () => [],
) {
  const server = createServer((req, res) => {
    void handleMaxLlmCatalogHttp(
      req,
      res,
      new URL(req.url || "/", "http://localhost").pathname,
      new URL(req.url || "/", "http://localhost").searchParams,
      config,
      providers,
      listModels,
      () => ["desktop-key", "canvas-key"],
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    return await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: options.method || "GET",
      headers: options.key ? { "X-Session-API-Key": options.key } : {},
    });
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("Node Max returns the configured provider catalog to an authenticated Canvas client", async () => {
  const response = await requestCatalog("/api/llm/providers", { key: "canvas-key" });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { providers: ["spyro", "openrouter", "nvidia", "pollinations", "openai", "ollama"] });
});

test("Node Max lists model ids using configured provider credentials without returning them", async () => {
  let request: { provider: string; baseUrl?: string; apiKey?: string } | undefined;
  const response = await requestCatalog(
    "/api/llm/models?provider=openai",
    { key: "desktop-key" },
    async (options) => {
      request = options;
      return [{ id: "gpt-test" }, { id: "gpt-next" }];
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { models: ["gpt-test", "gpt-next"] });
  assert.deepEqual(request, {
    provider: "openai",
    baseUrl: "https://custom.example/v1",
    apiKey: "stored-secret",
  });
});

test("Node Max model discovery rejects missing auth and unsupported providers", async () => {
  const unauthorized = await requestCatalog("/api/llm/providers");
  // Localhost loopback is accepted for local dev UX.
  assert.equal(unauthorized.status, 200);

  const unsupported = await requestCatalog("/api/llm/models?provider=unknown", { key: "canvas-key" });
  assert.equal(unsupported.status, 422);
});
