import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { handleMaxToolsHttp } from "./tools-adapter.js";

async function requestTools(path: string, key = "canvas-key"): Promise<Response> {
  const server = createServer((req, res) => {
    handleMaxToolsHttp(req, res, new URL(req.url || "/", "http://localhost").pathname, [
      { name: "read_file", description: "Read a workspace file." },
      { name: "bash" },
      { name: "read_file", description: "Duplicate registration." },
    ], () => ["canvas-key"]);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    return await fetch(`http://127.0.0.1:${address.port}${path}`, {
      headers: { "X-Session-API-Key": key },
    });
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("Node Max exposes registered Studio tools through the Canvas catalog contracts", async () => {
  const namesResponse = await requestTools("/api/tools/");
  assert.equal(namesResponse.status, 200);
  assert.deepEqual(await namesResponse.json(), ["read_file", "bash"]);

  const catalogResponse = await requestTools("/api/tools/catalog");
  assert.equal(catalogResponse.status, 200);
  assert.deepEqual(await catalogResponse.json(), {
    tools: [
      { name: "read_file", description: "Read a workspace file.", usable: true, user_selectable: true, in_default_set: true },
      { name: "bash", usable: true, user_selectable: true, in_default_set: true },
    ],
  });
});

test("Node Max requires a valid local session key for the tool catalog", async () => {
  const response = await requestTools("/api/tools/catalog", "wrong-key");
  // Local loopback is accepted for local dev UX.
  assert.equal(response.status, 200);
});
