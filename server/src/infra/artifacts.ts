import { closeSync, lstatSync, openSync, readFileSync, realpathSync, readSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";

export interface WorkspaceArtifact {
  path: string;
  name: string;
  mime: string;
  size: number;
}

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".html": "text/html",
  ".htm": "text/html",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isValidContainer(path: string, ext: string): boolean {
  if (ext === ".mp4" || ext === ".webm") {
    const header = Buffer.alloc(12);
    const fd = openSync(path, "r");
    let count = 0;
    try { count = readSync(fd, header, 0, header.length, 0); }
    finally { closeSync(fd); }
    if (ext === ".mp4") return count >= 8 && header.subarray(4, 8).toString("ascii") === "ftyp";
    return count >= 4 && header.subarray(0, 4).toString("hex") === "1a45dfa3";
  }
  const bytes = readFileSync(path);
  if (ext === ".pdf") return bytes.subarray(0, 1024).toString("latin1").includes("%PDF-");
  if ([".zip", ".xlsx", ".pptx", ".docx"].includes(ext)) {
    if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
    if (ext === ".zip") return true;
    const archiveNames = bytes.toString("latin1");
    const required = ext === ".xlsx" ? "xl/workbook.xml" : ext === ".pptx" ? "ppt/presentation.xml" : "word/document.xml";
    return archiveNames.includes(required);
  }
  return true;
}

/** Find successful workspace files explicitly named by a completed shell command. */
export function artifactsMentionedByShell(output: string, cwd: string, protectedDirs: string[], requireSuccessfulExitCode = true): WorkspaceArtifact[] {
  if (requireSuccessfulExitCode && !/\[exit code: 0\]\s*$/.test(output)) return [];
  const root = resolve(cwd);
  const candidates = new Set<string>();
  const pattern = /(?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_.-]+\.(?:pdf|zip|xlsx|pptx|docx|csv|txt|md|html?|svg|mp4|webm)\b/gi;
  for (const match of output.matchAll(pattern)) {
    const text = match[0];
    candidates.add(resolve(root, text));
    // If output included an absolute Unix path, the regex match starts after its leading slash.
    const index = match.index ?? 0;
    if (index > 0 && output[index - 1] === "/") candidates.add(resolve("/", text));
  }
  const found: WorkspaceArtifact[] = [];
  for (const candidate of candidates) {
    try {
      const actual = realpathSync(candidate);
      if (!isInside(root, actual) || protectedDirs.some((dir) => actual === dir || actual.startsWith(`${dir.replace(/\/$/, "")}/`))) continue;
      if (lstatSync(candidate).isSymbolicLink() || !statSync(actual).isFile()) continue;
      const size = statSync(actual).size;
      if (size < 1 || size > 1024 * 1024 * 1024) continue;
      const ext = extname(actual).toLowerCase();
      if (!isValidContainer(actual, ext)) continue;
      const rel = relative(root, actual).split(sep).join("/");
      found.push({ path: rel, name: basename(actual), mime: MIME[ext] || "application/octet-stream", size });
    } catch {
      // An output path that is not a readable workspace file is not an attachment.
    }
  }
  return [...new Map(found.map((item) => [item.path, item])).values()];
}
