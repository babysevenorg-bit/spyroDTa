import type { Tool } from "./types.js";

/**
 * Browser-driven page scraping for research: loads a real page in headless
 * Chromium (so JavaScript-rendered content is included) and extracts the
 * rendered text. Complements `scrape_web_page`, which fetches raw HTML.
 */
export const webScrapeBrowserTool: Tool = {
  name: "scrape_web_browser",
  description: "Load a web page in a real headless browser and extract its rendered text content for research. Better for JS-heavy or client-rendered pages than raw HTML fetching.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The absolute web page URL to load in the browser." },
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
      await page.waitForTimeout(2500);
      const text = await page.evaluate(async () => {
        const doc = (globalThis as any).document;
        return doc?.body?.innerText || "";
      });
      await browser.close();
      const clean = String(text || "").replace(/\s+/g, " ").trim();
      if (!clean) return "Error: no readable text content was found on that page.";
      return clean.slice(0, 20_000);
    } catch (error: any) {
      return `Error: browser-based scrape failed: ${error?.message || String(error)}`;
    }
  },
};
