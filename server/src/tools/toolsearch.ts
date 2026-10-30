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
  // Keep clarification and app scaffolding immediately callable. Specialist
  // tools are added on intent or discovered through tool_search.
  "ask_user",
  "template",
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
  "webfetch",
  "read_pdf",
];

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
): Tool {
  return {
    name: "tool_search",
    description:
      "Find and load tools that are not currently available. Only a small core set is loaded by " +
      "default to keep requests fast. Search by what you want to do (e.g. \"github\", \"pdf\", " +
      "\"lsp\", \"image\", \"diagram\", \"project files\", \"team\", \"mcp\"), then call the matching tools normally. Recently " +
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
      const everything = all();
      const unavailable = new Set(["tool_search", ...coreNames()]);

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
