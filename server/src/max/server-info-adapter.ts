import type { IncomingMessage, ServerResponse } from "node:http";

/** Agent Canvas wire level implemented by the local Max Node compatibility API. */
export const MAX_AGENT_CANVAS_API_VERSION = "1.60.1";

const NODE_MAX_SERVER_INFO = {
  title: "Spyro Max Node Agent Server",
  version: MAX_AGENT_CANVAS_API_VERSION,
  sdk_version: MAX_AGENT_CANVAS_API_VERSION,
  tools_version: MAX_AGENT_CANVAS_API_VERSION,
  workspace_version: MAX_AGENT_CANVAS_API_VERSION,
  conversation_runtime: "local",
  execution_runtime: "local",
  available_conversation_runtimes: ["local"],
  runtime_idle_timeout_seconds: null,
  // Deliberately advertise no optional Agent Server capabilities until their
  // Node implementations meet the corresponding wire and behavior contracts.
  capabilities: [],
  app_backend_ingress_url: null,
};

/** Bootstrap metadata for the opt-in Node Max compatibility runtime. */
export function handleMaxServerInfoHttp(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): boolean {
  if (path !== "/server_info" || (req.method || "GET") !== "GET") return false;
  res.writeHead(200, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify({
    ...NODE_MAX_SERVER_INFO,
    uptime: process.uptime(),
    idle_time: 0,
  }));
  return true;
}
