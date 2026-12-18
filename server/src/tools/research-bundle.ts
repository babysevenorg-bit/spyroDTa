import type { Tool } from "./types.js";
import { findWebImages } from "./websearch-images.js";

type Source = { title: string; url: string; snippet: string };

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
function decodeDdgUrl(href: string): string {
  try { const u = href.startsWith("http") ? new URL(href) : new URL(href, "https://duckduckgo.com"); return u.searchParams.get("uddg") || u.toString(); } catch { return href; }
}

async function ddgSearch(query: string, count: number): Promise<Source[]> {
  const endpoints = ["https://html.duckduckgo.com/html/", "https://lite.duckduckgo.com/lite/"];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36" },
        body: `q=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const results: Source[] = [];
      const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippets: string[] = [];
      const sre = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<td[^>]*class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/gi;
      let sm: RegExpExecArray | null; while ((sm = sre.exec(html))) snippets.push(stripTags(sm[1] || sm[2] || ""));
      let m: RegExpExecArray | null; let i = 0;
      while ((m = re.exec(html)) && results.length < count) { results.push({ title: stripTags(m[2]), url: decodeDdgUrl(m[1]), snippet: snippets[i] || "" }); i++; }
      if (!results.length) {
        const re2 = /<a[^>]*class="[^"]*result-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m2: RegExpExecArray | null; let j = 0;
        while ((m2 = re2.exec(html)) && results.length < count) { results.push({ title: stripTags(m2[2]), url: decodeDdgUrl(m2[1]), snippet: snippets[j] || "" }); j++; }
      }
      if (results.length) return results;
    } catch { /* try next */ }
  }
  return [];
}

async function braveSearch(query: string, count: number, key: string): Promise<Source[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?count=${count}&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
  const json: any = await res.json();
  return (json.web?.results || []).map((r: any) => ({ title: stripTags(r.title || ""), url: r.url || "", snippet: stripTags(r.description || "") }));
}

async function serperSearch(query: string, count: number, key: string): Promise<Source[]> {
  const res = await fetch("https://google.serper.dev/search", { method: "POST", headers: { "Content-Type": "application/json", "X-API-KEY": key }, body: JSON.stringify({ q: query, num: count }), signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
  const json: any = await res.json();
  return (json.organic || []).map((r: any) => ({ title: stripTags(r.title || ""), url: r.link || "", snippet: stripTags(r.snippet || "") }));
}

async function findSources(query: string, count: number): Promise<Source[]> {
  try { if (process.env.BRAVE_API_KEY) return await braveSearch(query, count, process.env.BRAVE_API_KEY); } catch {}
  try { if (process.env.SERPER_API_KEY) return await serperSearch(query, count, process.env.SERPER_API_KEY); } catch {}
  return await ddgSearch(query, count);
}

async function scrapeExcerpt(url: string): Promise<string> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36", Accept: "text/html,*/*" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return "";
    const html = await res.text();
    const text = stripTags(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ").trim();
    return text.slice(0, 1800);
  } catch { return ""; }
}

async function searchYouTube(query: string): Promise<any[]> {
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      headers: { "Accept-Language": "en-US,en;q=0.9", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const anchor = html.indexOf("var ytInitialData =");
    if (anchor < 0) return [];
    const start = html.indexOf("{", anchor); if (start < 0) return [];
    let depth = 0, end = -1;
    for (let i = start; i < html.length; i++) { const c = html[i]; if (c === "{") depth++; else if (c === "}") { depth--; if (depth === 0) { end = i + 1; break; } } }
    if (end < 0) return [];
    const data = JSON.parse(html.slice(start, end));
    const out: any[] = []; const seen = new Set<string>(); const stack: any[] = [data];
    while (stack.length && out.length < 4) {
      const node = stack.shift(); if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) { for (const e of node) if (e && typeof e === "object") stack.push(e); continue; }
      const r = (node as any).videoRenderer || (node as any).gridVideoRenderer;
      if (r?.videoId && !seen.has(r.videoId)) { seen.add(r.videoId); out.push({ videoId: r.videoId, title: String(r.title?.runs?.[0]?.text || r.title?.simpleText || query), channel: String(r.ownerText?.runs?.[0]?.text || ""), url: `https://www.youtube.com/watch?v=${r.videoId}`, thumbnailUrl: String(r.thumbnail?.thumbnails?.at(-1)?.url || "") }); }
      for (const k of Object.keys(node)) { const v = (node as any)[k]; if (v && typeof v === "object") stack.push(v); }
    }
    return out;
  } catch { return []; }
}

export const researchBundleTool: Tool = {
  name: "research_bundle",
  description: "Run a compact research bundle for a topic: web sources (with excerpts), public images, and YouTube videos. Use for evidence-backed explanations. Returns sources to cite and emits inline image/video cards.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "The research topic/question." },
      include_videos: { type: "boolean", description: "Include YouTube videos (default true)." },
      include_images: { type: "boolean", description: "Include web images (default true)." },
    },
    required: ["query"],
  },
  async execute(args, ctx) {
    const query = String(args.query || "").trim().slice(0, 300);
    if (!query) return "Error: query is required.";
    const includeVideos = args.include_videos !== false;
    const includeImages = args.include_images !== false;

    const [sourcesRes, imagesRes, videosRes] = await Promise.allSettled([
      findSources(query, 5),
      includeImages ? findWebImages(query) : Promise.resolve({ images: [], query }),
      includeVideos ? searchYouTube(query) : Promise.resolve([]),
    ]);

    const sources = sourcesRes.status === "fulfilled" ? sourcesRes.value : [];
    const images = imagesRes.status === "fulfilled" ? (imagesRes.value.images || []) : [];
    const videos = videosRes.status === "fulfilled" ? videosRes.value : [];

    // Scrape top 2 sources for excerpts (best-effort)
    const top = sources.slice(0, 2);
    const excerpts = await Promise.all(top.map(async (s) => ({ ...s, excerpt: await scrapeExcerpt(s.url) })));

    if (images.length) ctx.emit({ type: "web_image_results", callId: ctx.callId, images });
    if (videos.length) ctx.emit({ type: "web_video_results", callId: ctx.callId, videos });

    const lines: string[] = [`# Research bundle: ${query}`, ""];
    lines.push("## Sources (cite these)");
    for (const s of sources) lines.push(`- ${s.title} — ${s.url}${s.snippet ? `\n  Snippet: ${s.snippet.slice(0, 220)}` : ""}`);
    if (!sources.length) lines.push("- (no web sources found)");

    if (excerpts.some(e => e.excerpt)) {
      lines.push("", "## Excerpts (from top sources)");
      for (const e of excerpts) {
        if (!e.excerpt) continue;
        lines.push(`### ${e.title}\nURL: ${e.url}\n${e.excerpt.slice(0, 1400)}`);
      }
    }
    lines.push("", "## Visuals");
    lines.push(images.length ? `- ${images.length} images emitted inline.` : "- No images found.");
    lines.push(videos.length ? `- ${videos.length} videos emitted inline.` : "- No videos found.");
    lines.push("", "## Guidance");
    lines.push("- Answer the user’s question directly, cite source links for key claims, and mention uncertainty/conflicts.");
    lines.push("- Refer to inline images/videos when they help explain the topic.");

    return lines.join("\n");
  },
};
