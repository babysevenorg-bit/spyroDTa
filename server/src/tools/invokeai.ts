import type { Tool, ToolContext } from "./types.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve, sep } from "node:path";
import { Buffer } from "node:buffer";
import { replaceBackgroundWithWhite, requestsWhiteBackground } from "./local-image-edit.js";

const DEFAULT_WORKFLOW = ".spyro/invokeai-edit-graph.json";
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const JOB_TIMEOUT_MS = 15 * 60_000;

function apiBase(): string {
  const raw = (process.env.SPYRO_INVOKEAI_URL || "http://127.0.0.1:9090").trim();
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("InvokeAI URL must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("Put InvokeAI credentials in SPYRO_INVOKEAI_TOKEN, not in the URL.");
  return url.toString().replace(/\/$/, "");
}

function headers(json = false): Record<string, string> {
  const out: Record<string, string> = {};
  const token = process.env.SPYRO_INVOKEAI_TOKEN?.trim();
  if (token) out.Authorization = `Bearer ${token}`;
  if (json) out["Content-Type"] = "application/json";
  return out;
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function responseError(res: Response): Promise<string> {
  const text = (await res.text()).slice(0, 700);
  if (res.status === 401 || res.status === 403) {
    return `InvokeAI returned HTTP ${res.status}. If multi-user mode is enabled, set SPYRO_INVOKEAI_TOKEN to a valid bearer token.`;
  }
  return `InvokeAI returned HTTP ${res.status}${text ? `: ${text}` : ""}`;
}

function replacePlaceholders(value: any, values: Record<string, string>, counts: Record<string, number>): any {
  if (typeof value === "string") {
    let out = value;
    for (const [key, replacement] of Object.entries(values)) {
      const marker = `{{${key}}}`;
      if (out.includes(marker)) {
        counts[key] = (counts[key] || 0) + 1;
        out = out.split(marker).join(replacement);
      }
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => replacePlaceholders(item, values, counts));
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) value[key] = replacePlaceholders(child, values, counts);
  }
  return value;
}

function findImageNames(value: any, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) findImageNames(item, out);
  else if (value && typeof value === "object") {
    if (typeof value.image_name === "string") out.push(value.image_name);
    for (const child of Object.values(value)) findImageNames(child, out);
  }
  return [...new Set(out)];
}

function uniqueImagePath(cwd: string, prompt: string, mime: string): string {
  const dir = resolve(cwd, "assets", "edited");
  mkdirSync(dir, { recursive: true });
  const ext = mime.includes("png") ? ".png" : mime.includes("webp") ? ".webp" : ".jpg";
  const stem = (prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "photo-edit");
  let path = resolve(dir, `${stem}${ext}`);
  let index = 1;
  while (existsSync(path)) path = resolve(dir, `${stem}-${index++}${ext}`);
  return path;
}

