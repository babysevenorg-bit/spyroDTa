import type { Tool } from "./types.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

function esc(s: string): string {
  return String(s || "").replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/%/g, "\\%").replace(/\n/g, " ");
}
function ts() { const d=new Date(),p=(n:number)=>String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }

export const promoVideoTool: Tool = {
  name: "make_promo_video",
  description: "Create a real promotional/explainer video (MP4) in the workspace. Multi-shot structure: hook, problem/context, key idea, proof/impact, CTA. Saves MP4 + shot-plan.md. Use for product promos, launch videos, and short explainer videos. Ready internal tool (no install).",
  parameters: {
    type: "object",
    properties: {
      product: { type: "string", description: "Product/app name." },
      audience: { type: "string", description: "Target audience." },
      problem: { type: "string", description: "Problem/hook line." },
      solution: { type: "string", description: "Solution/value line." },
      proof: { type: "string", description: "Proof/benefit line." },
      cta: { type: "string", description: "Call to action." },
      tone: { type: "string", description: "Tone (default/polished/cinematic)." },
    },
    required: ["product"],
  },
  async execute(args, ctx) {
    if (ctx.signal?.aborted) return "Cancelled.";
    const product = String(args.product || "Product").slice(0, 60);
    const audience = String(args.audience || "people").slice(0, 60);
    const problem = String(args.problem || "Tired of the old way?").slice(0, 90);
    const solution = String(args.solution || `${product} makes it simple.`).slice(0, 90);
    const proof = String(args.proof || "Fast. Clear. Built for real use.").slice(0, 90);
    const cta = String(args.cta || `Try ${product} today`).slice(0, 90);
    const tone = String(args.tone || "default").slice(0, 30);
    const outDir = join(ctx.cwd, "brag", `${ts()}-promo`);
    mkdirSync(outDir, { recursive: true });
    const shots = [
      { t: "0-3s Hook", big: product, small: `For ${audience}`, bg: "0x141A17" },
      { t: "3-7s Problem", big: problem, small: "There is a better way.", bg: "0x1B1A18" },
      { t: "7-12s Solution", big: solution, small: product, bg: "0x17211C" },
      { t: "12-16s Proof", big: proof, small: "Made to feel effortless.", bg: "0x1A2024" },
      { t: "16-20s CTA", big: cta, small: product, bg: "0x16261F" },
    ];
    const plan = `# Promo Plan — ${product}\n\n- Audience: ${audience}\n- Tone: ${tone}\n- Duration: 20s (5 shots)\n- Format: 1280x720 MP4 (H.264)\n\n## Shots\n${shots.map((s)=>`- ${s.t}: ${s.big} / ${s.small}`).join("\n")}\n`;
    writeFileSync(join(outDir, "shot-plan.md"), plan, "utf8");
    const out = join(outDir, "promo.mp4");
    const vf = [
      `drawbox=x=0:y=0:w=1280:h=720:color=${shots[0].bg}@1:t=fill`,
      `drawtext=text='${esc(product.toUpperCase())}':fontcolor=white@0.08:fontsize=120:x=(w-text_w)/2:y=120:enable='between(t,0,20)'`,
      // shot 1
      `drawbox=x=60:y=60:w=1160:h=600:color=white@0.04:t=2:enable='between(t,0,3)'`,
      `drawtext=text='${esc(shots[0].big)}':fontcolor=white:fontsize=84:x=(w-text_w)/2:y=(h-text_h)/2-30:enable='between(t,0,3)'`,
      `drawtext=text='${esc(shots[0].small)}':fontcolor=white@0.85:fontsize=34:x=(w-text_w)/2:y=(h/2)+60:enable='between(t,0,3)'`,
      // shot 2
      `drawbox=x=0:y=0:w=1280:h=720:color=${shots[1].bg}@1:t=fill:enable='between(t,3,7)'`,
      `drawtext=text='THE PROBLEM':fontcolor=white@0.5:fontsize=24:x=90:y=110:enable='between(t,3,7)'`,
      `drawtext=text='${esc(shots[1].big)}':fontcolor=white:fontsize=58:x=90:y=220:enable='between(t,3,7)'`,
      `drawtext=text='${esc(shots[1].small)}':fontcolor=white@0.8:fontsize=32:x=90:y=430:enable='between(t,3,7)'`,
      // shot 3
      `drawbox=x=0:y=0:w=1280:h=720:color=${shots[2].bg}@1:t=fill:enable='between(t,7,12)'`,
      `drawtext=text='THE SOLUTION':fontcolor=0xA8D8C0:fontsize=24:x=90:y=110:enable='between(t,7,12)'`,
      `drawtext=text='${esc(shots[2].big)}':fontcolor=white:fontsize=58:x=90:y=220:enable='between(t,7,12)'`,
      `drawtext=text='${esc(shots[2].small)}':fontcolor=white@0.8:fontsize=32:x=90:y=430:enable='between(t,7,12)'`,
      // shot 4
      `drawbox=x=0:y=0:w=1280:h=720:color=${shots[3].bg}@1:t=fill:enable='between(t,12,16)'`,
      `drawtext=text='WHY IT WORKS':fontcolor=white@0.5:fontsize=24:x=90:y=110:enable='between(t,12,16)'`,
      `drawtext=text='${esc(shots[3].big)}':fontcolor=white:fontsize=54:x=90:y=240:enable='between(t,12,16)'`,
      `drawtext=text='${esc(shots[3].small)}':fontcolor=white@0.8:fontsize=32:x=90:y=430:enable='between(t,12,16)'`,
      // shot 5
      `drawbox=x=0:y=0:w=1280:h=720:color=${shots[4].bg}@1:t=fill:enable='between(t,16,20)'`,
      `drawtext=text='${esc(shots[4].big)}':fontcolor=white:fontsize=68:x=(w-text_w)/2:y=(h-text_h)/2-30:enable='between(t,16,20)'`,
      `drawtext=text='${esc(shots[4].small)}':fontcolor=0xA8D8C0:fontsize=34:x=(w-text_w)/2:y=(h/2)+60:enable='between(t,16,20)'`,
    ].join(",");
    try {
      execFileSync("ffmpeg", ["-y","-f","lavfi","-i","color=c=0x141A17:s=1280x720:d=20","-vf",vf,"-c:v","libx264","-preset","veryfast","-crf","28","-pix_fmt","yuv420p","-movflags","+faststart",out], { stdio: "pipe", timeout: 120000 });
    } catch (e:any) {
      const msg = e?.stderr?.toString?.().slice(-400) || e?.message || String(e);
      return `Promo plan created at ${outDir}/shot-plan.md, but video render failed: ${msg}`;
    }
    const rel = out.startsWith(ctx.cwd) ? out.slice(ctx.cwd.length).replace(/^\//,"") : out;
    const preview = `/preview/${rel.split("/").map(encodeURIComponent).join("/")}`;
    return `Promo video created.\nVideo: ${out}\nShot plan: ${join(outDir,"shot-plan.md")}\n\nPreview (include this exact link in chat):\n[Promo video](${preview})`;
  },
};
