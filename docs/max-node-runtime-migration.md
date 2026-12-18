# Spyro Max Node Runtime Migration

## Goal

Run Spyro Max conversations on Spyro Studio's Node/TypeScript agent runtime while
keeping the existing Agent Canvas UI and preserving the capabilities it currently
gets from OpenHands. Keep the Python Agent Server available as a fallback until
the Node path passes the same capability checks.

This applies to local Spyro Max. Cloud backends and the Agent Canvas UI contract
remain unchanged during the migration.

## Current architecture

- Spyro Studio's agent loop, provider adapters, tool registry, permissions,
  sessions, shell manager, skills, MCP, and workspace services are in
  `server/src/` and run in Node/TypeScript.
- The Agent Canvas frontend uses the Agent Server REST API and event WebSocket
  protocol. The local stack keeps the Python Agent Server and automation
  service available while `SPYRO_MAX_RUNTIME=node` is selected.
- Spyro Studio serves the Max build at `/max/`. In Node mode, its server handles
  the implemented bootstrap, conversation, model/tool catalog, bash, and
  workspace routes; the launcher sends remaining API families to Python.
  Python remains the default runtime when the opt-in variable is unset.
- The current launcher already points the Python Agent Server's OpenAI-compatible
  LLM client at Studio's `/v1` endpoint (`LLM_BASE_URL` defaults to
  `http://127.0.0.1:8791/v1`). This shares Studio's configured model/provider,
  but conversation orchestration and tool execution still run in Python.
- Studio's existing agent loop uses its own WebSocket protocol. It cannot be
  substituted for the Agent Server by changing the proxy target: conversation
  events, persistence, settings, files, and tool actions have different wire
  shapes and lifecycles.

## Migration approach

Implement a Node compatibility service in the Studio server, separate from the
existing Studio UI routes. Keep Agent Canvas talking to its current contract.
Route local Max traffic to Node only for capabilities that have been ported;
retain an explicit OpenHands fallback for everything else. Do not change the
default backend until the full local capability matrix passes.

### Parity areas

1. **Bootstrap and auth:** `/server_info`, version and usable-tool metadata,
   session-key auth, health/readiness, and frontend runtime-service metadata.
2. **Configuration:** model/provider discovery, settings schemas and
   persistence, encrypted secrets, agent/conversation profiles, MCP settings,
   and skills.
3. **Conversations:** create, list/search, resume, pause/stop, delete, history
   pagination, event streaming, cancellation, user questions, approvals, and
   token/usage reporting.
4. **Agent actions:** map Agent Canvas tool names and arguments to Studio tools;
   preserve permission modes, approval prompts, task tracking, browser actions,
   and tool results in the event stream.
5. **Workspace:** file read/write/list/search, git status/diff, project working
   directories, terminal sessions, previews, and editor routes.
6. **Automation integration:** preserve the existing automation service and its
   authenticated routes while it is still needed; decide separately whether it
   remains an external service or gets replaced.

## Existing contract versus Studio services

| Max client area | Current Max contract | Existing Studio-side building block | Gap before routing Max to Node |
|---|---|---|---|
| Bootstrap | Agent Server `/server_info`, version and capability metadata | Node `/server_info` adapter and Studio `/api/max/status` | Optional capabilities stay empty until proven; the Node bootstrap must keep the Canvas version gate and identify local execution |
| Settings and providers | Agent Server settings, LLM, profile, and secrets APIs | Studio model/provider configuration and `/api/server/settings` | Settings and encrypted-secret schemas and persistence do not match |
| Conversation lifecycle | REST conversation APIs plus event WebSocket | Studio sessions and its own agent WebSocket | IDs, history, resumability, event types, and cancellation need an adapter and durable mapping |
| Tool execution | Agent Server tool calls and events | Studio `Agent`, `ToolRegistry`, permissions, approvals, and roughly 90 registered tools | Names, schemas, results, and approval lifecycle must be translated; advertise only proven tools |
| Workspace | Agent Server file, git, terminal, and editor APIs | Studio filesystem, git, shell, project preview, and editor services | Workspace identity and per-conversation working-directory behavior must stay aligned |
| Automation | Separate OpenHands automation API | No equivalent in the Studio agent loop | Keep the current automation service until an explicit replacement is designed |

The Studio components are useful implementation building blocks, but their
presence does not establish wire-level or behavioral parity with Max.

The installed Agent Canvas TypeScript client confirms that parity is broader
than chat generation. Its local client includes conversation lifecycle and
event APIs; file upload/download; settings and encrypted secrets; provider/model
discovery; agent and meta profiles; MCP/OAuth; skills; tools/catalog; bash
commands and events; workspaces; git repository search; plugins; and VS Code
status/URL. The frontend also consumes the `/sockets` event stream and
`/server_info` bootstrap. These are the concrete API families the Node adapter
must account for before the Python service can be removed.

