import type { Tool } from "./types.js";

/**
 * Browser-driven image gallery scraping for research: loads a page in
 * headless Chromium, scrolls to trigger lazy loading, then collects rendered
 * image URLs. Pairs with the search tools for "find images like this" flows.
 */
export const scrapeWebImagesTool: Tool = {
  name: "scrape_web_images",
  description: "Load a web page in a real headless browser, scroll to trigger lazy image loading, and collect the image URLs found on the page for research.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The absolute web page URL to scan for images." },
    },
    required: ["url"],
  },
  async execute(args) {
    const url = String(args.url || "").trim();
    if (!url) return "Error: url is required.";
    const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    try {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      });
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
      const page = await context.newPage();
      await page.goto(target, { waitUntil: "domcontentloaded", timeout: 25_000 });
      for (let i = 0; i < 3; i += 1) {
        await page.evaluate(() => {
          const g = globalThis as any;
          const doc = g.document;
          const win = g.window || doc?.defaultView;
          const height = doc?.body?.scrollHeight || 0;
          if (win?.scrollTo) win.scrollTo(0, height);
          else if (doc?.documentElement?.scrollTop !== undefined) doc.documentElement.scrollTop = height;
          return true;
        });
        await page.waitForTimeout(1200);
      }
      const imageUrls: string[] = await page.evaluate(() => {
        const g = globalThis as any;
        const doc = g.document;
        const found = new Set<string>();
        const imgs = Array.from(doc?.querySelectorAll?.("img") || []) as any[];
        for (const img of imgs) {
          const src = img.currentSrc || img.src;
          if (!src) continue;
          const value = String(src);
          if (/^(data|blob):/i.test(value) || /\.svg(\?|$)/i.test(value)) continue;
          found.add(value);
        }
        return Array.from(found);
      });
      await browser.close();
      const images = imageUrls.slice(0, 24);
      if (!images.length) return "Error: no images were found on that page.";
      return JSON.stringify({ url: target, count: images.length, images });
    } catch (error: any) {
      return `Error: browser-based image scrape failed: ${error?.message || String(error)}`;
    }
  },
};
