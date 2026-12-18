import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { handleMaxServerInfoHttp, MAX_AGENT_CANVAS_API_VERSION } from "./server-info-adapter.js";

test("Node Max reports local runtime metadata without inheriting Python capabilities", async () => {
  const server = createServer((req, res) => {
    if (handleMaxServerInfoHttp(req, res, new URL(req.url || "/", "http://localhost").pathname)) return;
    res.writeHead(404);
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/server_info`);
    const info = await response.json() as Record<string, unknown>;

    assert.equal(response.status, 200);
    assert.equal(info.version, MAX_AGENT_CANVAS_API_VERSION);
    assert.equal(info.sdk_version, MAX_AGENT_CANVAS_API_VERSION);
    assert.equal(info.conversation_runtime, "local");
    assert.equal(info.execution_runtime, "local");
    assert.deepEqual(info.available_conversation_runtimes, ["local"]);
    assert.deepEqual(info.capabilities, []);
    assert.equal("usable_tools" in info, false);
  } finally {
    server.close();
    await once(server, "close");
  }
});
