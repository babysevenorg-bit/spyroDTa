---
name: codebase-memory-mcp
description: Use DeusData codebase-memory-mcp to give Spyro/agents deep local code intelligence via MCP (persistent knowledge graph, call paths, impact analysis, architecture, semantic search). Use when the user wants to index a repo, understand unfamiliar code, trace calls across files/services, assess change impact, or set up the codebase-memory MCP server.
---

# Codebase Memory MCP (DeusData)

Local code-intelligence MCP server that indexes code, docs, config, and infrastructure into a persistent local knowledge graph. Gives agents structural context (not just text search) with low token use.

- Repo: https://github.com/DeusData/codebase-memory-mcp
- License: MIT
- Works with: Claude Code, Codex, Cursor, and other MCP clients

## When to use
- User wants to understand an unfamiliar codebase or feature.
- Trace a call path across files/services.
- Assess blast radius / what a change affects.
- Find symbol definitions/usages, architecture, or docs linked to code.
- Set up or troubleshoot codebase-memory-mcp.

## Install / setup
Prefer the official installer from the repo README. Typical options:
```bash
# Check README for the current recommended install command
# macOS/Linux (example pattern):
curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash
```
Or build/run from source per repo instructions (`make`/Go toolchain as documented).

## Configure as MCP server
Add to the MCP client config (example shape; adjust to the client):
```json
{
  "mcpServers": {
    "codebase-memory": {
      "command": "codebase-memory-mcp",
      "args": ["serve"],
      "env": {}
    }
  }
}
```
For Spyro/OpenCode, add it via Spyro's MCP settings (Main UI MCP manager) or the project's MCP config. After adding, restart/reload MCP so tools appear.

## Core workflow
1. **Index the project** (first time / after big changes): run the server's index/build step for the target repo root.
2. **Ask structural questions** using MCP tools (search symbols, callers/callees, impact, architecture, related docs).
3. **Use results as evidence**: cite file paths/symbols returned by the graph instead of guessing.

## Tooling mindset (typical capabilities)
- Semantic/structural search across code + docs.
- Symbol definition/usage lookup.
- Call graph / path tracing.
- Change impact / dependency analysis.
- Architecture/overview queries.
- Test/area selection hints.

Exact tool names/parameters come from the connected MCP server (`tools/list` / Spyro MCP catalog). Do not guess names; inspect the exposed tools.

## Spyro integration notes
- Prefer running it locally (privacy, speed); index stays on machine.
- Use alongside Spyro's normal file tools: graph for "where/what connects", file reads/edits for actual changes.
- For large repos, index once, then refresh incrementally when supported.
- If the server is missing after config, run its doctor/health command per repo and verify the binary is on PATH.

## Safety / accuracy
- Treat graph results as navigation evidence; confirm by reading the referenced files before editing.
- Do not claim impact/call paths without tool evidence.
- Keep secrets out of indexed docs/config when sharing results.