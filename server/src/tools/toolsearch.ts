import type { Tool } from "./types.js";

/**
 * Builder tools that are always offered in build mode.
 *
 * Sending all ~49 schemas on every request costs ~12 kB of JSON and, far worse,
 * dominates the time-to-first-byte on small local models — measured at 181 s for
 * qwen2.5-coder:1.5b. These are the ones a run cannot proceed without.
 */
export const CORE_TOOLS = [
  // These must match the registered tool names exactly. A name that is not
  // registered is simply filtered out of visibleTools(), so the model is told
  // a tool exists that it can never see — while the real tool stays hidden.
  "read_file",
  "write_file",
  "edit_file",
  "bash",
  "list_dir",
  "glob",
  "grep",
  "todo_write",
  "project_memory",
  // Keep clarification and app scaffolding immediately callable. Specialist
  // tools are added on intent or discovered through tool_search.
  "ask_user",
  "template",
  "pty_shell",
];

/** Small general-chat set; project and specialist tools load only on demand. */
export const ASSISTANT_CORE_TOOLS = [
  // Lightweight project orientation tools let Ask work across a selected
  // project immediately, without loading the full coding tool catalogue.
  "read_file",
  "write_file",
  "list_dir",
  "glob",
  "grep",
  "edit_file",
  "web_search",
  "search_web_and_images",
  "webfetch",
  "read_pdf",
  "project_memory",
];

// n8n exposes a large MCP catalog, while the generic search intentionally
// returns at most eight matches. Keep workflow-building tools discoverable as
// a coherent pack so a broad search for "n8n workflow" cannot hide the write
// and validation operations behind read/execute matches.
const N8N_WORKFLOW_TOOLS = [
  "search_projects",
  "search_folders",
  "search_workflows",
  "get_workflow_details",
  "search_nodes",
  "get_node_types",
  "get_workflow_best_practices",
  "get_workflow_sdk_reference",
  "validate_node_config",
  "validate_workflow",
  "create_workflow_from_code",
  "update_workflow",
  "test_workflow",
  "list_credentials",
  "explore_node_resources",
  "search_n8n_skills",
  "get_skill",
].map((name) => `mcp__n8n__${name}`);

const N8N_AGENT_TOOLS = [
  "search_projects",
  "search_agents",
  "get_agent",
  "create_agent",
  "mutate_agent",
  "validate_agent",
  "call_agent",
  "get_agent_builder_reference",
  "discover_agent_assets",
  "verify_agent_mcp_server",
  "update_agent_integration",
  "publish_agent",
  "unpublish_agent",
  "search_n8n_skills",
  "get_skill",
].map((name) => `mcp__n8n__${name}`);

const N8N_AGENT_WORKFLOW_TOOLS = [
  "search_projects",
  "search_folders",
  "search_workflows",
  "get_workflow_details",
  "search_nodes",
  "get_node_types",
  "get_workflow_best_practices",
  "get_workflow_sdk_reference",
  "validate_node_config",
  "validate_workflow",
  "create_workflow_from_code",
  "update_workflow",
  "test_workflow",
  "list_credentials",
  "search_agents",
  "get_agent",
  "create_agent",
  "mutate_agent",
  "validate_agent",
  "call_agent",
  "get_agent_builder_reference",
  "discover_agent_assets",
  "update_agent_integration",
  "search_n8n_skills",
  "get_skill",
].map((name) => `mcp__n8n__${name}`);

