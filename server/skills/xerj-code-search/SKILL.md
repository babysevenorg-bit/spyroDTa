---
name: xerj-code-search
description: Use XERJ (xerj-org/xerj), an open-source local search engine/MCP for coding agents, for fast codebase indexing and hybrid (BM25/vector/code) search. Use when the user wants agent-friendly code search, a local code search MCP/server, or to integrate XERJ into Spyro workflows.
---

# XERJ (Local Agent Search / MCP)

XERJ is an open-source local search engine built for AI coding agents. It indexes code/docs and exposes search tools (including MCP) so agents can retrieve relevant context quickly.

- Repo: https://github.com/xerj-org/xerj
- License: Apache-2.0
- Corpus hub / ecosystem: https://hub.xerj.org

## When to use
- User wants fast local code search for an agent (BM25 / vector / hybrid).
- Need an MCP search server for a large codebase.
- Want an alternative/complement to grep/ripgrep for semantic-ish retrieval.
- Index a repo for agent navigation.

## Key capabilities (per project)
- Local indexing and search (code-aware).
- Hybrid retrieval modes (keyword + vector where configured).
- MCP server mode for agent tools.
- CLI / server workflows (confirm exact commands in README).

## Install / setup
Follow the repo README for current instructions:
```bash
git clone https://github.com/xerj-org/xerj.git
cd xerj
# then follow README build/install steps for your platform
```
Check the README for prebuilt binaries/packages if available.

## Typical workflow
1. Index the target repository/directory.
2. Run search queries (keyword or hybrid) to locate relevant files/symbols.
3. Use MCP mode to expose search to Spyro/other agents.

```bash
# Example shape - confirm actual CLI in README/help
xerj index /path/to/repo
xerj search "authentication middleware"
xerj mcp   # or equivalent MCP server command
```

## MCP integration (Spyro)
Add XERJ as an MCP server in Spyro MCP settings once you know its command:
```json
{
  "mcpServers": {
    "xerj": {
      "command": "xerj",
      "args": ["mcp"],
      "env": {}
    }
  }
}
```
Reload MCP and confirm tools appear. Use absolute paths for indexed repos when required.

## How to choose vs codebase-memory-mcp
- **XERJ**: strong retrieval/search layer (find relevant code/docs fast).
- **codebase-memory-mcp**: structural graph (call paths, impact, symbol relationships).
- They can complement each other: XERJ to locate, codebase-memory to trace/assess impact.

## Guardrails
- Confirm commands/flags against the installed version (`--help`).
- Keep indexes local; avoid indexing secrets into shareable locations.
- Search results are navigation hints - read the actual files before making edits.