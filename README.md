# Spyro Studio

A browser-based, provider-agnostic AI coding agent — a free alternative to Claude Code that runs in your browser while executing real tools (bash, file edits, search) on your machine.

```
┌──────────────────────────┐
│   Browser UI (React)     │  chat, diffs, tool cards, approvals
└────────────┬─────────────┘
             │ WebSocket
┌────────────▼─────────────┐
│  Local Agent Server      │  agent loop + provider adapter + tools
│  (Node / TypeScript)     │
└────────────┬─────────────┘
             │
       filesystem + shell  ← runs on YOUR machine
```

## Why a local backend?

Browsers can't run bash or touch the filesystem (security sandbox). Claude Code runs locally for the same reason. Spyro Studio keeps a small local Node server as the "brain" and uses the browser purely as the UI — so you get **the browser UX of a web app with the real power of a local agent**.

## Features

- **Any model** — OpenRouter, Ollama (local, free), OpenAI, Anthropic, or any OpenAI-compatible endpoint (LM Studio, vLLM, Groq, DeepSeek, Together, Cerebras…)
- **Real tools** — `bash`, `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `list_dir`, `webfetch`
- **Build games from chat** — describe a game idea, get a playable browser build, test it in Spyro's preview, and open the returned local URL
- **Install open-source apps from chat** — give Spyro an official GitHub repo or release link and ask it to inspect the install steps, install with approval, and help launch the app
- **Streaming** responses with live tool-call cards
- **Video results in chat** — inline MP4/WebM playback, seeking, and download for workspace exports
- **OpenChatCut integration** — direct video-editing requests from chat over MCP, attach small MP4/WebM sources, and preview workspace exports
- **Approval flow** — auto-approve toggle, or approve each dangerous action
- **Plugin system** — drop `.mjs` files in `plugins/` to add tools
- **Cancel / reset**, sessions, and per-user model settings from the UI

## Quick start

```bash
npm install
npm run build       # builds web UI + server
npm start
```

Open **http://localhost:8791**. On first run a setup wizard walks you through
choosing a provider, adding a key, and picking a model — then you can start building.

## Install as a desktop app

The fastest way to use Spyro Studio on a PC is the **native desktop app**: its own
window, its own icon, no browser, and **no dependencies to install**. The server,
the UI and the Node runtime are all bundled inside the app.

| Platform | File | Install |
| --- | --- | --- |
| Linux | Spyro Studio `.AppImage` | Make it executable, then run it |
| Linux (Debian/Ubuntu) | Spyro Studio `.deb` | `sudo apt install ./<downloaded-file>.deb` |
| Windows | Spyro Studio Setup `.exe` | Run it, pick a folder |
| macOS | Spyro Studio `.dmg` | Drag to Applications |

Build it yourself:

```bash
npm install
npm run desktop:linux     # or desktop (current platform)
# -> dist-desktop/ (Spyro Studio installers for the selected platform)
```

The desktop app starts the local server using Electron's bundled Node runtime.
Set `CLAUDE_FREE_PORT` if the default port 8791 is taken.

Spyro Studio is proprietary software, not an open-source project; see
[LICENSE](LICENSE). The `claude-free` command and data-directory names remain
for compatibility with existing user data and scripts.

### Headless / scripting

```bash
claude-free -p "summarise README.md"                # one-shot
claude-free -p "review the diff" --json | jq .      # JSON events
claude-free -p "fix the tests" --max-turns 40       # longer runs
```

Run `claude-free --help` for every flag. Headless reuses a running server if
there is one, otherwise starts a temporary one and shuts it down afterwards.

### Agent evaluations and local traces

Run the repeatable task set against a model you choose:

```bash
npm run build
npm run eval
```

The evaluation suite covers project understanding, implementation, and bug
fixing. It runs in temporary workspaces and reports completion, checks, latency,
tool calls, context size, token usage, and provider-reported cost. These runs
use the provider and model saved in `~/.claude-free/config.json` by default,
send prompts to that model, and may incur charges. Override them with
`SPYRO_EVAL_PROVIDER`, `SPYRO_EVAL_MODEL`, `SPYRO_EVAL_API_KEY`, or
`SPYRO_EVAL_BASE_URL`. Credentials are copied into a temporary config that is
deleted after each case and are not written into the report. Use
`npm run eval -- --case explain_project` to run one case, or add `--report path/to/report.json`
to save a report for later comparison.

By default, the local server also stores metadata-only run traces under
`~/.claude-free/traces/`. Traces include model, timing, token, and tool-count
metrics; they exclude prompts, responses, tool arguments, tool output, and
workspace paths. Set `SPYRO_DISABLE_RUN_TRACES=1` to disable local trace files.

### Development (hot reload)

```bash
npm run dev
# server on :8791, web on :5173 (proxies /ws and /api to the server)
```

## Configuring a model

Use the in-app **Model Settings** panel, or set environment variables:

```bash
# OpenRouter
PROVIDER=openrouter MODEL=z-ai/glm-4.5-air:free API_KEY=sk-or-... npm start

