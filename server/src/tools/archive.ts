import { deflateRawSync } from "node:zlib";
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { Tool } from "./types.js";
import { isProtected } from "./types.js";

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

async function zipFiles(files: { name: string; data: Buffer }[]): Promise<Buffer> {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const file of files) {
    const name = Buffer.from(file.name.replace(/\\/g, "/"), "utf8");
    const packed = deflateRawSync(file.data);
    const crc = crc32(file.data);
    if (file.data.length > 0xffffffff || packed.length > 0xffffffff || offset > 0xffffffff) throw new Error("ZIP64 archives are not supported; this bundle is too large.");
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28); name.copy(local, 30);
    locals.push(local, packed);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38); central.writeUInt32LE(offset, 42);
    name.copy(central, 46); centrals.push(central);
    offset += local.length + packed.length;
  }
  const centralSize = centrals.reduce((size, part) => size + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

export const createArchiveTool: Tool = {
  name: "create_zip",
  description: "Bundle selected files or folders from the current workspace into a .zip archive. Directories are traversed without following symlinks; paths outside the workspace and protected Spyro files are rejected.",
  parameters: {
    type: "object",
    properties: {
      paths: { type: "array", items: { type: "string" }, minItems: 1, description: "Workspace-relative files or folders to include." },
      output: { type: "string", description: "Workspace-relative destination .zip path (default: bundle.zip)." },
    },
    required: ["paths"],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    const root = await realpath(ctx.cwd);
    const output = resolve(root, String(args.output || "bundle.zip"));
    if (!inside(root, output) || !/\.zip$/i.test(output)) return "Error: output must be a .zip path inside the current workspace.";
    if (isProtected(ctx, output)) return "Error: output is inside a protected Spyro Studio folder.";

    const files: { name: string; data: Buffer }[] = [];
    let total = 0;
    const addPath = async (candidate: string): Promise<void> => {
      const abs = resolve(root, candidate);
      if (!inside(root, abs) || abs === output) throw new Error(`Path is outside the workspace or is the output archive: ${candidate}`);
      const actual = await realpath(abs);
      if (!inside(root, actual)) throw new Error(`Symlink target is outside the workspace: ${candidate}`);
      if (isProtected(ctx, actual)) throw new Error(`Protected Spyro Studio path: ${candidate}`);
      const info = await lstat(abs);
      if (info.isSymbolicLink()) throw new Error(`Symlinks are not included: ${candidate}`);
      if (info.isDirectory()) {
        for (const entry of await readdir(abs, { withFileTypes: true })) {
          await addPath(resolve(abs, entry.name));
        }
      } else if (info.isFile()) {
        if (files.length >= 5000) throw new Error("Archive is limited to 5,000 files.");
        total += info.size;
        if (total > 1024 * 1024 * 1024) throw new Error("Archive is limited to 1 GB uncompressed.");
        files.push({ name: relative(root, abs), data: await readFile(abs) });
      } else {
        throw new Error(`Unsupported file type: ${candidate}`);
      }
    };

    try {
      const inputs = Array.isArray(args.paths) ? args.paths : [];
      if (!inputs.length) return "Error: provide at least one path to bundle.";
      for (const item of inputs) await addPath(String(item));
      if (!files.length) return "Error: no files were found to bundle.";
      const archive = await zipFiles(files);
      await mkdir(dirname(output), { recursive: true });
      const actualParent = await realpath(dirname(output));
      if (!inside(root, actualParent) || isProtected(ctx, actualParent)) throw new Error("Output folder is outside the workspace or protected.");
      try {
        if ((await lstat(output)).isSymbolicLink()) throw new Error("Refusing to overwrite a symbolic link.");
      } catch (err: any) {
        if (err?.code !== "ENOENT") throw err;
      }
      ctx.markEdit?.(output);
      await writeFile(output, archive);
      const rel = relative(root, output).split(sep).join("/");
      ctx.emit({ type: "artifact", path: rel, name: output.split(sep).pop() || output, mime: "application/zip", size: archive.length });
      return `Created ${rel.split("/").pop()} with ${files.length} file(s) (${total} bytes uncompressed); it is attached in this chat.`;
    } catch (err: any) {
      return `Could not create ZIP archive: ${err?.message || String(err)}`;
    }
  },
};
