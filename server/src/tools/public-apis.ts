import type { Tool } from "./types.js";

type PublicApi = {
  category: string;
  name: string;
  description: string;
  auth: string;
  https: string;
  cors: string;
  url: string;
};

let cache: { at: number; apis: PublicApi[] } | null = null;
const CACHE_MS = 10 * 60 * 1000;
const SOURCE = "https://raw.githubusercontent.com/public-apis/public-apis/master/README.md";

function parseApis(md: string): PublicApi[] {
  const lines = md.split(/\r?\n/);
  let category = "";
  const out: PublicApi[] = [];
  for (const line of lines) {
    const h = line.match(/^###\s+(.+?)\s*$/);
    if (h) { category = h[1].trim(); continue; }
    if (!line.startsWith("|")) continue;
    // | [API](url) | Desc | Auth | HTTPS | CORS |
    const m = line.match(/^\|\s*\[([^\]]+)\]\((https?:\/\/[^)]+)\)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|/);
    if (!m) continue;
    const [, name, url, description, auth, https, cors] = m;
    if (!name || name.toLowerCase() === "api") continue;
    out.push({
      category,
      name: name.trim(),
      description: description.trim(),
      auth: auth.trim() || "No",
      https: https.trim(),
      cors: cors.trim(),
      url: url.trim(),
    });
  }
  return out;
}

async function loadApis(signal?: AbortSignal): Promise<PublicApi[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.apis;
  const res = await fetch(SOURCE, { signal, headers: { "User-Agent": "spyro-studio" } });
  if (!res.ok) throw new Error(`Public APIs fetch failed (${res.status})`);
  const md = await res.text();
  const apis = parseApis(md);
  if (apis.length < 100) throw new Error("Public APIs list parse failed (too few entries).");
  cache = { at: Date.now(), apis };
  return apis;
}

function score(api: PublicApi, q: string): number {
  const hay = `${api.name} ${api.description} ${api.category}`.toLowerCase();
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  let s = 0;
  for (const t of terms) {
    if (api.name.toLowerCase().includes(t)) s += 5;
    if (api.category.toLowerCase().includes(t)) s += 3;
    if (api.description.toLowerCase().includes(t)) s += 2;
    if (hay.includes(t)) s += 1;
  }
  // bonus for no-auth + https
  if (api.auth.toLowerCase() === "no") s += 0.5;
  if (api.https.toLowerCase() === "yes") s += 0.25;
  return s;
}

export const searchPublicApisTool: Tool = {
  name: "search_public_apis",
  description: "Search the public-apis/public-apis catalog for free/public APIs (by keyword/category). Use this when building an app that needs to pull data from an external API and you need a suitable API endpoint/source. Returns API name, URL, auth, HTTPS, CORS, category, description.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "What you need (e.g. 'weather', 'crypto prices', 'news', 'country flags', 'movies')." },
      category: { type: "string", description: "Optional category filter (e.g. Weather, Finance, News, Animals)." },
      limit: { type: "number", description: "Max results (default 8, max 20)." },
      noAuthOnly: { type: "boolean", description: "Only APIs with no auth." },
      httpsOnly: { type: "boolean", description: "Only HTTPS APIs (default true)." },
    },
    required: ["query"],
  },
  async execute(args, ctx) {
    if (ctx.signal?.aborted) return "Cancelled.";
    const query = String(args.query || "").trim();
    if (!query) return "query is required.";
    const category = String(args.category || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 8));
    const noAuthOnly = Boolean(args.noAuthOnly);
    const httpsOnly = args.httpsOnly !== false; // default true

    let apis: PublicApi[];
    try {
      apis = await loadApis(ctx.signal);
    } catch (err: any) {
      return `Could not load public APIs catalog: ${err?.message || String(err)}`;
    }

    let matches = apis.filter((api) => {
      if (category && !api.category.toLowerCase().includes(category)) return false;
      if (noAuthOnly && api.auth.toLowerCase() !== "no") return false;
      if (httpsOnly && api.https.toLowerCase() !== "yes") return false;
      return score(api, query) > 0;
    });
    matches.sort((a, b) => score(b, query) - score(a, query) || a.name.localeCompare(b.name));
    matches = matches.slice(0, limit);

    if (!matches.length) {
      // fallback: looser
      const loose = apis.filter((api) => `${api.name} ${api.description} ${api.category}`.toLowerCase().includes(query.toLowerCase())).slice(0, limit);
      if (!loose.length) return `No public APIs found for "${query}". Try a broader keyword (e.g. weather, finance, news, sports, geocoding).`;
      matches = loose;
    }

    const lines = [
      `Public APIs matches for "${query}" (source: public-apis/public-apis):`,
      "",
      ...matches.map((api, i) => `${i + 1}. ${api.name} [${api.category}]\n   - URL: ${api.url}\n   - Desc: ${api.description}\n   - Auth: ${api.auth} | HTTPS: ${api.https} | CORS: ${api.cors}`),
      "",
      "Tip: prefer HTTPS + no-auth APIs for quick prototypes. Confirm rate limits/terms before production use.",
    ];
    return lines.join("\n");
  },
};