export const editImageTool: Tool = {
  name: "edit_image",
  description:
    "Edit an image the user attached to this chat. White portrait backgrounds are replaced locally without requiring InvokeAI. " +
    "Other instruction-based img2img edits use the user's local InvokeAI installation; the result is saved and displayed inline. " +
    "Generative edits require InvokeAI running (default http://127.0.0.1:9090) and an executable graph JSON at " + DEFAULT_WORKFLOW + ". " +
    "The graph must contain {{PROMPT}} and {{REFERENCE_IMAGE}} placeholders in the appropriate node inputs. " +
    "Use only when the user asks to modify an existing photo/image, not for generating a new image from scratch.",
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Describe the requested changes while preserving everything the user did not ask to change." },
      image_index: { type: "number", description: "Zero-based index of the attached image to edit (defaults to 0)." },
      workflow_path: { type: "string", description: `Optional project-relative executable InvokeAI graph JSON path (default ${DEFAULT_WORKFLOW}).` },
      filename: { type: "string", description: "Optional base name for the edited result." },
    },
    required: ["prompt"],
  },
  requiresApproval: false,

  async execute(args, ctx: ToolContext) {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) return "Error: describe the image edit you want.";
    const images = ctx.attachedImages || [];
    const imageIndex = Math.max(0, Math.floor(Number(args.image_index) || 0));
    const image = images[imageIndex];
    if (!image) return "Error: attach the photo you want edited to this message. I can only edit images attached in the current turn.";
    if (!["image/png", "image/jpeg", "image/webp"].includes(image.media_type)) {
      return "Error: image editing accepts PNG, JPEG, and WebP attachments.";
    }

    // A solid white portrait background is a local matting/compositing job; it
    // should work even when the user has not installed or configured InvokeAI.
    if (requestsWhiteBackground(prompt)) {
      return replaceBackgroundWithWhite(image, ctx, String(args.filename || "white-background"));
    }

    let base: string;
    try { base = apiBase(); }
    catch (err: any) { return `Error: invalid InvokeAI connection setting: ${err?.message || String(err)}`; }

    const workflowRel = String(args.workflow_path || DEFAULT_WORKFLOW);
    const workflowPath = resolve(ctx.cwd, workflowRel);
    if (workflowPath !== ctx.cwd && !workflowPath.startsWith(resolve(ctx.cwd) + sep)) {
      return "Error: workflow_path must point to a file inside the current project.";
    }
    let graph: any;
    try { graph = JSON.parse(readFileSync(workflowPath, "utf8")); }
    catch (err: any) {
      return `Error: cannot read InvokeAI executable graph at ${workflowRel}: ${err?.message || String(err)}. Configure a graph with {{PROMPT}} and {{REFERENCE_IMAGE}} placeholders.`;
    }
    if (!graph || typeof graph !== "object" || !graph.nodes || typeof graph.nodes !== "object" || !Array.isArray(graph.edges)) {
      return `Error: ${workflowRel} must contain an executable InvokeAI graph with nodes and edges.`;
    }

    const bytes = Buffer.from(image.data.replace(/^data:[^,]+,/, ""), "base64");
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return "Error: the attached image is empty or exceeds the 25 MB edit limit.";
    const uploadForm = new FormData();
    uploadForm.append("file", new Blob([bytes], { type: image.media_type }), `spyro-input${image.media_type === "image/png" ? ".png" : image.media_type === "image/webp" ? ".webp" : ".jpg"}`);
    let uploaded: any;
    try {
      const res = await request(`${base}/api/v1/images/upload`, { method: "POST", headers: headers(), body: uploadForm });
      if (!res.ok) return await responseError(res);
      uploaded = await res.json();
    } catch (err: any) {
      return `Error: could not reach InvokeAI at ${base}. Start InvokeAI and check SPYRO_INVOKEAI_URL. (${err?.message || String(err)})`;
    }
    const imageName = uploaded?.image_name || uploaded?.image?.image_name || uploaded?.name;
    if (typeof imageName !== "string") return "Error: InvokeAI accepted the upload but did not return an image name.";

    const counts: Record<string, number> = {};
    const runnableGraph = replacePlaceholders(structuredClone(graph), {
      PROMPT: prompt,
      REFERENCE_IMAGE: imageName,
      REFERENCE_IMAGE_NAME: imageName,
    }, counts);
    if (!counts.PROMPT || !counts.REFERENCE_IMAGE) {
      return `Error: ${workflowRel} must use both {{PROMPT}} and {{REFERENCE_IMAGE}} placeholders. The input image is uploaded to InvokeAI as ${imageName}; add those placeholders to the graph's prompt and image inputs.`;
    }

    let itemId: string;
    try {
      const res = await request(`${base}/api/v1/queue/default/enqueue_batch`, {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ batch: { graph: runnableGraph, runs: 1, origin: "spyro-studio" } }),
      });
      if (!res.ok) return await responseError(res);
      const payload = await res.json() as any;
      itemId = payload?.item_ids?.[0];
      if (!itemId) return "Error: InvokeAI queued no work item.";
    } catch (err: any) {
      return `Error submitting the edit workflow to InvokeAI: ${err?.message || String(err)}`;
    }

    const deadline = Date.now() + JOB_TIMEOUT_MS;
    let item: any;
    while (Date.now() < deadline) {
      try {
        const res = await request(`${base}/api/v1/queue/default/i/${encodeURIComponent(itemId)}`, { headers: headers() });
        if (!res.ok) return await responseError(res);
        item = await res.json();
      } catch (err: any) {
        return `Lost connection while waiting for InvokeAI: ${err?.message || String(err)}`;
      }
      if (item?.status === "completed") break;
      if (item?.status === "failed" || item?.status === "canceled") {
        return `InvokeAI ${item.status} the edit: ${String(item.error_message || item.error || "no error details were provided").slice(0, 700)}`;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 1000));
    }
    if (item?.status !== "completed") return "Error: InvokeAI is still processing after 15 minutes. Check its queue; the job may still be running there.";

    const outputNames = findImageNames(item?.session?.results || item?.session || item?.results);
    if (!outputNames.length) return "Error: the InvokeAI graph completed but did not return an image output. Add a Save Image/output node to its graph.";
    const outputName = outputNames[outputNames.length - 1];
    try {
      const res = await request(`${base}/api/v1/images/i/${encodeURIComponent(outputName)}/full`, { headers: headers() });
      if (!res.ok) return await responseError(res);
      const mime = res.headers.get("content-type") || "image/png";
      if (!mime.startsWith("image/")) return `Error: InvokeAI output was not an image (${mime}).`;
      const output = Buffer.from(await res.arrayBuffer());
      if (!output.length || output.length > 80 * 1024 * 1024) return "Error: InvokeAI returned an empty or unexpectedly large output image.";
      const path = uniqueImagePath(ctx.cwd, String(args.filename || prompt), mime);
      writeFileSync(path, output);
      const rel = path.slice(resolve(ctx.cwd).length + 1).split(sep).join("/");
      const displayName = basename(path, extname(path));
      return `Image edit complete. Saved as ${rel}.\n\n![${displayName}](/preview/${rel.split("/").map(encodeURIComponent).join("/")})`;
    } catch (err: any) {
      return `Error downloading the edited image from InvokeAI: ${err?.message || String(err)}`;
    }
  },
};
