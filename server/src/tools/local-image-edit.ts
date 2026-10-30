import sharp from "sharp";
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { ToolContext } from "./types.js";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
let segmenterPromise: Promise<any> | undefined;

/** Portrait matting runs locally; the model is downloaded once and then cached by Transformers.js. */
async function getSegmenter(): Promise<any> {
  if (!segmenterPromise) {
    segmenterPromise = import("@huggingface/transformers").then(({ pipeline }) =>
      pipeline("background-removal", "Xenova/modnet", { dtype: "fp32" }) as any,
    ).catch((err) => {
      segmenterPromise = undefined;
      throw err;
    });
  }
  return segmenterPromise;
}

function newOutputPath(ctx: ToolContext, filename: string): { absolute: string; relative: string } {
  const root = resolve(ctx.cwd);
  const dir = resolve(root, "assets", "edited");
  mkdirSync(dir, { recursive: true });
  const stem = filename.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "white-background";
  let absolute = resolve(dir, `${stem}.png`);
  let n = 1;
  while (existsSync(absolute)) absolute = resolve(dir, `${stem}-${n++}.png`);
  return { absolute, relative: absolute.slice(root.length + 1).split(sep).join("/") };
}

/**
 * Isolate a portrait with MODNet, then composite the matte over white locally.
 * The input image is not sent to an external image service.
 */
export async function replaceBackgroundWithWhite(
  image: { media_type: string; data: string },
  ctx: ToolContext,
  label = "white-background",
): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(image.media_type)) {
    return "Error: local portrait background replacement accepts PNG, JPEG, and WebP images.";
  }
  const bytes = Buffer.from(image.data.replace(/^data:[^,]+,/, ""), "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return "Error: the attached image is empty or exceeds the 25 MB local edit limit.";

  try {
    const meta = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!meta.width || !meta.height || meta.width * meta.height > MAX_PIXELS) {
      return "Error: the attached image has unsupported dimensions for local background removal.";
    }
    const segmenter = await getSegmenter();
    const result = await segmenter(new Blob([bytes], { type: image.media_type }));
    const cutout = Array.isArray(result) ? result[0] : result;
    if (!cutout?.data || !cutout.width || !cutout.height || cutout.channels !== 4) {
      return "Error: the local portrait model did not return a usable subject mask.";
    }

    const pixels = Buffer.from(cutout.data);
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3] / 255;
      pixels[i] = Math.round(pixels[i] * alpha + 255 * (1 - alpha));
      pixels[i + 1] = Math.round(pixels[i + 1] * alpha + 255 * (1 - alpha));
      pixels[i + 2] = Math.round(pixels[i + 2] * alpha + 255 * (1 - alpha));
      pixels[i + 3] = 255;
    }

    const output = newOutputPath(ctx, label);
    await sharp(pixels, {
      raw: { width: cutout.width, height: cutout.height, channels: 4 },
      limitInputPixels: MAX_PIXELS,
    }).png().toFile(output.absolute);
    return `Background changed to white using local portrait matting. Saved as ${output.relative}.\n\n![Edited image](/preview/${output.relative.split("/").map(encodeURIComponent).join("/")})`;
  } catch (err: any) {
    return `Error running local background removal: ${err?.message || String(err)}. The first run downloads the MODNet model; check network access and try again.`;
  }
}

export function requestsWhiteBackground(prompt: string): boolean {
  const text = prompt.toLowerCase();
  const asksWhite = /\bwhite\b/.test(text);
  const asksBackground = /\bbackground\b/.test(text) || /\bbackdrop\b/.test(text);
  return asksWhite && asksBackground;
}
