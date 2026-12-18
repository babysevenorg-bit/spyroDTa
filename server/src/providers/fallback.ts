import type { ChatChunk, ChatMessage, Provider, ToolDef } from "../types.js";

export class FallbackProvider implements Provider {
  name: string;
  model: string;
  constructor(private providers: Provider[]) {
    if (!providers.length) throw new Error("FallbackProvider needs at least one provider");
    this.name = providers[0].name;
    this.model = providers.map(p => p.model).join(" -> ");
  }
  async *chat(messages: ChatMessage[], tools: ToolDef[], signal?: AbortSignal): AsyncGenerator<ChatChunk> {
    let lastErr: any;
    for (let i = 0; i < this.providers.length; i++) {
      const p = this.providers[i];
      try {
        const iter = p.chat(messages, tools, signal);
        let yielded = false;
        for await (const chunk of iter) {
          yielded = true;
          yield chunk;
        }
        return;
      } catch (e: any) {
        lastErr = e;
        const msg = String(e?.message || e);
        const retryable = /429|rate.?limit|timeout|503|502|504|temporar|overloaded|unavailable/i.test(msg);
        if (!retryable || i === this.providers.length - 1) throw e;
        // fall through to next provider
        console.log(`[provider-fallback] ${p.name}/${(p as any).model || ''} failed (${msg.slice(0,120)}), trying next provider`);
      }
    }
    throw lastErr || new Error("All providers failed");
  }
}
