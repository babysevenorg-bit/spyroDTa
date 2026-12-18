import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, extname, join, relative, sep } from "node:path";
import { tmpdir } from "node:os";
import mammoth from "mammoth";
import HTMLtoDOCX from "html-to-docx";
import JSZip from "jszip";

/**
 * Local, dependency-light reader/writer for the documents Spyro can edit in the
 * chat panel. Everything happens on this machine: the server parses a workspace
 * file into JSON, the web editor changes that JSON, and the server writes the
 * same format back. No document ever leaves the computer.
 *
 * The modern Office formats are read and written directly. OpenDocument, RTF,
 * and the legacy 97 formats are converted through LibreOffice in a throwaway
 * profile, so the chat editor can still work with them without a cloud service.
 */

export type OfficeKind =
  | "xlsx"
  | "xls"
  | "ods"
  | "csv"
  | "tsv"
  | "docx"
  | "doc"
  | "odt"
  | "rtf"
  | "pptx"
  | "ppt"
  | "odp"
  | "pdf";

export type OfficeMode = "sheet" | "word" | "deck" | "pdf";

export type CanonicalKind = "xlsx" | "docx" | "pptx";

const KIND_BY_EXTENSION: Record<string, OfficeKind> = {
  ".xlsx": "xlsx",
  ".xls": "xls",
  ".ods": "ods",
  ".csv": "csv",
  ".tsv": "tsv",
  ".docx": "docx",
  ".doc": "doc",
  ".odt": "odt",
  ".rtf": "rtf",
  ".pptx": "pptx",
  ".ppt": "ppt",
  ".odp": "odp",
  ".pdf": "pdf",
};

const MODE_BY_KIND: Record<OfficeKind, OfficeMode> = {
  xlsx: "sheet",
  xls: "sheet",
  ods: "sheet",
  csv: "sheet",
  tsv: "sheet",
  docx: "word",
  doc: "word",
  odt: "word",
  rtf: "word",
  pptx: "deck",
  ppt: "deck",
  odp: "deck",
  pdf: "pdf",
};

/** Formats that are converted to a modern Office file before editing. */
const CANONICAL_BY_KIND: Partial<Record<OfficeKind, CanonicalKind>> = {
  xls: "xlsx",
  ods: "xlsx",
  doc: "docx",
  odt: "docx",
  rtf: "docx",
  ppt: "pptx",
  odp: "pptx",
};

const KIND_NOTE: Partial<Record<OfficeKind, string>> = {
  odt: "OpenDocument text is converted with LibreOffice in both directions. Complex layout may shift when saved.",
  ods: "OpenDocument spreadsheets are converted with LibreOffice in both directions. Formulas and styles may be simplified.",
  odp: "OpenDocument presentations are converted with LibreOffice in both directions. Slide design may shift slightly.",
  rtf: "Rich Text Format is converted with LibreOffice in both directions. Complex formatting may simplify.",
  csv: "Comma-separated values are edited as a grid and saved back as plain text.",
  tsv: "Tab-separated values are edited as a grid and saved back as plain text.",
  doc: "This Word 97 document is edited through .docx and saved back in the older format.",
  xls: "This Excel 97 workbook is edited through .xlsx and saved back in the older format.",
  ppt: "This PowerPoint 97 deck is edited through .pptx and saved back in the older format.",
  pdf: "PDF files are read-only in the chat editor. Convert the document to .docx to edit its text.",
};

export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export function officeKind(path: string): OfficeKind | null {
  return KIND_BY_EXTENSION[extname(path).toLowerCase()] ?? null;
}

export function officeMode(kind: OfficeKind): OfficeMode {
  return MODE_BY_KIND[kind];
}

const MAX_FILE_BYTES = 40 << 20;
const MAX_DELIMITED_BYTES = 12 << 20;
const MAX_EXCEL_ROWS = 400;
const MAX_EXCEL_COLS = 40;

const execFileAsync = promisify(execFile);
let libreOfficeAvailable: boolean | undefined;

export interface OfficeCell {
  /** Text shown in the grid. Formulas are returned separately. */
  text: string;
  /** Formula body without the leading "=". */
  formula?: string;
}