/** Add only large specialist schemas that match the current request. */
export function intentTools(request: string): string[] {
  const text = request.toLowerCase();
  const names: string[] = [];
  const add = (name: string) => { if (!names.includes(name)) names.push(name); };

  if (/\b(run|launch|start|open|preview|play|game|website|web\s*app|site|program|server)\b/.test(text)) {
    add("run_project");
    add("browser");
  }
  if (/\b(team|collaborat(?:e|ion)|parallel agents?|subagents?|delegate)\b/.test(text)) add("team");
  if (/\b(spreadsheet|excel|xlsx|workbook)\b/.test(text)) add("create_spreadsheet");
  if (/\b(presentation|powerpoint|slides|slide deck)\b/.test(text)) add("create_presentation");
  if (/\b(word document|writer document|odt|docx|letter|resume|report|proposal)\b/.test(text)) {
    add("create_writer_document");
    if (/\b(report|proposal)\b/.test(text)) add("create_draw_report");
  }
  if (/\b(zip|archive|compress files)\b/.test(text)) add("create_zip");
  if (/\b(image|illustration|photo|sprite|texture|logo|icon|artwork|asset generation)\b/.test(text)) add("generate_image");
  if (/\b(desktop app|gui|graphical interface|mouse|keyboard|screenshot|visible application)\b/.test(text)) add("computer_use");
  if (/\b(task board|persistent task|task_create|task_list|task_update)\b/.test(text)) add("task");
  if (/\b(research|compare|comparison|latest|news|sources?|citations?|cite|study|deep dive|overview|tutorial|best .*(options|tools|ways|practices)|what are the|pros and cons)\b/.test(text)) {
    add("research_bundle");
    add("web_search");
    add("search_web_and_images");
    add("scrape_web_page");
  }
  if (/\b(brag|launch video|demo video|promo video|show what i built|shareable video|product video)\b/.test(text)) {
    add("make_brag_video");
    add("make_promo_video");
  }
  if (/\b(public api|free api|api for|which api|find an api|api to pull|pull data from|weather api|news api|crypto api|stock api|movie api|rest api|open api)\b/.test(text)) {
    add("search_public_apis");
    add("web_search");
  }
  if (/\b(llm api|free llm|ai api|chatbot api|openai compatible|inference api|model api|gemini api|groq api|openrouter free)\b/.test(text)) {
    add("search_free_llm_apis");
    add("web_search");
  }
  if (/\b(pty|tty|interactive terminal|real terminal|repl|shell session|pseudo[- ]?terminal|not a tty)\b/.test(text)) {
    add("pty_shell");
  }

  // Make n8n authoring available before the model needs to discover it. When
  // the user explicitly names n8n, or describes an automation/workflow, include
  // the relevant build tools in this turn's initial catalog. Agent-plus-
  // workflow requests get both sets; standalone agent requests get agent tools.
  const mentionsN8n = /\bn8n\b/.test(text);
  const mentionsAutomation = /\b(workflow|workflows|automation|automations)\b/.test(text);
  const mentionsAgent = /\b(agent|agents)\b/.test(text);
  if (mentionsAutomation && mentionsAgent) {
    for (const name of N8N_AGENT_WORKFLOW_TOOLS) add(name);
  } else if (mentionsN8n && mentionsAgent) {
    for (const name of N8N_AGENT_TOOLS) add(name);
  } else if (mentionsN8n || mentionsAutomation) {
    for (const name of N8N_WORKFLOW_TOOLS) add(name);
  }
  return names;
}

export interface CatalogueEntry {
  name: string;
  description: string;
}

/**
 * Build the lazy-loading tool.
 *
 * The model sees the current mode's core tools plus this one. Calling it
 * reveals matching tools that are not currently available.
 */
