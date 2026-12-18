---
name: n8n-workflows
description: Build, inspect, edit, and test n8n workflow automations and AI agents from Spyro using connected n8n MCP tools.
---

# n8n workflows from Spyro

Use this skill when the user asks Spyro to find a practical automation opportunity, create, inspect, change, test, publish, use, or troubleshoot an n8n workflow or AI agent.

## Connect and discover

- For workflow builds, search `tool_search` for `n8n workflow builder create` to load the complete workflow authoring and validation tool set. For standalone n8n agent builds, search for `n8n agent builder`. For a request that needs both an agent and its workflow, search for `n8n agent workflow builder` to load both tool sets together.
- Treat the tool search as capped for broad queries. Do not conclude that a write operation is unavailable from a generic list of search/execute tools; run the targeted builder search and inspect its results first.
- If no n8n tools are available, point the user to **Home → Connectors → n8n workflows**. Ask them to enable MCP in n8n and provide its MCP API key there; do not ask them to paste the key into chat.
- Use the exact operation exposed by the connected server. Do not invent an n8n tool name or claim an operation succeeded without a successful result.
- Keep n8n work on n8n MCP. Do not substitute `webfetch`, generic web tools, hand-written export JSON, or local project files for a requested n8n operation. If targeted discovery truly lacks the needed MCP operation, explain that specific gap before offering another route.

## Plan and edit

- Inspect the target workflow and its current nodes and connections before changing it.
- Translate the request into a clear goal, trigger, input, node/agent sequence, data mapping, and intended outcome. Ask only for details that block a safe, correct result; otherwise make reasonable choices and state them in the handoff.
- Think through the user's real-life routine, not just the graph: when the work starts, what useful result they need, where that result should appear, what happens when input is missing or a node fails, and whether a human should review the result.
- Choose the runtime from the data boundary. If local files or desktop resources are required, prefer the user's reachable self-hosted n8n and verify its filesystem permissions/mounts. If only cloud services are involved, a remote n8n instance is usually simpler. For local-plus-cloud workflows, a local n8n can use cloud app nodes when it has network access and configured credentials; verify that incoming cloud triggers can reach the runtime. Do not promise cross-boundary access without checking it. If the request doesn't make the preferred runtime clear, use the connected n8n instance and explain the choice rather than making the user learn infrastructure terms.
- Make the communication path part of the design: say how the user supplies input and receives results or approvals. Use the requested channel's n8n trigger/action nodes and existing credentials. Never paste secrets into chat or workflow parameters.
- Create or update the requested workflow or agent with n8n tools. Preserve unrelated workflows, credentials, settings, and node configuration.
- For agent requests, configure its instructions, model/provider, tools, and integrations only when supported by discovered tools and available credentials. Never invent credentials or claim an integration is connected when it is not.
- Never request or expose credential secrets in workflow parameters. Refer to an existing n8n credential by its configured name or ask the user to create one in n8n.
- A local n8n workflow executes on the n8n host or container; Spyro does not need shell access in Ask Chat to author it through n8n MCP. Verify the requested paths are available and permitted to the n8n runtime, including container mounts and file-access restrictions, before claiming local file operations will work. For cloud n8n, do not treat its own restricted/ephemeral filesystem as the user's computer. Check current node/version availability before using local-folder watch triggers; they may be unavailable or disabled by default for security.
- Carry the workflow through the lifecycle the user requests: build it, validate it, test it with safe data, help configure its real trigger and credentials, and explain how to use its output in the user's routine. Do not stop at “the draft is saved” when the user asked for a working automation.
- Save workflows and agents as drafts by default. A direct request to make a workflow live, run automatically, or handle a daily routine authorizes activating that workflow after safe validation; report the activation clearly. Treat external sends, posts, purchases, and other consequential actions as separate side effects that need explicit authorization and appropriate human review.

## Media generation workflows

- Distinguish creating a new video from editing an existing timeline. Use a video-generation service such as MoneyPrinterTurbo for topic-to-video production; use the connected video editor for timeline edits. Do not imply Spyro's OpenChatCut connection generates scripts, footage, or voiceovers by itself.
- For a short-video pipeline, map the user's request into stages such as topic/intake, script and footage settings, generation, task-status polling, output storage, and review. Add batch variants only when requested, and make each output traceable to its input topic and settings.
- Before wiring an external generator, confirm that the service is installed and reachable from the n8n process. Inspect that running version's API documentation/OpenAPI schema and use its actual endpoints, request fields, task states, and output format. Do not copy guessed API shapes or assume a local URL is reachable from Docker.
- Keep provider keys in named n8n credentials. Never put secrets in node parameters, workflow expressions, prompts, or generated workflow code. If generation depends on a paid provider, identify the required credential and ask the user to configure it in n8n.
- Store generated media in a location the user's workflow can access and return a useful output reference (file path or URL) plus generation status. Do not claim a render completed unless the service reports success and the output is present.
- Treat upload/publishing as a separate side effect from generation. Leave generated outputs for review, and only add or run TikTok, Instagram, YouTube, or other publishing steps when the user explicitly asks; require the appropriate platform credential and preserve a human review gate before publication.

## Verify and report

- Re-read the saved workflow after edits and verify its nodes and connections against the requested outcome.
- Use n8n's validation tools when available. Run a test only when the user asks, or when it is clearly a safe, non-production test within their request. For external side effects, use a manual/test trigger or test data and explain the expected impact first.
- For agents, validate the draft and use an agent test/run tool only when the user asks for a test. Keep publishing separate from testing.
- For daily use, give a short operating handoff: what starts the workflow, what it does, where to find its result, how to run it manually if supported, how to tell it failed, and how to pause or change it. For event or schedule triggers, confirm the workflow is active and the trigger is configured before saying it will run automatically.
- Report the workflow or agent name, what was created/configured, what validation or test actually ran and its result, any missing credential/setup, and concrete steps the user can follow to test or use it in n8n. Distinguish saved drafts from published/active items and tested runs. Never claim publication or a live daily routine unless n8n confirmed it.
