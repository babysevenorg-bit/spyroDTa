import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const PATTERNS: Array<{name:string; re:RegExp}> = [
  { name: "OpenAI key", re: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "Private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "Supabase key", re: /\bsb_(secret|publishable|service_role)_[A-Za-z0-9_-]{10,}\b/g },
  { name: "Generic secret assignment", re: /\b(API_KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL)\s*[:=]\s*["']?[^\s"']{8,}/gi },
];

const SKIP = new Set(["node_modules",".git","dist","build",".next",".venv","venv","__pycache__"]);
const TEXT_EXT = new Set([".ts",".tsx",".js",".jsx",".json",".env",".md",".txt",".yml",".yaml",".toml",".py",".html",".css",".sh"]);

export function redactSecrets(text: string): string {
  let out = String(text || "");
  for (const p of PATTERNS) out = out.replace(p.re, (m) => m.slice(0, 4) + "***REDACTED***");
  out = out.replace(/(postgres(?:ql)?:\/\/[^:\s]+:)([^@\s]+)@/gi, "$1***REDACTED***@");
  return out;
}

export function scanForSecrets(root: string, maxFiles = 400): { findings: Array<{file:string; kind:string; count:number}>; scanned:number } {
  const findings: Array<{file:string; kind:string; count:number}> = [];
  let scanned = 0;
  const walk = (dir: string) => {
    if (scanned >= maxFiles) return;
    let entries: any[] = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (scanned >= maxFiles) return;
      if (SKIP.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.isFile()) continue;
      const ext = e.name.includes(".") ? "." + e.name.split(".").pop()!.toLowerCase() : "";
      if (e.name !== ".env" && e.name !== ".env.local" && !TEXT_EXT.has(ext)) continue;
      let st; try { st = statSync(full); } catch { continue; }
      if (st.size > 512_000) continue;
      scanned++;
      let text = ""; try { text = readFileSync(full, "utf8"); } catch { continue; }
      for (const p of PATTERNS) {
        const m = text.match(p.re);
        if (m && m.length) findings.push({ file: relative(root, full), kind: p.name, count: m.length });
      }
    }
  };
  walk(root);
  return { findings, scanned };
}