export interface OfficeSheet {
  name: string;
  rows: number;
  columns: number;
  /** Column widths in Excel character units, when the file defines them. */
  widths: number[];
  cells: OfficeCell[][];
  truncated: boolean;
}

export interface OfficeDocument {
  kind: OfficeKind;
  mode: OfficeMode;
  name: string;
  file: string;
  size: number;
  /** Extra explanation shown under the editor, e.g. a conversion warning. */
  note?: string;
  sheets?: OfficeSheet[];
  html?: string;
  warnings?: string[];
  slides?: { name: string; runs: string[] }[];
}

export interface OfficeSavePayload {
  kind?: OfficeKind;
  html?: string;
  sheets?: { name: string; cells: { row: number; column: number; value: string }[] }[];
  slides?: { slide: number; runs: string[] }[];
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(parseInt(code, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function encodeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const TEXT_RUN = /<a:t(\s[^>]*)?>([\s\S]*?)<\/a:t>/g;

async function readPptx(buffer: Buffer): Promise<OfficeDocument["slides"]> {
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)?.[1] || 0) - Number(b.match(/slide(\d+)/)?.[1] || 0));
  const slides = [];
  for (const name of slideNames) {
    const xml = await zip.files[name].async("string");
    const runs: string[] = [];
    for (const match of xml.matchAll(TEXT_RUN)) runs.push(decodeXmlEntities(match[2] || ""));
    slides.push({ name: `Slide ${slides.length + 1}`, runs });
  }
  return slides;
}

async function writePptx(buffer: Buffer, updates: { slide: number; runs: string[] }[]): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)?.[1] || 0) - Number(b.match(/slide(\d+)/)?.[1] || 0));
  for (const update of updates) {
    const name = slideNames[update.slide - 1];
    if (!name) continue;
    let xml = await zip.files[name].async("string");
    let runIndex = 0;
    xml = xml.replace(TEXT_RUN, (whole, attrs: string | undefined, _body: string) => {
      const text = update.runs[runIndex++];
      if (text === undefined) return whole;
      const keepSpace = /^\s|\s$/.test(text);
      const attr = `${attrs || ""}${keepSpace && !/xml:space=/.test(attrs || "") ? ' xml:space="preserve"' : ""}`;
      return `<a:t${attr}>${encodeXmlText(text)}</a:t>`;
    });
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

function cellFromExcelCell(cell: any): OfficeCell {
  const formula = typeof cell?.formula === "string" ? cell.formula : undefined;
  let text = typeof cell?.text === "string" ? cell.text : String(cell?.text ?? "");
  if (!text && cell?.value != null) {
    if (typeof cell.value === "object") {
      if (Array.isArray(cell.value.richText)) text = cell.value.richText.map((part: any) => part.text || "").join("");
      else if (typeof cell.value.text === "string") text = cell.value.text;
    } else {
      text = String(cell.value);
    }
  }
  return formula ? { text, formula } : { text };
}

async function readXlsx(buffer: Buffer): Promise<OfficeSheet[]> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  const sheets: OfficeSheet[] = [];
  workbook.eachSheet((worksheet: any) => {
    const rowCount = Math.min(worksheet.rowCount || 0, MAX_EXCEL_ROWS);
    const columnCount = Math.min(worksheet.columnCount || 0, MAX_EXCEL_COLS);
    const cells: OfficeCell[][] = [];
    for (let row = 1; row <= rowCount; row++) {
      const line: OfficeCell[] = [];
      for (let column = 1; column <= columnCount; column++) line.push(cellFromExcelCell(worksheet.getCell(row, column)));
      cells.push(line);
    }
    const widths = Array.from({ length: columnCount }, (_, index) => Number(worksheet.getColumn(index + 1)?.width) || 0);
    sheets.push({
      name: worksheet.name,
      rows: worksheet.rowCount || 0,
      columns: worksheet.columnCount || 0,
      widths,
      cells,
      truncated: (worksheet.rowCount || 0) > MAX_EXCEL_ROWS || (worksheet.columnCount || 0) > MAX_EXCEL_COLS,
    });
  });
  return sheets;
}

