import { inflateRawSync } from "node:zlib";

/** Extract plain text from the main Word document part of a DOCX ZIP archive. */
export function extractDocxText(bytes: Buffer): string {
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > bytes.length) throw new Error("Invalid DOCX archive");
  const entries = bytes.readUInt16LE(eocd + 10);
  let cursor = bytes.readUInt32LE(eocd + 16);
  for (let i = 0; i < entries; i++) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error("Invalid DOCX directory");
    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    if (name === "word/document.xml") {
      if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("Invalid DOCX document part");
      const localName = bytes.readUInt16LE(localOffset + 26);
      const localExtra = bytes.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localName + localExtra;
      const compressed = bytes.subarray(start, start + compressedSize);
      const xml = (method === 0 ? compressed : method === 8 ? inflateRawSync(compressed, { maxOutputLength: 10 * 1024 * 1024 }) : (() => { throw new Error("Unsupported DOCX compression"); })()).toString("utf8");
      return xml
        .replace(/<w:tab\b[^>]*\/>/g, "\t")
        .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error("DOCX has no main document text");
}