# Ollama (local, no key)
PROVIDER=ollama MODEL=qwen2.5-coder:7b npm start

# Anthropic
PROVIDER=anthropic MODEL=claude-sonnet-4-5 API_KEY=sk-ant-... npm start
```

Settings are persisted to `~/.claude-free/config.json`.

### Free / local options

| Provider | Notes |
| --- | --- |
| **Ollama** | Fully free & offline. Try `qwen2.5-coder:7b`, `deepseek-coder-v2`, `llama3.1:8b`. Best for users with a decent GPU/RAM. |
| **OpenRouter `:free` models** | Free tier models, e.g. `z-ai/glm-4.5-air:free`, `deepseek/deepseek-chat-v3-0324:free`, `qwen/qwen3-coder:free`. Requires a free OpenRouter key. |
| **Groq / Cerebras / Gemini** | Free tiers; use provider `openai-compatible` with the right base URL + key. |

## Environment variables

| Var | Description | Default |
| --- | --- | --- |
| `PROVIDER` | `openrouter` \| `ollama` \| `openai` \| `anthropic` \| `openai-compatible` | `openrouter` |
| `MODEL` | Model id | `anthropic/claude-3.5-sonnet` |
| `API_KEY` | Provider API key (or `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) | — |
| `BASE_URL` | Override endpoint | per provider |
| `PORT` | Server port | `8791` |
| `CLAUDE_FREE_CWD` | Working directory tools operate in | current dir |

## Plugins

For OpenChatCut connection and video export setup, see [Video editing with OpenChatCut](docs/video-editing.md).

Add tools by dropping a module in `plugins/`:

```js
export default {
  name: "my-plugin",
  tools: [
    {
      name: "my_tool",
      description: "Does something useful.",
      parameters: { type: "object", properties: {} },
      async execute(args, ctx) {
        return `cwd is ${ctx.cwd}`;
      },
    },
  ],
};
```

Set `requiresApproval: true` on a tool to require user confirmation.

## Architecture

```
web/src/                 React UI, screens, and WebSocket client
server/src/index.ts      HTTP/WebSocket server and application wiring
server/src/agent/        provider-driven agent loop and prompt construction
server/src/providers/    model API adapters
server/src/tools/        callable agent tools and tool registry
server/src/infra/        sessions, permissions, MCP, checkpoints, shell, etc.
server/src/plugins/      built-in plugin catalog and dynamic plugin loading
desktop/                 Electron shell and desktop packaging config
packaging/               portable installers and runtime dependency bundling
launcher/                browser and headless command-line launcher
```

The server owns model calls, tools, and local workspace access. The browser UI
talks to it over HTTP and WebSocket. Desktop mode wraps the same server and UI
in Electron. Portable packages bundle the built server, UI, launcher, and the
server's runtime dependency closure.

## Security

The agent can run arbitrary shell commands and edit files. Only run it locally, point it at a working directory you trust, and keep **auto-approve off** if you're unsure. In dev mode these tools run with your user's permissions.