The Node backend already has useful counterparts for much of the underlying
work (sessions, tools, permissions, shells, filesystem, git, MCP, skills, and
editor/project preview). The migration work is primarily a durable conversation
runtime plus an API/event adapter that gives those capabilities Max's existing
contract and semantics. Reusing a feature by name is insufficient; its
workspace scope, approval flow, persistence, and event behavior must also match.

## Current migration work

- The Max launcher now pins `opentelemetry-sdk==1.45.2` for the Agent Server
  and automation fallback processes.
  The installed OpenTelemetry 1.46 logger proxy moved modules, which FastAPI's
  telemetry middleware misidentified as a configured provider and then crashed
  every request while creating a logger. After restarting the local stack with
  the pin, `/server_info`, `/health`, ingress `/server_info`, and Studio's Max
  readiness endpoint all returned HTTP 200. After applying the pin to
  automation too, its OpenAPI and capabilities endpoints returned HTTP 200.
  The version was published Oct 29, 2026, so it meets the repository's
  seven-day PyPI age policy.
- The Studio proxy now follows the launcher-selected Max backend and automation
  ports, and Max status uses the actual Studio port. Python remains the default
  backend unless `SPYRO_MAX_RUNTIME=node` is selected.
- Node mode now routes `/server_info` through Studio from Vite, full ingress,
  and static launchers. The response reports the Agent Canvas API version
  (`1.60.1`), local conversation/execution runtime, and no optional Agent
  Server capabilities. Default launchers continue to route `/server_info` to
  Python. Focused tests cover the Node response, all launcher routes, and the
  default Python route.
- The Node conversation store persists isolated conversation records, agent
  state, sequenced durable events, and live event subscribers under
  `~/.claude-free/max-conversations`.
- `SPYRO_MAX_RUNTIME=node` routes conversation lifecycle REST requests and
  session WebSockets to Studio's Node Agent loop. The launcher keeps Python
  running for settings, workspace, bootstrap, and automation routes not yet
  ported. The Node path now supports queued sends followed by `/run`, base64
  image messages, stale-running-state recovery, filtered event history,
  free-text answers to `ask_user`, and live token-usage state updates.
  Conversation info reports Studio's active model.
- Manual ingress checks passed for create, lookup, message queueing, image event
  serialization, filtered event history, WebSocket replay, delete, and UI load.
  `npm run build` passes in `server/`.
- Node conversations now also expose the workspace operations needed by the
  Canvas file and changes panels: cookie-authenticated static workspace files,
  binary file download and multipart upload, Git status/diff, and bounded bash
  execution. The ingress routes only those implemented endpoints to Studio;
  Python continues to serve the remaining API families and authoritative
  `/server_info`. Node conversation REST calls and WebSockets now validate the
  local session key. The runtime uses Max's confirmation flow instead of
  inheriting Studio's global bypass setting. The launcher routing covers the
  full, static, and Lite development modes.
- The Node conversation adapter also implements individual event reads,
  event counts, runtime status/reprovision responses, final-response reads, title/tag PATCH,
  stable page cursors with status/tag filters, and preserves missing entries in
  batched ID lookups. Node API auth accepts both the desktop Max key and Canvas
  dev key. Focused adapter/store tests cover event reads and counts, metadata writes,
  multi-key auth, batch lookups, and filtered pagination; live checks through
  the Max ingress passed create, runtime lookup, metadata update, read, and
  delete.
- Pause now preserves the interrupted queued turn, persists `paused` status,
  and can resume it through the existing run endpoint. Fork creates an isolated
  idle conversation with copied history and source conversation/event metadata.
  Focused runtime/store/adapter tests cover pause/resume and fork isolation;
  live ingress create/fork/delete checks passed.
- Confirmation policy changes now persist per conversation. The Node runtime
  honors `AlwaysConfirm` through the Canvas approval prompt and supports
  `NeverConfirm` by approving tool requests automatically. Other policy types
  are explicitly rejected until their behavior is implemented.
- The Agent Canvas `POST /condense` route now calls Studio Agent's forced
  context compaction, then persists the reduced message history and rolling
  summary and emits the generated condensation summary as a durable event.
  Active conversations return HTTP 409; focused runtime and HTTP adapter tests
  cover state persistence and route delegation.
