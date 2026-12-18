import type { Tool } from "./types.js";

export interface WebImageResult {
  imageUrl: string;
  thumbnailUrl: string;
  title: string;
  sourceUrl: string;
  description?: string;
}

const FETCH_TIMEOUT_MS = 9_000;
const MAX_RESULTS = 6;

function safeUrl(value: unknown, base?: string): string {
  try {
    const url = new URL(String(value || ""), base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

function cleanText(value: unknown): string {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function unique(images: WebImageResult[]): WebImageResult[] {
  const seen = new Set<string>();
  const out: WebImageResult[] = [];
  for (const image of images) {
    if (!image.imageUrl || !image.sourceUrl) continue;
    const key = image.imageUrl.split("#")[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(image);
  }
  return out;
}

async function tavily(query: string, key: string): Promise<WebImageResult[]> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, include_images: true, include_image_descriptions: true, max_results: 6 }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Tavily HTTP ${response.status}`);
  const data: any = await response.json();
  // Tavily associates images with each ranked web result; that result URL is
  // the source/attribution link for the image. Its top-level `images` list
  // does not carry a source URL.
  return (data.results || []).flatMap((result: any) => (result.images || []).map((image: any) => ({
    imageUrl: safeUrl(image.url), thumbnailUrl: safeUrl(image.url),
    title: cleanText(image.description || result.title || query), sourceUrl: safeUrl(result.url),
    description: cleanText(image.description || result.title || ""),
  }))).filter((image: WebImageResult) => image.imageUrl && image.sourceUrl).slice(0, MAX_RESULTS);
}

async function serper(query: string, key: string): Promise<WebImageResult[]> {
  const response = await fetch("https://google.serper.dev/images", {
    method: "POST", headers: { "Content-Type": "application/json", "X-API-KEY": key },
    body: JSON.stringify({ q: query, num: 6 }), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Serper HTTP ${response.status}`);
  const data: any = await response.json();
  return (data.images || []).map((image: any) => ({
    imageUrl: safeUrl(image.imageUrl), thumbnailUrl: safeUrl(image.thumbnailUrl || image.imageUrl),
    title: cleanText(image.title || query), sourceUrl: safeUrl(image.link),
    description: cleanText(image.source || ""),
  })).filter((image: WebImageResult) => image.imageUrl && image.sourceUrl).slice(0, MAX_RESULTS);
}

async function openverse(query: string): Promise<WebImageResult[]> {
  const response = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=8`, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Openverse HTTP ${response.status}`);
  const data: any = await response.json();
  return (data.results || []).map((image: any) => {
    const full = safeUrl(image.url);
    const thumb = safeUrl(image.thumbnail);
    return {
      imageUrl: full || thumb,
      thumbnailUrl: thumb || full,
      title: cleanText(image.title || image.creator || query),
      sourceUrl: safeUrl(image.foreign_landing_url) || safeUrl(image.creator_url) || full,
      description: [cleanText(image.creator), cleanText(image.license)].filter(Boolean).join(" · "),
    };
  }).filter((image: WebImageResult) => image.imageUrl && image.sourceUrl).slice(0, MAX_RESULTS);
}

async function wikimedia(query: string): Promise<WebImageResult[]> {
  const api = new URL("https://commons.wikimedia.org/w/api.php");
  api.search = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: query,
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "960",
  }).toString();
  const response = await fetch(api, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Wikimedia HTTP ${response.status}`);
  const data: any = await response.json();
  const pages = Object.values(data?.query?.pages || {}) as any[];
  return pages.map((page) => {
    const info = page?.imageinfo?.[0] || {};
    const mime = String(info.mime || "");
    const full = safeUrl(info.url);
    const thumb = safeUrl(info.thumburl) || full;
    const metadata = info.extmetadata || {};
    const description = cleanText(metadata.ImageDescription?.value || metadata.ObjectName?.value || "");
    const license = cleanText(metadata.LicenseShortName?.value || "");
    return {
      imageUrl: full || thumb,
      thumbnailUrl: thumb,
      title: cleanText(String(page?.title || query).replace(/^File:/, "")),
      sourceUrl: safeUrl(info.descriptionurl) || safeUrl(info.canonicaltitle) ||
        `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(page?.title || ""))}`,
      description: [description, license].filter(Boolean).join(" · ") || "Wikimedia Commons",
      mime,
    };
  }).filter((image: WebImageResult & { mime?: string }) => {
    if (!image.imageUrl || !image.sourceUrl) return false;
    // PDFs, DjVu files, audio, and video can appear in Commons searches; only
    // keep results a browser can actually paint in an <img>.
    return !image.mime || image.mime.startsWith("image/");
  }).slice(0, MAX_RESULTS);
}

/** Read a JSON-style quoted string starting after the opening quote. */
function readQuoted(text: string, start: number): string {
  let raw = "";
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === "\\") {
      raw += char + (text[i + 1] || "");
      i += 1;
      continue;
    }
    if (char === '"') return decodeJsonString(raw);
    raw += char;
  }
  return "";
}

/**
 * Yandex renders its image results into the HTML as escaped JSON. It is the
 * only broad, keyless web-image source available to a local install, so it is
 * used as the main fallback when no Tavily/Serper key is configured.
 */
function parseYandex(html: string, query: string): WebImageResult[] {
  // The page escapes JSON inside HTML; undo the common entities without
  // touching the JSON escapes themselves.
  const text = html
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

  const marker = '"img_href":"';
  const starts: number[] = [];
  for (let i = text.indexOf(marker); i >= 0; i = text.indexOf(marker, i + marker.length)) {
    starts.push(i);
  }
  if (!starts.length) return [];

  const results: WebImageResult[] = [];
  for (let i = 0; i < starts.length; i += 1) {
    const markerAt = starts[i];
    const windowStart = i === 0 ? Math.max(0, markerAt - 8000) : starts[i - 1] + marker.length;
    const window = text.slice(windowStart, markerAt);
    const imageUrl = safeUrl(readQuoted(text, markerAt + marker.length));
    if (!imageUrl) continue;

    const thumbMatches = [...window.matchAll(/"thumb":\{"url":"((?:[^"\\]|\\.)*)"/g)];
    const thumb = safeUrl(decodeJsonString(thumbMatches.at(-1)?.[1] || ""), "https://yandex.com");
    const snippetMatches = [...window.matchAll(
      /"snippet":\{"title":"((?:[^"\\]|\\.)*)","hasTitle":(?:true|false),"text":"((?:[^"\\]|\\.)*)","url":"((?:[^"\\]|\\.)*)","domain":"((?:[^"\\]|\\.)*)"/g,
    )];
    const snippet = snippetMatches.at(-1);
    // Promo tiles and the "search on Yandex" image have no snippet and point
    // back at the search page; they are chrome, not results.
    if (!snippet) continue;
    const imageHost = (() => {
      try { return new URL(imageUrl).hostname.toLowerCase(); } catch { return ""; }
    })();
    if (imageHost === "yandex.com" || imageHost === "yandex.ru" || imageHost.endsWith(".yandex.com") || imageHost.endsWith(".yandex.ru")) continue;
    const title = cleanText(decodeJsonString(snippet[1])) || query;
    const sourceUrl = safeUrl(decodeJsonString(snippet[3])) ||
      `https://yandex.com/images/search?text=${encodeURIComponent(query)}`;
    const domain = cleanText(decodeJsonString(snippet[4]));
    const description = [cleanText(decodeJsonString(snippet?.[2] || "")), domain].filter(Boolean).join(" · ");

    results.push({
      imageUrl,
      thumbnailUrl: thumb || imageUrl,
      title,
      sourceUrl,
      description,
    });
  }
  return unique(results).slice(0, MAX_RESULTS);
}

