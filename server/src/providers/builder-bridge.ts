import type { ToolDef } from "../types.js";

export function normalizeBuilderTools(source: unknown): ToolDef[] {
  if (!Array.isArray(source)) return [];
  return source.map((raw: any) => {
    if (!raw || typeof raw !== "object") return null;
    const definition = raw.function && typeof raw.function === "object" ? raw.function : raw;
    return {
      name: String(definition.name || raw.name || "").trim(),
      description: String(definition.description || raw.description || ""),
      parameters: raw.input_schema || definition.parameters || raw.parameters || { type: "object", properties: {} },
    };
  }).filter((tool: ToolDef | null): tool is ToolDef => !!tool?.name);
}