- The Agent Canvas `POST /ask_agent` route now makes a stateless, tool-free
  provider request with the latest ten conversation messages and returns the
  response without writing events or changing the conversation's messages or
  execution status. The request shape and state isolation are covered by
  focused Agent and HTTP adapter tests.
- Goal lifecycle is now handled in the Node runtime. Starting a goal runs
  bounded agent iterations, asks the provider for a structured completion
  verdict after each iteration, and streams the contract's `goal` state events.
  Stop waits for the in-flight iteration and marks the goal interrupted;
  interrupted goals resume from their saved iteration. A process restart marks
  an active goal interrupted so Canvas can resume it. Focused tests cover
  completion judgment, stop/resume, event status, and the REST request shape.
  A bounded live ingress check ran a one-iteration, no-tools goal through the
  configured provider; it reached `complete` and the temporary conversation was
  deleted.
- Node workspace Git APIs now include bounded recent commit metadata and
  per-commit changed-file lists, including rename detection. Focused coverage
  uses a temporary two-commit repository; live Max ingress returned valid
  commit and file-change responses for the current project repository.
- The Node runtime now implements the Agent Canvas bash execute/start/stop
  routes and server-level bash event search/read/batch/clear contracts. Command
  events and ordered output are stored in a bounded, mode-0600 local history;
  active commands are marked interrupted after a Node server restart. Both
  conversation-scoped command execution and Studio Agent `bash` tool runs
  write to this history. The endpoints enforce the configured workspace,
  Studio's sandbox policy, session-key authentication, CPU limits, and managed
  shell stop behavior. Vite, full-stack ingress, and static route tests cover
  the Node allowlist.
- Focused workspace adapter coverage now checks authenticated file downloads,
  parent-directory traversal rejection, session-key enforcement, multipart
  uploads, bounded bash execution, working-tree Git changes/diffs, and commit
  history. The Node conversation API also now supports per-conversation model
  switching, preserves the existing history when the agent is rebuilt, and
  reports runtime model switching as supported; credentials remain in the
  existing global config. The full `server` Max adapter suite passes (38
  tests), and `npm run build` passes in `server/`. Real Max UI verification and
  conversation-scoped background bash sessions remain open.
- The Node conversation adapter passes conversation IDs absent from its own
  store through to the Python Agent Server. Unsupported routes on Node-owned
  conversations return an explicit 501 because Python cannot see their state.
  The event socket also proxies Python-owned IDs to Python while Node-owned IDs
  stay on the Node event stream. Regression tests cover both ownership paths
  and the socket message/header relay. Conversation search now merges the
  Python and Node stores into stable cursor pages; count and ID-batch lookups
  include Python-owned records. The server build and Max adapter suite pass
  (45 tests).

This remains an opt-in hybrid, not full capability parity. Unsupported
subroutes on Node-owned conversations remain unavailable; security analyzer,
per-conversation secrets, navigation, and agent-profile
switching still need adapters. Confirmation policies beyond `AlwaysConfirm`
and `NeverConfirm` are also unsupported.
Model/profile settings, profile selection, skills, MCP settings, trajectory
download, and other settings/workspace APIs also remain on Python. User questions currently
render as text in chat without structured option controls. The token adapter
reports provider token counts but does not calculate model cost or
context-window size. The Node workspace adapter still needs real Max UI
verification and conversation-scoped background bash session coverage before
its route allowlist is considered proven. The earlier Vite `fetchModule`
timeout is no longer reproducing: direct requests to `/max/`, `/src/root.tsx`,
and `/src/tailwind.css` now return HTTP 200. These HTTP checks do not exercise
Canvas interactions, so no live UI paths have been counted as passing. The
`control-openhands` verification harness has no active run and launches its own
Python-backed OpenHands stack, so it cannot currently drive this separate
Spyro Node hybrid stack.

## Cutover criteria

- Each parity area has focused behavioral coverage against the actual Node
  service and the Agent Canvas client.
- Existing local conversations can be resumed and retain history and workspace
  state across restarts.
- Every exposed tool has an equivalent implementation or is explicitly hidden
  by capability metadata; Max must not advertise unsupported tools.
- Approval, cancellation, errors, auth failures, and backend recovery remain
  understandable and functional.
- The OpenHands fallback remains selectable until these criteria pass. Remove
  Python startup only after a complete local cutover succeeds.

## Current implementation milestone

Conversation lifecycle and the first workspace API slice are opt-in through
the launcher's `SPYRO_MAX_RUNTIME=node` environment variable. Verify
model/profile settings, question handling, tool approvals, file upload/download,
static previews, Git changes/diffs, terminal behavior, cancellation, auth
failures, and restart recovery against the actual Max UI before widening the
Node route allowlist or changing the default.
