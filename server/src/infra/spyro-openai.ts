import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ChatMessage, ContentPart, Provider, ToolDef, ToolCall } from "../types.js";

const SPYRO_MODEL_ID = "spyro";
const MAX_REQUEST_BYTES = 8 << 20;

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      parts.push(part);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
      } catch {
        reject(new Error("Request body must be valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function parseContent(content: unknown): ChatMessage["content"] {
  if (content == null) return null;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) throw new Error("Message content must be text or an array of content parts.");
  const parts: ContentPart[] = [];
  for (const part of content) {
    if (part?.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
      continue;
    }
    const imageUrl = part?.type === "image_url" ? part.image_url?.url : "";
    const match = typeof imageUrl === "string"
      ? /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(imageUrl)
      : null;
    if (!match) throw new Error("Spyro accepts image content as PNG, JPEG, WEBP, or GIF data URLs.");
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > 3 * 1024 * 1024) throw new Error("Each image must be 3 MB or smaller.");
    parts.push({ type: "image", media_type: match[1], data: bytes.toString("base64") });
  }
  return parts;
}

function parseMessages(input: unknown): ChatMessage[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 256) {
    throw new Error("Provide between 1 and 256 messages.");
  }
  return input.map((message: any) => {
    if (!message || !["system", "user", "assistant", "tool"].includes(message.role)) {
      throw new Error("Message role must be system, user, assistant, or tool.");
    }
    const parsed: ChatMessage = {
      role: message.role,
      content: parseContent(message.content),
    };
    if (typeof message.tool_call_id === "string") parsed.tool_call_id = message.tool_call_id;
    if (typeof message.name === "string") parsed.name = message.name;
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      parsed.tool_calls = message.tool_calls.map((call: any): ToolCall => {
        if (call?.type !== "function" || typeof call.function?.name !== "string") {
          throw new Error("Assistant tool calls must use the function format.");
        }
        let args: unknown = call.function.arguments ?? "{}";
        if (typeof args === "string") {
          try { args = JSON.parse(args); } catch { throw new Error("Tool call arguments must be valid JSON."); }
        }
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          throw new Error("Tool call arguments must be a JSON object.");
        }
        return {
          id: typeof call.id === "string" && call.id ? call.id : `call_${randomBytes(6).toString("hex")}`,
          name: call.function.name,
          arguments: args as Record<string, any>,
        };
      });
    }
    return parsed;
  });
}

function parseTools(input: unknown): ToolDef[] {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > 256) throw new Error("Tools must be an array with at most 256 entries.");
  return input.map((tool: any) => {
    const fn = tool?.type === "function" ? tool.function : null;
    if (!fn || typeof fn.name !== "string") throw new Error("Tools must use the function format.");
    return {
      name: fn.name,
      description: typeof fn.description === "string" ? fn.description : "",
      parameters: fn.parameters && typeof fn.parameters === "object" ? fn.parameters : { type: "object", properties: {} },
    };
  });
}

function normaliseUsage(usage: Record<string, any> = {}) {
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.prompt_eval_count ?? 0) || 0;
  const completion = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.eval_count ?? 0) || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: Number(usage.total_tokens) || prompt + completion,
  };
}

function sendError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.write(`data: ${JSON.stringify({ error: { message, type: "server_error" } })}\n\n`);
    res.end("data: [DONE]\n\n");
    return;
  }
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ error: { message, type: status === 400 ? "invalid_request_error" : "server_error" } }));
}

/** Serve a loopback-only OpenAI chat-completions facade over Spyro's active provider. */
export async function handleSpyroOpenAIRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getProvider: () => Provider,
  isLoopback: (address: string | undefined) => boolean,
): Promise<boolean> {
  const path = new URL(req.url || "/", "http://localhost").pathname;
  if (path !== "/v1/models" && path !== "/v1/chat/completions") return false;
  if (!isLoopback(req.socket.remoteAddress)) {
    sendError(res, 403, "Spyro's model bridge is available on this machine only.");
    return true;
  }
  if (req.method === "GET" && path === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({
      object: "list",
      data: [{ id: SPYRO_MODEL_ID, object: "model", created: 0, owned_by: "spyro" }],
    }));
    return true;
  }
  if (req.method !== "POST" || path !== "/v1/chat/completions") {
    res.writeHead(405, { Allow: path === "/v1/models" ? "GET" : "POST" });
    res.end();
    return true;
  }

  let body: any;
  let messages: ChatMessage[];
  let tools: ToolDef[];
  try {
    body = await readJson(req);
    messages = parseMessages(body.messages);
    tools = parseTools(body.tools);
  } catch (error: any) {
    sendError(res, 400, error?.message || "Invalid chat-completions request.");
    return true;
  }

  const stream = body.stream !== false;
  const id = `chatcmpl-${randomBytes(12).toString("hex")}`;
  const created = Math.floor(Date.now() / 1000);
  const model = SPYRO_MODEL_ID;
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  let text = "";
  let reasoning = "";
  let toolCalls: ToolCall[] = [];
  let usage: Record<string, any> = {};

  try {
    if (stream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] })}\n\n`);
    }
    for await (const chunk of getProvider().chat(messages, tools, controller.signal)) {
      if (chunk.type === "text") {
        text += chunk.text;
        if (stream) res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { content: chunk.text }, finish_reason: null }] })}\n\n`);
      } else if (chunk.type === "reasoning") {
        reasoning += chunk.text;
        if (stream) res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { reasoning_content: chunk.text }, finish_reason: null }] })}\n\n`);
      } else if (chunk.type === "tool_calls") {
        toolCalls = chunk.toolCalls;
      } else if (chunk.type === "usage") {
        usage = chunk.usage;
      }
    }

    const tokenUsage = normaliseUsage(usage);
    if (stream) {
      toolCalls.forEach((call, index) => {
        res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { tool_calls: [{ index, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) } }] }, finish_reason: null }] })}\n\n`);
      });
      const finish = toolCalls.length ? "tool_calls" : "stop";
      res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage: tokenUsage })}\n\n`);
      res.end("data: [DONE]\n\n");
    } else {
      const message: Record<string, any> = { role: "assistant", content: text || null };
      if (reasoning) message.reasoning_content = reasoning;
      if (toolCalls.length) {
        message.tool_calls = toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
        }));
      }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        id, object: "chat.completion", created, model,
        choices: [{ index: 0, message, finish_reason: toolCalls.length ? "tool_calls" : "stop" }],
        usage: tokenUsage,
      }));
    }
  } catch (error: any) {
    sendError(res, 502, error?.message || "Spyro's configured model request failed.");
  }
  return true;
}
