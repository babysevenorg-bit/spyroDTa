---
name: mcp-setup
description: Add, import, clone-and-setup, or create MCP servers in Spyro. Use when the user asks to add/connect an MCP, paste MCP JSON, install an MCP from a GitHub repo/package, or scaffold/create a new MCP server and register it in Spyro.
---

# MCP Setup (Spyro)

Spyro MCP config lives at `~/.claude-free/mcp.json` (`mcpServers` map). Prefer the `manage_mcp` tool (it saves + reloads). The Connectors UI can also add/remove/import.

## Add an MCP from config (chat)
Use `manage_mcp`:
- List: `action:"list"`
- Add stdio: `action:"add", name:"mytool", config:{type:"stdio", command:"npx", args:["-y","@scope/pkg"], env:{API_KEY:"..."}}`
- Add HTTP: `action:"add", name:"myremote", config:{type:"http", url:"https://.../mcp", headers:{Authorization:"Bearer ..."}}`
- Bulk import: `action:"add", mcpServers:{ name1:{...}, name2:{...} }`
- Remove: `action:"remove", name:"mytool"`
- Reload: `action:"reload"`

Never print secrets back to the user. If a token is needed, ask the user to provide it or set it locally; write it only into config.

## Install from GitHub repo / package
1. Inspect the repo README for the MCP command (stdio vs http, args, env).
2. Clone into a stable location (ask before choosing if unclear), e.g. `~/.claude-free/mcp-servers/<name>`.
3. Install/build (`npm/pnpm/yarn install`, `npm run build`, or `uv sync` etc. as repo requires).
4. Register with `manage_mcp` using an absolute command/path when needed.
5. Confirm with `manage_mcp list` and report connection status.

Example (Node stdio server after build):
```json
{"type":"stdio","command":"node","args":["/home/user/.claude-free/mcp-servers/foo/dist/index.js"],"env":{}}
```

## Create a new MCP (quick scaffold)
When the user wants a custom MCP:
1. Create a folder `~/.claude-free/mcp-servers/<name>`.
2. Scaffold a minimal MCP server (Node/TypeScript or Python) with the tools they asked for.
3. Add a README with run command.
4. Register it with `manage_mcp` (stdio command + args).
5. Smoke test by calling/listing tools after reload.

Prefer small, auditable servers. Do not add telemetry or exfiltrate data. Keep secrets in env, not source.

## Troubleshooting
- If connect fails, run the command manually to see stderr.
- For `npx` servers, ensure Node/npm available.
- For `uvx/python` servers, ensure uv/python available.
- For HTTP MCP, confirm URL is reachable and auth header is correct.
- Use `manage_mcp reload` after manual edits.