async function yandex(query: string): Promise<WebImageResult[]> {
  const response = await fetch(`https://yandex.com/images/search?text=${encodeURIComponent(query)}`, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Yandex HTTP ${response.status}`);
  return parseYandex(await response.text(), query);
}

/** Pick the strongest list first, then fill gaps from the other sources. */
function pickImages(lists: WebImageResult[][]): WebImageResult[] {
  const usable = lists.map((list) => unique(list)).filter((list) => list.length);
  if (!usable.length) return [];
  const picked: WebImageResult[] = [];
  for (const list of usable) {
    if (picked.length >= MAX_RESULTS) break;
    picked.push(...list);
  }
  return unique(picked).slice(0, MAX_RESULTS);
}

/** Search every configured image source and return the strongest results. */
export async function findWebImages(query: string): Promise<{ images: WebImageResult[]; failures: string[] }> {
  const tasks: Promise<WebImageResult[]>[] = [];
  if (process.env.TAVILY_API_KEY) tasks.push(tavily(query, process.env.TAVILY_API_KEY));
  if (process.env.SERPER_API_KEY) tasks.push(serper(query, process.env.SERPER_API_KEY));
  // Keyless providers run in parallel so their latency overlaps. Yandex
  // leads because it returns current web images rather than only openly
  // licensed media; Openverse and Commons fill in reference diagrams.
  tasks.push(yandex(query), openverse(query), wikimedia(query));

  const settled = await Promise.allSettled(tasks);
  const failures = settled
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason?.message || String(result.reason));
  const images = pickImages(
    settled
      .filter((result): result is PromiseFulfilledResult<WebImageResult[]> => result.status === "fulfilled")
      .map((result) => result.value),
  );
  return { images, failures };
}

export const webImageSearchTool: Tool = {
  name: "search_web_and_images",
  description:
    "Find relevant public images, screenshots, diagrams, or product photos for a topic and show them inline with source links. " +
    "Use this early whenever the user is discussing a concept, UI, design, place, product, person, or technical idea where seeing visual examples would help. " +
    "Uses Tavily and Serper when configured, then broad keyless image search.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "A focused image search phrase, e.g. 'React dashboard UI examples' or 'neural network diagram'." },
    },
    required: ["query"],
  },
  async execute(args, ctx) {
    const query = String(args.query || "").trim().slice(0, 300);
    if (!query) return "Error: query is required.";

    const { images, failures } = await findWebImages(query);
    if (!images.length) {
      return `No public images found for "${query}".${failures.length ? ` ${failures.join("; ")}` : ""}`;
    }
    ctx.emit({ type: "web_image_results", callId: ctx.callId, images });
    return `Found ${images.length} images for "${query}". Image cards with source links are shown inline.`;
  },
};

export const __test = { parseYandex, pickImages };
