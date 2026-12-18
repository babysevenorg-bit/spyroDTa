import type { ServerResponse } from "node:http";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Local image relay for web image results.
 *
 * Public image hosts often reject hotlinks or omit CORS headers, which leaves
 * broken thumbnails in chat. Fetching through Spyro's own server keeps the
 * visible result reliable and lets us cache the bytes locally for a while.
 *
 * This is deliberately narrow: image content only, bounded size, bounded time,
 * and no access to loopback/private networks (so a crafted image URL cannot be
 * used to probe services on the user's machine).
 */

const MAX_BYTES = 8 << 20;
const FETCH_TIMEOUT_MS = 15_000;
const CACHE_MAX = 80;
const CACHE_TTL_MS = 60 * 60 * 1000;

interface CachedImage {
  body: Buffer;
  type: string;
  at: number;
}

const cache = new Map<string, CachedImage>();
const inflight = new Map<string, Promise<CachedImage>>();

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    a >= 224 // multicast / reserved
  );
}

function isPrivateIpv6(ip: string): boolean {
  const value = ip.toLowerCase();
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
  if (value.startsWith("fe8") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb")) return true; // link local
  if (value.startsWith("::ffff:")) return isPrivateIpv4(value.slice(7));
  return false;
}

function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPrivateIpv4(address);
  if (family === 6) return isPrivateIpv6(address);
  return true;
}

async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https image links can be previewed.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("That image link points to a local address.");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("That image link points to a local address.");
    return;
  }
  const records = await lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
    throw new Error("That image host could not be reached safely.");
  }
}

function readCache(key: string): CachedImage | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  // Refresh insertion order so the least recently used entry is evicted first.
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function writeCache(key: string, value: CachedImage): void {
  cache.set(key, value);
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (typeof oldest !== "string") break;
    cache.delete(oldest);
  }
}

async function downloadImage(start: URL): Promise<CachedImage> {
  let current = start;
  for (let redirects = 0; redirects < 4; redirects += 1) {
    await assertPublicUrl(current);
    const response = await fetch(current, {
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: `${current.protocol}//${current.host}/`,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("The image host returned an empty redirect.");
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`The image host returned HTTP ${response.status}.`);

    const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) throw new Error("That link did not return an image.");

    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) throw new Error("That image is too large to preview.");

    const reader = response.body?.getReader();
    if (!reader) throw new Error("The image host returned no data.");
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("That image is too large to preview.");
      }
      chunks.push(Buffer.from(value));
    }
    if (!total) throw new Error("The image host returned an empty image.");
    return { body: Buffer.concat(chunks, total), type, at: Date.now() };
  }
  throw new Error("That image link redirected too many times.");
}

async function getImage(raw: string): Promise<CachedImage> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("That image link is not valid.");
  }
  const key = url.toString();
  const cached = readCache(key);
  if (cached) return cached;
  const running = inflight.get(key);
  if (running) return running;
  const job = downloadImage(url)
    .then((image) => {
      writeCache(key, image);
      return image;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, job);
  return job;
}

/** Serve `/api/image-proxy?url=...` from the local cache or the public host. */
export async function serveImageProxy(res: ServerResponse, rawUrl: string): Promise<void> {
  try {
    const image = await getImage(rawUrl);
    res.writeHead(200, {
      "Content-Type": image.type,
      "Content-Length": image.body.length,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Disposition": "inline",
    });
    res.end(image.body);
  } catch (error: any) {
    const message = error?.message || "Could not load that image.";
    res.writeHead(502, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(message);
  }
}
