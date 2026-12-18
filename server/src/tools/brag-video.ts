import type { Tool } from "./types.js";
import { mkdirSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, basename, resolve, relative } from "node:path";
import { execFileSync } from "node:child_process";

function escDrawtext(s: string): string {
  return String(s || "")
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/%/g, "\\%")
    .replace(/\n/g, " ");
}

function tsName() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function makePlan(outDir: string, project: string, tagline: string, highlights: string[], tone: string) {
  const lines = [
    `# Brag Plan — ${project}`,
    "",
    `- Tone: ${tone}`,
    "- Format: landscape 1280x720",
    "- Duration: 15s (5 scenes x 3s)",
    "",
    "## Storyboard",
    `1. Hook (0-3s): "${project}"`,
    `2. Reveal (3-6s): "${tagline}"`,
    `3. Highlight (6-9s): "${highlights[0] || "Built fast"}"`,
    `4. Highlight (9-12s): "${highlights[1] || "Made to share"}"`,
    `5. Outro (12-15s): "Try it now" / project name`,
  ].join("\n");
  writeFileSync(join(outDir, "brag-plan.md"), lines, "utf8");
  writeFileSync(join(outDir, "composition-brief.md"), `# Composition Brief\n\nProject: ${project}\nTagline: ${tagline}\nHighlights: ${highlights.join("; ")}\nTone: ${tone}\nOutput: brag.mp4 (1280x720, 15s)\n`, "utf8");
  writeFileSync(join(outDir, "share-copy.txt"), `Just shipped ${project}.\n${tagline}\n\n${project} is live — built and demoed with Spyro.\n`, "utf8");
}

export const bragVideoTool: Tool = {
  name: "make_brag_video",
  description: "Create a real launch/demo brag video (MP4) for the current project and save it in the workspace. Also writes brag-plan.md, composition-brief.md, and share-copy.txt. Returns the video path so it can be shown in chat.",
  parameters: {
    type: "object",
    properties: {
      project: { type: "string", description: "Project/product name." },
      tagline: { type: "string", description: "One-line promise/tagline." },
      highlights: { type: "array", items: { type: "string" }, description: "2-4 short highlight lines." },
      tone: { type: "string", description: "Tone (default/polished/cinematic/chaotic etc)." },
    },
    required: ["project"],
  },
  async execute(args, ctx) {
    if (ctx.signal?.aborted) return "Cancelled.";
    const project = String(args.project || "My Project").slice(0, 60);
    const tagline = String(args.tagline || "A project worth showing.").slice(0, 90);
    const highlightsRaw = Array.isArray(args.highlights) ? args.highlights.map((h) => String(h).slice(0, 70)).filter(Boolean) : [];
    const highlights = highlightsRaw.length ? highlightsRaw : ["Built fast", "Ready to demo"];
    const tone = String(args.tone || "default").slice(0, 30);

    const base = join(ctx.cwd, "brag-output");
    const outDir = existsSync(base) ? join(ctx.cwd, `brag-output-${tsName()}`) : base;
    mkdirSync(outDir, { recursive: true });
    makePlan(outDir, project, tagline, highlights, tone);

    const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
    const fontReg = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
    const out = join(outDir, "brag.mp4");
    const slides = [
      { big: project, small: "just shipped", bg: "#1a1035" },
      { big: tagline, small: project, bg: "#0f2a2a" },
      { big: highlights[0], small: project, bg: "#2a1a0f" },
      { big: highlights[1] || "Ready to share", small: project, bg: "#13213a" },
      { big: "Try it now", small: project, bg: "#1f2a13" },
    ];

    const filter = slides.map((s, i) => {
      const start = i * 3;
      const big = escDrawtext(s.big);
      const small = escDrawtext(s.small);
      return `color=c=${s.bg}:s=1280x720:d=3,format=yuv420p,drawtext=fontfile='${font}':text='${big}':fontsize=64:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2-30:enable='between(t,0,3)',drawtext=fontfile='${fontReg}':text='${small}':fontsize=28:fontcolor=0xDDDDDDFF:x=(w-text_w)/2:y=(h/2)+50:enable='between(t,0,3)'[v${i}]`;
    }).join("; ");
    const concat = slides.map((_, i) => `[v${i}]`).join("") + `concat=n=${slides.length}:v=1:a=0[v]`;
    const argsFfmpeg = ["-y", "-filter_complex", `${filter};${concat}`, "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-profile:v", "baseline", "-level", "3.1", "-movflags", "+faststart", "-an", out];

    try {
      execFileSync("ffmpeg", argsFfmpeg, { cwd: ctx.cwd, timeout: 120000, stdio: "pipe" });
    } catch (err: any) {
      // fallback: very simple solid video
      try {
        execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", `color=c=#1a1035:s=1280x720:d=6`, "-vf", `drawtext=fontfile='${font}':text='${escDrawtext(project)}':fontsize=72:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2`, "-r", "30", "-movflags", "+faststart", out], { cwd: ctx.cwd, timeout: 120000, stdio: "pipe" });
      } catch (err2: any) {
        return `Brag plan created in ${outDir}, but video render failed: ${err2?.message || err?.message || String(err2)}`;
      }
    }

    const size = existsSync(out) ? statSync(out).size : 0;
    const full = resolve(out);
    const rel = relative(resolve(ctx.cwd), full).split("\\").join("/");
    const isInside = rel && !rel.startsWith("..") && !rel.startsWith("/");
    // Emit artifact for chat UI (relative path works best with ArtifactCard)
    ctx.emit({ type: "artifact", path: isInside ? rel : full, name: basename(out), mime: "video/mp4", size });
    // Direct playable URL (relative when possible)
    const previewUrl = isInside
      ? `/preview/${rel.split("/").map(encodeURIComponent).join("/")}`
      : `/preview/${encodeURIComponent(full)}`;
    const fullUrl = `http://localhost:8791${previewUrl}`;
    return [
      `Brag video created.`,
      `Video: ${full}`,
      `Preview: ${previewUrl}`,
      `Playable link: ${fullUrl}`,
      `Plan: ${resolve(join(outDir, "brag-plan.md"))}`,
      `Brief: ${resolve(join(outDir, "composition-brief.md"))}`,
      `Share copy: ${resolve(join(outDir, "share-copy.txt"))}`,
      `Size: ${Math.round(size / 1024)} KB`,
      `Show the video in chat and include this link: [brag.mp4](${fullUrl}) (fallback: ${fullUrl})`,
    ].join("\n");
  },
};
