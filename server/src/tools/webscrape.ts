import type { Tool } from "./types.js";

/** Turn a fetched HTML page into readable plain text / markdown-ish content. */
function htmlToText(html: string): string {
  const withoutTags = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, "\n");
  const decoded = withoutTags
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
  const lines = decoded
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

export const webScrapeTool: Tool = {
  name: "scrape_web_page",
  description: "Fetch a web page and return its readable text content (clean markdown-style text) for research and comparison. Strips navigation, scripts, and styles.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The absolute web page URL to scrape, e.g. https://example.com/page" },
    },
    required: ["url"],
  },
  async execute(args, ctx) {
    const rawUrl = String(args.url || "").trim();
    if (!rawUrl) return "Error: url is required.";
    const target = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const response = await fetch(target, {
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return `Error: could not fetch that page (HTTP ${response.status}).`;
    const html = await response.text();
    const text = htmlToText(html);
    if (!text) return "Error: no readable text content was found on that page.";
    return text.slice(0, 20_000);
  },
};