export function makeToolSearch(
  all: () => Tool[],
  activate: (names: string[]) => string[],
  coreNames: () => string[] = () => CORE_TOOLS,
  available: (tool: Tool) => boolean = () => true,
): Tool {
  return {
    name: "tool_search",
    description:
      "Find and load tools that are not currently available. Only a small core set is loaded by " +
      "default to keep requests fast. Search by what you want to do (e.g. \"github\", \"pdf\", " +
      "\"lsp\", \"image\", \"diagram\", \"project files\", \"team\", \"mcp\", \"research\", \"pty terminal\"). For n8n use a targeted query: \"n8n workflow builder create\", \"n8n agent builder\", or \"n8n agent workflow builder\" when both are needed. Then call the loaded tools normally. Recently " +
      "loaded tools stay available; search again if a tool is no longer loaded.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "What you want the tool to do, or a keyword to match against.",
        },
      },
      required: ["query"],
    },
    requiresApproval: false,
    async execute(args: { query: string }) {
      const q = (args?.query || "").trim();
      if (!q) return "Provide a query.";

      const ql = q.toLowerCase();
      const everything = all().filter(available);
      const unavailable = new Set(["tool_search", ...coreNames()]);

      // Treat n8n as a capability namespace, not a text match. The general
      // scorer is capped at eight results and tends to return search/execute
      // tools first, which previously caused the model to miss create/update.
      if (/\bn8n\b/.test(ql) && /\b(agent|agents)\b/.test(ql) && /\b(workflow|workflows|automation|automations)\b/.test(ql)) {
        const byName = new Map(everything.map((tool) => [tool.name, tool]));
        const selected = N8N_AGENT_WORKFLOW_TOOLS.map((name) => byName.get(name)).filter((tool): tool is Tool => !!tool);
        if (selected.length) {
          const names = selected.map((tool) => tool.name);
          const newly = activate(names);
          return `Loaded ${names.length} n8n agent-and-workflow building tool(s): ${names.join(", ")}\n\nThis pack supports building and validating both an n8n agent and its workflow. Newly activated: ${newly.join(", ") || "none; already active"}.`;
        }
      }
      if (/\bn8n\b/.test(ql) && /\b(agent|agents)\b/.test(ql)) {
        const byName = new Map(everything.map((tool) => [tool.name, tool]));
        const selected = N8N_AGENT_TOOLS.map((name) => byName.get(name)).filter((tool): tool is Tool => !!tool);
        if (selected.length) {
          const names = selected.map((tool) => tool.name);
          const newly = activate(names);
          return `Loaded ${names.length} n8n agent tool(s): ${names.join(", ")}\n\nUse these discovered agent tools for n8n agent tasks. Newly activated: ${newly.join(", ") || "none; already active"}.`;
        }
      }
      if (/\bn8n\b/.test(ql) && /\b(workflow|workflows|automation|automations|build|create|edit|update)\b/.test(ql)) {
        const byName = new Map(everything.map((tool) => [tool.name, tool]));
        const selected = N8N_WORKFLOW_TOOLS.map((name) => byName.get(name)).filter((tool): tool is Tool => !!tool);
        if (selected.length) {
          const names = selected.map((tool) => tool.name);
          const newly = activate(names);
          return `Loaded ${names.length} n8n workflow-building tool(s): ${names.join(", ")}\n\nThis pack includes workflow creation/update and validation. Newly activated: ${newly.join(", ") || "none; already active"}.`;
        }
      }

      const scored = everything
        .filter((t) => !unavailable.has(t.name))
        .map((t) => {
          const d = (t.description || "").toLowerCase();
          const n = t.name.toLowerCase();
          let s = -1;
          if (n === ql) s = 100;
          else if (n.includes(ql)) s = 80;
          else if (d.includes(ql)) s = 60;
          else {
            // subsequence match, so "pdf" finds readPdf, "gh" finds github_pr_list
            let i = 0;
            for (const ch of n) if (ch === ql[i]) i++;
            if (i === ql.length && ql.length >= 2) s = 40;
            else {
              const words = ql.split(/\s+/).filter(Boolean);
              const hits = words.filter((w) => n.includes(w) || d.includes(w)).length;
              if (hits) s = 20 + hits * 5;
            }
          }
          return { t, s };
        })
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, 8);

      if (scored.length === 0) {
        const available = everything
          .filter((t) => !unavailable.has(t.name))
          .map((t) => t.name);
        return (
          `No tool matched "${q}".\n\nAvailable tools you can search for:\n` +
          available.join(", ")
        );
      }

      const names = scored.map((x) => x.t.name);
      const newly = activate(names);
      const lines = scored.map((x) => `  ${x.t.name} — ${x.t.description.split("\n")[0]}`);

      return (
        `Loaded ${names.length} tool(s): ${names.join(", ")}\n\n` +
        `${lines.join("\n")}\n\n` +
        (newly.length
          ? `Newly activated: ${newly.join(", ")}`
          : "These were already active.") +
        "\n\nCall them normally now."
      );
    },
  };
}
