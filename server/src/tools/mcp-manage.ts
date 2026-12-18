import type { Tool } from "./types.js";

const BASE = () => `http://127.0.0.1:${process.env.SPYRO_PORT || process.env.PORT || 8791}`;

async function callApi(path: string, method: string, body?: unknown): Promise<string> {
  const res = await fetch(`${BASE()}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok) {
    const msg = data?.error || text || `HTTP ${res.status}`;
    return `Error: ${msg}`;
  }
  return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

export const manageMcpTool: Tool = {
  name: "manage_mcp",
  description:
    "Manage Spyro MCP servers (local config ~/.claude-free/mcp.json). " +
    "Use when the user asks to add/connect/remove/list/reload an MCP, import MCP JSON, or set up an MCP from a repo/package. " +
    "Actions: list, add, remove, reload. " +
    "For add provide name + config (stdio: {type:'stdio',command:'npx',args:['-y','pkg'],env:{}}; http: {type:'http',url:'https://...',headers:{}}) " +
    "or mcpServers object for bulk import. Add/remove auto-reloads.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "add", "remove", "reload"], description: "Action to perform." },
      name: { type: "string", description: "MCP server name (for add/remove)." },
      config: { type: "object", description: "MCP server config for add (stdio command/args or http url; optional env/headers)." },
      mcpServers: { type: "object", description: "Bulk import map of name->config (same shape as mcp.json mcpServers)." },
    },
    required: ["action"],
  },
  async execute(args) {
    const action = String(args.action || "").trim().toLowerCase();
    if (action === "list") return callApi("/api/mcp/config", "GET");
    if (action === "reload") return callApi("/api/mcp/reload", "POST");
    if (action === "remove") {
      const name = String(args.name || "").trim();
      if (!name) return "Error: name is required for remove.";
      return callApi("/api/mcp/remove", "POST", { name });
    }
    if (action === "add") {
      const name = String(args.name || "").trim();
      const config = args.config && typeof args.config === "object" ? args.config : undefined;
      const mcpServers = args.mcpServers && typeof args.mcpServers === "object" ? args.mcpServers : undefined;
      if (mcpServers) return callApi("/api/mcp/add", "POST", { mcpServers });
      if (!name || !config) return "Error: add requires name + config (or mcpServers for bulk import).";
      return callApi("/api/mcp/add", "POST", { name, config });
    }
    return "Error: unknown action. Use list, add, remove, or reload.";
  },
};
