import type { Tool } from "./types.js";

export interface VideoResult {
  videoId: string;
  title: string;
  channel: string;
  url: string;
  thumbnailUrl: string;
  description?: string;
}

const FETCH_TIMEOUT_MS = 12_000;

async function searchYouTube(query: string): Promise<VideoResult[]> {
  const response = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`YouTube HTTP ${response.status}`);
  const html = await response.text();
  const anchor = html.indexOf("var ytInitialData =");
  if (anchor < 0) return [];
  const start = html.indexOf("{", anchor);
  if (start < 0) return [];
  let depth = 0;
  let end = -1;
  for (let i = start; i < html.length; i += 1) {
    const char = html[i];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) return [];
  let data: any;
  try {
    data = JSON.parse(html.slice(start, end));
  } catch {
    return [];
  }
  const videos: VideoResult[] = [];
  const seen = new Set<string>();
  const stack: any[] = [data];
  while (stack.length && videos.length < 6) {
    const node = stack.shift();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const entry of node) {
        if (entry && typeof entry === "object" && (entry.videoRenderer || entry.gridVideoRenderer)) stack.push(entry);
        else if (entry && typeof entry === "object") stack.push(entry);
      }
      continue;
    }
    const renderer = (node as any).videoRenderer || (node as any).gridVideoRenderer;
    if (renderer) {
      const videoId = String(renderer.videoId || "");
      if (videoId && !seen.has(videoId)) {
        seen.add(videoId);
        const title = String(renderer.title?.runs?.[0]?.text || renderer.title?.simpleText || query);
        const channel = String(renderer.ownerText?.runs?.[0]?.text || renderer.ownerText?.simpleText || "");
        const thumbnail = String(renderer.thumbnail?.thumbnails?.at(-1)?.url || renderer.thumbnail?.thumbnails?.[0]?.url || "");
        videos.push({ videoId, title, channel, url: `https://www.youtube.com/watch?v=${videoId}`, thumbnailUrl: thumbnail, description: channel });
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "videoRenderer" || key === "gridVideoRenderer") continue;
      const value = (node as any)[key];
      if (value && typeof value === "object") stack.push(value);
    }
  }
  return videos;
}

export const youtubeSearchTool: Tool = {
  name: "search_youtube_videos",
  description: "Find public YouTube videos, clips, talks, or tutorials for a topic and show them inline with source links. Use it for research discussions that benefit from video explanations.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "A focused YouTube search phrase, e.g. 'React hooks tutorial'." },
    },
    required: ["query"],
  },
  async execute(args, ctx) {
    const query = String(args.query || "").trim().slice(0, 300);
    if (!query) return "Error: query is required.";
    const videos = await searchYouTube(query);
    if (!videos.length) return `No YouTube videos found for "${query}".`;
    ctx.emit({ type: "web_video_results", callId: ctx.callId, videos });
    return `Found ${videos.length} YouTube videos for "${query}". Video cards with source links are shown inline.`;
  },
};
