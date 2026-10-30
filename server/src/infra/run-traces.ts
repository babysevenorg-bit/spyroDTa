import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface RunTrace {
  schemaVersion: 1;
  id: string;
  startedAt: string;
  durationMs: number;
  model: string;
  inputChars: number;
  imageCount: number;
  outcome: "completed" | "error" | "cancelled";
  errorCount: number;
  modelCalls: number;
  firstTextMs: number | null;
  contextChars: number[];
  toolSchemaChars: number[];
  toolCounts: Record<string, number>;
  toolDurationMs: Record<string, number>;
  toolOutputChars: Record<string, number>;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  cost: number;
  costReported: boolean;
}

/**
 * Store metadata-only traces locally. Prompts, model responses, tool arguments,
 * tool output, workspace paths, and credentials are deliberately excluded.
 */
export async function appendRunTrace(trace: RunTrace): Promise<void> {
  if (process.env.SPYRO_DISABLE_RUN_TRACES === "1") return;

  const dir = join(homedir(), ".claude-free", "traces");
  const day = trace.startedAt.slice(0, 10);
  try {
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, `${day}.jsonl`), `${JSON.stringify(trace)}\n`, "utf8");
  } catch (err) {
    // Observability must never interrupt an agent run.
    console.warn("[run-trace] could not write local trace:", err instanceof Error ? err.message : String(err));
  }
}