function parseEditableValue(raw: string): unknown {
  const value = raw.trim();
  if (value.startsWith("=")) return { formula: value.slice(1) };
  if (value === "") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return Number(value);
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  return raw;
}

async function writeXlsx(buffer: Buffer, updates: { name: string; cells: { row: number; column: number; value: string }[] }[]): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  for (const update of updates) {
    const worksheet = workbook.getWorksheet(update.name) || workbook.addWorksheet(update.name);
    for (const entry of update.cells) {
      if (!Number.isInteger(entry.row) || !Number.isInteger(entry.column) || entry.row < 1 || entry.column < 1) continue;
      worksheet.getCell(entry.row, entry.column).value = parseEditableValue(String(entry.value ?? "")) as any;
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function readWord(buffer: Buffer): Promise<{ html: string; warnings: string[] }> {
  const result = await mammoth.convertToHtml({ buffer });
  return {
    html: result.value,
    warnings: result.messages.map((message) => message.message).filter(Boolean).slice(0, 8),
  };
}

function sanitizeHtml(html: string): string {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .slice(0, 4_000_000);
}

async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "spyro-office-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function requireLibreOffice(): Promise<void> {
  if (libreOfficeAvailable === undefined) {
    try {
      await execFileAsync("soffice", ["--version"], { timeout: 20_000 });
      libreOfficeAvailable = true;
    } catch {
      libreOfficeAvailable = false;
    }
  }
  if (!libreOfficeAvailable) {
    throw new Error("This file type needs LibreOffice to open and save. Install LibreOffice (soffice) and try again.");
  }
}

/**
 * Convert a file with LibreOffice using a throwaway profile so a running
 * LibreOffice window cannot lock us out. Returns the path of the converted file.
 */
async function convertFile(input: string, targetExt: string, workDir: string): Promise<string> {
  await requireLibreOffice();
  const outDir = join(workDir, `out-${randomUUID()}`);
  const profile = join(workDir, `profile-${randomUUID()}`);
  await mkdir(outDir, { recursive: true });
  const args = [
    `-env:UserInstallation=file://${profile}`,
    "--headless",
    "--nologo",
    "--nodefault",
    "--norestore",
    "--nolockcheck",
    "--convert-to",
    targetExt,
    "--outdir",
    outDir,
    input,
  ];
  try {
    await execFileAsync("soffice", args, {
      timeout: 120_000,
      maxBuffer: 4 << 20,
      env: { ...process.env, SAL_USE_VCLPLUGIN: "svp" },
    });
  } catch (error: any) {
    const detail = String(error?.stderr || error?.stdout || error?.message || "").trim().split("\n").slice(-2).join(" ");
    throw new Error(`LibreOffice could not convert ${basename(input)}${detail ? `: ${detail}` : "."}`);
  }
  const output = join(outDir, `${basename(input, extname(input))}.${targetExt}`);
  const info = await stat(output).catch(() => null);
  if (!info?.isFile() || info.size === 0) throw new Error(`LibreOffice did not produce a .${targetExt} file.`);
  return output;
}

async function convertBuffer(buffer: Buffer, fromExt: string, toExt: string): Promise<Buffer> {
  return withTempDir(async (dir) => {
    const input = join(dir, `document.${fromExt}`);
    await writeFile(input, buffer);
    return readFile(await convertFile(input, toExt, dir));
  });
}

function detectDelimiter(text: string, kind: OfficeKind): string {
  if (kind === "tsv") return "\t";
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = 0;
  for (const candidate of candidates) {
    let count = 0;
    let quoted = false;
    for (const character of firstLine) {
      if (character === '"') quoted = !quoted;
      else if (!quoted && character === candidate) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = candidate;
    }
  }
  return best;
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === '"' && field === "") {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  row.push(field);
  if (row.length > 1 || row[0] !== "") rows.push(row);
  while (rows.length > 0 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") rows.pop();
  return rows;
}

function serializeDelimited(rows: string[][], delimiter: string): string {
  const escape = (value: string) => {
    const text = String(value ?? "");
    return text.includes('"') || text.includes("\n") || text.includes("\r") || text.includes(delimiter)
      ? `"${text.replace(/"/g, '""')}"`
      : text;
  };
  return rows.map((row) => row.map(escape).join(delimiter)).join("\r\n") + "\r\n";
}

function sheetFromRows(rows: string[][], name: string): OfficeSheet {
  const rowCount = rows.length;
  const columnCount = rows.reduce((total, row) => Math.max(total, row.length), 0);
  const shownRows = Math.min(rowCount, MAX_EXCEL_ROWS);
  const shownColumns = Math.min(columnCount, MAX_EXCEL_COLS);
  const cells: OfficeCell[][] = [];
  for (let row = 0; row < shownRows; row++) {
    const line: OfficeCell[] = [];
    for (let column = 0; column < shownColumns; column++) line.push({ text: rows[row]?.[column] ?? "" });
    cells.push(line);
  }
  return {
    name,
    rows: rowCount,
    columns: columnCount,
    widths: [],
    cells,
    truncated: rowCount > MAX_EXCEL_ROWS || columnCount > MAX_EXCEL_COLS,
  };
}

function applyGridUpdates(
  rows: string[][],
  updates: { name: string; cells: { row: number; column: number; value: string }[] }[],
): string[][] {
  const next = rows.map((row) => [...row]);
  for (const sheet of updates.slice(0, 40)) {
    for (const entry of Array.isArray(sheet.cells) ? sheet.cells : []) {
      const row = Number(entry.row);
      const column = Number(entry.column);
      if (!Number.isInteger(row) || !Number.isInteger(column) || row < 1 || column < 1) continue;
      while (next.length < row) next.push([]);
      const line = next[row - 1];
      while (line.length < column) line.push("");
      line[column - 1] = String(entry.value ?? "");
    }
  }
  return next;
}

async function readCanonical(buffer: Buffer, kind: CanonicalKind): Promise<Partial<OfficeDocument>> {
  if (kind === "xlsx") return { sheets: await readXlsx(buffer) };
  if (kind === "docx") return readWord(buffer);
  return { slides: await readPptx(buffer) };
}

export async function readOfficeDocument(target: string): Promise<OfficeDocument> {
  const kind = officeKind(target);
  if (!kind) throw new Error("This file type cannot be opened in the document editor.");
  const info = await stat(target);
  if (!info.isFile()) throw new Error("Not a file.");
  if (info.size > MAX_FILE_BYTES) throw new Error("That document is too large to edit in the chat panel (40 MB limit).");
  const base: OfficeDocument = {
    kind,
    mode: officeMode(kind),
    name: basename(target),
    file: target,
    size: info.size,
    note: KIND_NOTE[kind],
  };

  if (kind === "pdf") return base;

  if (kind === "csv" || kind === "tsv") {
    if (info.size > MAX_DELIMITED_BYTES) throw new Error("That delimited file is too large to edit in the chat panel (12 MB limit).");
    const text = await readFile(target, "utf8");
    const rows = parseDelimited(text, detectDelimiter(text, kind));
    return { ...base, sheets: [sheetFromRows(rows, basename(target).replace(/\.[^.]+$/, ""))] };
  }

  if (kind === "xlsx" || kind === "docx" || kind === "pptx") {
    return { ...base, ...(await readCanonical(await readFile(target), kind)) };
  }

  const canonical = CANONICAL_BY_KIND[kind];
  if (!canonical) throw new Error("This file type cannot be opened in the document editor.");
  return withTempDir(async (dir) => {
    const converted = await convertFile(target, canonical, dir);
    return { ...base, ...(await readCanonical(await readFile(converted), canonical)) };
  });
}

/** Canonical bytes used for the visual deck preview (pptx-preview only reads .pptx). */
export async function officePreviewBuffer(target: string): Promise<{ buffer: Buffer; mime: string }> {
  const kind = officeKind(target);
  if (!kind) throw new Error("This file type cannot be previewed here.");
  if (kind === "pptx") return { buffer: await readFile(target), mime: PPTX_MIME };
  if (kind === "ppt" || kind === "odp") {
    return { buffer: await convertBuffer(await readFile(target), kind, "pptx"), mime: PPTX_MIME };
  }
  return { buffer: await readFile(target), mime: "application/octet-stream" };
}

async function saveSheet(
  kind: OfficeKind,
  target: string,
  original: Buffer,
  sheets: { name: string; cells: { row: number; column: number; value: string }[] }[],
): Promise<Buffer> {
  if (kind === "csv" || kind === "tsv") {
    const text = original.toString("utf8");
    const delimiter = detectDelimiter(text, kind);
    return Buffer.from(serializeDelimited(applyGridUpdates(parseDelimited(text, delimiter), sheets), delimiter), "utf8");
  }
  if (kind === "xlsx") return writeXlsx(original, sheets);
  return withTempDir(async (dir) => {
    const base = await readFile(await convertFile(target, "xlsx", dir));
    const updated = await writeXlsx(base, sheets);
    const input = join(dir, `updated-${randomUUID()}.xlsx`);
    await writeFile(input, updated);
    return readFile(await convertFile(input, kind === "xls" ? "xls" : "ods", dir));
  });
}

async function saveWord(kind: OfficeKind, html: string): Promise<Buffer> {
  const clean = sanitizeHtml(html);
  if (!clean.trim()) throw new Error("The document is empty.");
  const result = await HTMLtoDOCX(clean, null, { table: { row: { cantSplit: true } } });
  const docx = Buffer.isBuffer(result) ? result : Buffer.from(await (result as Blob).arrayBuffer());
  if (kind === "docx") return docx;
  return convertBuffer(docx, "docx", kind);
}

async function saveDeck(
  kind: OfficeKind,
  target: string,
  original: Buffer,
  slides: { slide: number; runs: string[] }[],
): Promise<Buffer> {
  if (kind === "pptx") return writePptx(original, slides);
  return withTempDir(async (dir) => {
    const base = await readFile(await convertFile(target, "pptx", dir));
    const updated = await writePptx(base, slides);
    const input = join(dir, `updated-${randomUUID()}.pptx`);
    await writeFile(input, updated);
    return readFile(await convertFile(input, kind === "ppt" ? "ppt" : "odp", dir));
  });
}

export async function saveOfficeDocument(
  target: string,
  payload: OfficeSavePayload,
): Promise<{ kind: OfficeKind; size: number; name: string }> {
  const kind = officeKind(target);
  if (!kind) throw new Error("This file type cannot be saved from the document editor.");
  if (kind === "pdf") throw new Error("PDF files are read-only in the chat editor. Convert the document to .docx to edit it.");
  if (payload.kind && payload.kind !== kind) throw new Error("The document type changed while editing. Reload the preview and try again.");
  const info = await stat(target);
  if (!info.isFile()) throw new Error("Not a file.");
  if (info.size > MAX_FILE_BYTES) throw new Error("That document is too large to edit in the chat panel (40 MB limit).");
  if ((kind === "csv" || kind === "tsv") && info.size > MAX_DELIMITED_BYTES) {
    throw new Error("That delimited file is too large to edit in the chat panel (12 MB limit).");
  }
  const original = await readFile(target);

  const sheets = Array.isArray(payload.sheets) ? payload.sheets.slice(0, 40) : [];
  const cellCount = sheets.reduce((total, sheet) => total + (Array.isArray(sheet.cells) ? sheet.cells.length : 0), 0);
  if (cellCount > 100_000) throw new Error("That save contains too many changed cells.");
  const slides = Array.isArray(payload.slides) ? payload.slides.slice(0, 400) : [];

  const mode = officeMode(kind);
  let next: Buffer;
  if (mode === "sheet") next = await saveSheet(kind, target, original, sheets);
  else if (mode === "word") next = await saveWord(kind, String(payload.html ?? ""));
  else if (mode === "deck") next = await saveDeck(kind, target, original, slides);
  else throw new Error("PDF files are read-only in the chat editor.");

  if (next.length < (kind === "csv" || kind === "tsv" ? 1 : 100)) throw new Error("The document writer produced an empty file; nothing was saved.");
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, next);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return { kind, size: next.length, name: basename(target) };
}

/** Workspace-relative path, used by the API responses. */
export function officeRelativePath(cwd: string, target: string): string {
  return relative(cwd, target).split(sep).join("/");
}
