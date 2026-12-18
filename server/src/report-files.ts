import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const dir = join(homedir(), ".claude-free", "reports");

function ensureDir() { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); return dir; }

function esc(s: string) { return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }

function simplePdf(text: string): Buffer {
  // Minimal single-page-ish PDF (plain text). Good enough for MVP.
  const lines = text.replace(/\r/g,"").split("\n").slice(0, 60).map(l => l.replace(/[()\\]/g, " "));
  const content = ["BT","/F1 11 Tf","50 800 Td", ...lines.flatMap((l,i)=> i===0 ? [`(${l}) Tj`] : ["0 -14 Td", `(${l}) Tj`]), "ET"].join("\n");
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    `5 0 obj << /Length ${Buffer.byteLength(content)} >> stream\n${content}\nendstream endobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const o of objects) { offsets.push(Buffer.byteLength(pdf)); pdf += o; }
  const xrefPos = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for (let i=1;i<offsets.length;i++) pdf += `${String(offsets[i]).padStart(10,"0")} 00000 n \n`;
  pdf += `trailer << /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, "utf-8");
}

export function makeReportFile(kind: "pdf"|"csv"|"txt"|"html"|"json", title: string, body: string): { path: string; fileName: string; mime: string } {
  const d = ensureDir();
  const stamp = new Date().toISOString().replace(/[:.]/g,"-");
  const safe = title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,40) || "report";
  if (kind === "csv") {
    const lines = body.split("\n").map(l=>l.trim()).filter(Boolean);
    const csv = ["Section,Details", ...lines.map(l=>`"${l.replace(/"/g,'""')}",""`)].join("\n");
    const path = join(d, `${safe}-${stamp}.csv`); writeFileSync(path, csv, "utf-8");
    return { path, fileName: `${safe}.csv`, mime: "text/csv" };
  }
  if (kind === "html") {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body style="font-family:Arial,sans-serif;padding:24px;line-height:1.6"><h1>${esc(title)}</h1><pre style="white-space:pre-wrap">${esc(body)}</pre></body></html>`;
    const path = join(d, `${safe}-${stamp}.html`); writeFileSync(path, html, "utf-8");
    return { path, fileName: `${safe}.html`, mime: "text/html" };
  }
  if (kind === "json") {
    const path = join(d, `${safe}-${stamp}.json`); writeFileSync(path, JSON.stringify({ title, body, createdAt: new Date().toISOString() }, null, 2), "utf-8");
    return { path, fileName: `${safe}.json`, mime: "application/json" };
  }
  if (kind === "pdf") {
    const path = join(d, `${safe}-${stamp}.pdf`); writeFileSync(path, simplePdf(`${title}\n\n${body}`));
    return { path, fileName: `${safe}.pdf`, mime: "application/pdf" };
  }
  const path = join(d, `${safe}-${stamp}.txt`); writeFileSync(path, `${title}\n\n${body}`, "utf-8");
  return { path, fileName: `${safe}.txt`, mime: "text/plain" };
}
