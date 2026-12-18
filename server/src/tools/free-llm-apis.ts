import type { Tool } from "./types.js";

type FreeLlmApi = {
  section: string; // Provider APIs / Inference providers
  provider: string;
  providerUrl: string;
  notes: string;
  baseUrls: string[];
  model: string;
  context: string;
  maxOutput: string;
  modality: string;
  rateLimit: string;
};

let cache: { at: number; entries: FreeLlmApi[] } | null = null;
const CACHE_MS = 10 * 60 * 1000;
const SOURCE = "https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/README.md";

function clean(s: string) { return s.replace(/\s+/g, " ").trim(); }

function parse(md: string): FreeLlmApi[] {
  const lines = md.split(/\r?\n/);
  let section = "";
  let provider = "";
  let providerUrl = "";
  let notes: string[] = [];
  let baseUrls: string[] = [];
  const out: FreeLlmApi[] = [];

  const flushProvider = () => { /* nothing */ };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h2 = line.match(/^##\s+(.+)/);
    if (h2) {
      const t = h2[1].trim();
      if (/provider apis/i.test(t) || /inference providers/i.test(t)) section = t;
      continue;
    }
    const h3 = line.match(/^###\s+\[([^\]]+)\]\(([^)]+)\)/);
    if (h3) {
      provider = clean(h3[1]);
      providerUrl = h3[2].trim();
      notes = [];
      baseUrls = [];
      continue;
    }
    if (!provider) continue;
    const base = line.match(/^(?:.*Base URL:\s*)`([^`]+)`/i) || line.match(/^Base URL:\s*`([^`]+)`/i);
    if (base) { baseUrls.push(base[1].trim()); continue; }
    if (line.startsWith("|") && line.includes("|")) {
      // table row
      if (/^\|\s*-+/.test(line)) continue;
      const cols = line.split("|").map((c) => clean(c.replace(/`/g, ""))).filter((_, idx, arr) => !(idx === 0 || idx === arr.length - 1));
      if (cols.length < 2) continue;
      const [model, context = "", maxOutput = "", modality = "", rateLimit = ""] = cols;
      if (!model || /^model name/i.test(model)) continue;
      out.push({
        section: section || "LLM APIs",
        provider,
        providerUrl,
        notes: clean(notes.join(" ")).slice(0, 280),
        baseUrls: [...baseUrls],
        model,
        context,
        maxOutput,
        modality,
        rateLimit,
      });
      continue;
    }
    // notes line (non-empty, non-table, non-heading)
    if (line.trim() && !line.startsWith("<") && !line.startsWith("---") && !line.startsWith("[^") && !line.startsWith("|")) {
      notes.push(line.trim());
    }
  }
  return out;
}

async function load(signal?: AbortSignal): Promise<FreeLlmApi[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.entries;
  const res = await fetch(SOURCE, { signal, headers: { "User-Agent": "spyro-studio" } });
  if (!res.ok) throw new Error(`Free LLM APIs fetch failed (${res.status})`);
  const md = await res.text();
  const entries = parse(md);
  if (entries.length < 10) throw new Error("Free LLM APIs parse failed (too few entries).");
  cache = { at: Date.now(), entries };
  return entries;
}

function score(e: FreeLlmApi, q: string): number {
  const hay = `${e.provider} ${e.model} ${e.modality} ${e.notes} ${e.section} ${e.baseUrls.join(" ")}`.toLowerCase();
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  let s = 0;
  for (const t of terms) {
    if (e.provider.toLowerCase().includes(t)) s += 5;
    if (e.model.toLowerCase().includes(t)) s += 5;
    if (e.modality.toLowerCase().includes(t)) s += 3;
    if (hay.includes(t)) s += 1;
  }
  if (/openai/.test(e.notes.toLowerCase()) || e.baseUrls.some((u) => /openai|\/v1/.test(u))) s += 0.3;
  if (/no credit card|no api key|free/i.test(e.notes)) s += 0.2;
  return s;
}

export const searchFreeLlmApisTool: Tool = {
  name: "search_free_llm_apis",
  description: "Search the mnfst/awesome-free-llm-apis catalog for free LLM inference APIs/providers. Use when building an app/site that needs AI features (chatbot, summarizer, generator, etc.) and you need a free/low-cost LLM API endpoint/model. Returns provider, base URL, model, limits, modality, notes.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "What you need (e.g. 'openai compatible no key', 'vision', 'gemini', 'fast chat', 'free reasoning')." },
      limit: { type: "number", description: "Max results (default 8, max 20)." },
      openaiCompatibleOnly: { type: "boolean", description: "Prefer/only OpenAI-compatible endpoints." },
    },
    required: ["query"],
  },
  async execute(args, ctx) {
    if (ctx.signal?.aborted) return "Cancelled.";
    const query = String(args.query || "").trim();
    if (!query) return "query is required.";
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 8));
    const openaiOnly = Boolean(args.openaiCompatibleOnly);
    let entries: FreeLlmApi[];
    try { entries = await load(ctx.signal); } catch (err: any) { return `Could not load free LLM APIs catalog: ${err?.message || String(err)}`; }
    let matches = entries.filter((e) => {
      if (openaiOnly) {
        const ok = e.baseUrls.some((u) => /\/v1\b/.test(u)) || /openai-compatible/i.test(e.notes);
        if (!ok) return false;
      }
      return score(e, query) > 0;
    });
    matches.sort((a, b) => score(b, query) - score(a, query) || a.provider.localeCompare(b.provider));
    // dedupe by provider+model
    const seen = new Set<string>();
    matches = matches.filter((m) => { const k = m.provider + "::" + m.model; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
    if (!matches.length) {
      // looser
      const q = query.toLowerCase();
      matches = entries.filter((e) => `${e.provider} ${e.model} ${e.notes} ${e.modality}`.toLowerCase().includes(q)).slice(0, limit);
      if (!matches.length) return `No free LLM APIs found for "${query}". Try keywords like openai compatible, gemini, groq, vision, reasoning, no key.`;
    }
    const lines = [
      `Free LLM API matches for "${query}" (source: mnfst/awesome-free-llm-apis):`,
      "",
      ...matches.map((e, i) => `${i + 1}. ${e.provider} — ${e.model} [${e.section}]\n   - Provider: ${e.providerUrl}\n   - Base URL(s): ${e.baseUrls.join(" | ") || "(see provider docs)"}\n   - Context: ${e.context} | Max output: ${e.maxOutput} | Modality: ${e.modality}\n   - Rate limit: ${e.rateLimit || "see notes"}\n   - Notes: ${e.notes || "see provider page"}`),
      "",
      "Tip: confirm current terms/rate limits. Many require a free API key; some use data for training or are non-commercial. Prefer OpenAI-compatible endpoints for easy app integration.",
    ];
    return lines.join("\n");
  },
};
