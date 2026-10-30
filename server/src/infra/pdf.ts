import { inflateSync } from "node:zlib";

/**
 * Minimal PDF text extraction.
 *
 * There is no PDF library in this project, so this walks the raw file, finds
 * content streams, inflates the FlateDecode ones (Node's zlib), and pulls text
 * out of the Tj/TJ text-showing operators. It handles ordinary text PDFs; it
 * does NOT decode embedded fonts with custom encodings, so scanned/image-only
 * PDFs and PDFs with exotic CID encodings will yield little or nothing.
 */

const MAX_BYTES = 25 * 1024 * 1024;

/** Decode PDF literal strings, handling escapes and octal codes. */
function decodeLiteral(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const n = s[++i];
    switch (n) {
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "b": out += "\b"; break;
      case "f": out += "\f"; break;
      case "(": out += "("; break;
      case ")": out += ")"; break;
      case "\\": out += "\\"; break;
      case "\n": break;                 // line continuation
      default: {
        if (/[0-7]/.test(n)) {
          let oct = n;
          while (oct.length < 3 && /[0-7]/.test(s[i + 1] || "")) oct += s[++i];
          out += String.fromCharCode(parseInt(oct, 8));
        } else {
          out += n;
        }
      }
    }
  }
  return out;
}

/** Decode a PDF hex string <48656C6C6F>. */
function decodeHex(s: string): string {
  const hex = s.replace(/[^0-9A-Fa-f]/g, "");
  let out = "";
  for (let i = 0; i + 1 < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}

/** Pull show-text operands out of one decoded content stream. */
function extractFromContent(content: string): string {
  const parts: string[] = [];
  // Match: (literal) Tj | <hex> Tj | [ (a) -20 (b) ] TJ | <hex> Tj
  const re =
    /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|\bTJ\b|\bTj\b|\bTd\b|\bTD\b|\bT\*\b|\bET\b/g;

  let pending = "";
  let lastWasNewline = true;
  const pushText = (t: string) => {
    if (!t) return;
    if (lastWasNewline && parts.length) parts.push("\n");
    parts.push(t);
    lastWasNewline = false;
  };

  const tokens = content.match(re) || [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.startsWith("(") || tok.startsWith("<")) {
      pending += tok.startsWith("(") ? decodeLiteral(tok.slice(1, -1)) : decodeHex(tok.slice(1, -1));
      i++;
      // If the very next token is Tj/TJ, flush as a shown string.
      const nxt = tokens[i + 1];
      if (nxt === "Tj" || nxt === "TJ" || nxt === "'" || nxt === '"') {
        pushText(pending);
        pending = "";
        i += 2;
      }
      continue;
    }
    if (tok === "Tj" || tok === "TJ") {
      pushText(pending);
      pending = "";
      i++;
      continue;
    }
    if (tok === "Td" || tok === "TD" || tok === "T*" || tok === "ET") {
      if (pending) pushText(pending);
      pending = "";
      lastWasNewline = true;
      parts.push("\n");
      i++;
      continue;
    }
    i++;
  }
  if (pending) pushText(pending);
  return parts.join("");
}

function decodeAscii85(input: Buffer): Buffer {
  const source = input.toString("ascii").replace(/\s+/g, "").replace(/^<~/, "").replace(/~>[\s\S]*$/, "");
  const out: number[] = [];
  let group: number[] = [];
  const flush = (final: boolean) => {
    if (!group.length) return;
    if (final && group.length === 1) throw new Error("Invalid ASCII85 group");
    const count = group.length;
    while (group.length < 5) group.push(84); // 'u' padding, as defined by ASCII85
    let value = 0;
    for (const digit of group) value = value * 85 + digit;
    if (value > 0xffffffff) throw new Error("ASCII85 value out of range");
    const bytes = [
      Math.floor(value / 0x1000000) & 255,
      Math.floor(value / 0x10000) & 255,
      Math.floor(value / 0x100) & 255,
      value & 255,
    ];
    out.push(...bytes.slice(0, final ? count - 1 : 4));
    group = [];
  };

  for (const char of source) {
    if (char === "z") {
      if (group.length) throw new Error("Invalid ASCII85 zero group");
      out.push(0, 0, 0, 0);
      continue;
    }
    const digit = char.charCodeAt(0) - 33;
    if (digit < 0 || digit > 84) throw new Error("Invalid ASCII85 character");
    group.push(digit);
    if (group.length === 5) flush(false);
  }
  flush(true);
  return Buffer.from(out);
}

function decodeAsciiHex(input: Buffer): Buffer {
  const hex = input.toString("ascii").replace(/\s+/g, "").replace(/>.*/, "").replace(/[^0-9a-f]/gi, "");
  return Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex");
}

function decodeRunLength(input: Buffer): Buffer {
  const out: number[] = [];
  for (let i = 0; i < input.length;) {
    const length = input[i++];
    if (length === 128) break;
    if (length <= 127) {
      const count = length + 1;
      for (let end = Math.min(i + count, input.length); i < end; i++) out.push(input[i]);
    } else {
      if (i >= input.length) break;
      const byte = input[i++];
      for (let n = 0; n < 257 - length; n++) out.push(byte);
    }
  }
  return Buffer.from(out);
}

export interface PdfResult {
  text: string;
  pages: number;
  truncated: boolean;
}

export function extractPdfText(buf: Buffer): PdfResult {
  let truncated = false;
  let data = buf;
  if (data.length > MAX_BYTES) {
    data = data.subarray(0, MAX_BYTES);
    truncated = true;
  }
  const raw = data.toString("latin1");

  const chunks: string[] = [];

  // Walk "N 0 obj ... << dict >> stream ... endstream" blocks.
  // Require a non-word boundary so the `stream` suffix of `endstream` is not
  // mistaken for a new content stream (which would skip later PDF pages).
  const streamRe = /(?:^|[^A-Za-z])stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const endIdx = raw.indexOf("endstream", start);
    if (endIdx === -1) continue;

    // Dictionary is the few hundred bytes before "stream".
    const dictStart = Math.max(0, m.index - 600);
    const dict = raw.slice(dictStart, m.index);

    let body: Buffer<ArrayBufferLike> = Buffer.from(raw.slice(start, endIdx).replace(/\r?\n$/, ""), "latin1");
    const filterMatch = dict.match(/\/Filter\s*(?:\[([^\]]+)\]|\/(\w+))/);
    const filters = filterMatch
      ? (filterMatch[1] || `/${filterMatch[2]}`).match(/\/(\w+)/g)?.map((f) => f.slice(1)) || []
      : [];
    if (/\/Filter\b/.test(dict) && !filterMatch) continue;
    if (filters.some((f) => !["ASCII85Decode", "FlateDecode", "ASCIIHexDecode", "RunLengthDecode"].includes(f))) continue;
    try {
      for (const filter of filters) {
        if (filter === "ASCII85Decode") body = decodeAscii85(body);
        else if (filter === "ASCIIHexDecode") body = decodeAsciiHex(body);
        else if (filter === "RunLengthDecode") body = decodeRunLength(body);
        else if (filter === "FlateDecode") body = inflateSync(body, { maxOutputLength: 64 * 1024 * 1024 });
      }
    } catch {
      continue; // image, malformed, or unsupported stream
    }

    const text = extractFromContent(body.toString("latin1"));
    if (text.trim()) chunks.push(text);
    streamRe.lastIndex = endIdx;
  }

  const pageCount = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
  const text = chunks.join("\n\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  return { text, pages: pageCount || chunks.length, truncated };
}
