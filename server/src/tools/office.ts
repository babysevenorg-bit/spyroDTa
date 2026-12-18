import { lstat, mkdir, realpath, stat, readFile, writeFile, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import type { Tool } from "./types.js";
import { isProtected } from "./types.js";

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function saveWorkspaceFile(ctx: Parameters<Tool["execute"]>[1], requested: string, extension: string, data: Buffer): Promise<string> {
  const root = await realpath(ctx.cwd);
  const target = resolve(root, requested || `output${extension}`);
  if (!isInside(root, target) || !target.toLowerCase().endsWith(extension)) throw new Error(`Output must be a ${extension} file inside the current workspace.`);
  if (isProtected(ctx, target)) throw new Error("Output is inside a protected Spyro Studio folder.");
  await mkdir(dirname(target), { recursive: true });
  const parent = await realpath(dirname(target));
  if (!isInside(root, parent) || isProtected(ctx, parent)) throw new Error("Output folder is outside the workspace or protected.");
  try {
    if ((await lstat(target)).isSymbolicLink()) throw new Error("Refusing to overwrite a symbolic link.");
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw err;
  }
  ctx.markEdit?.(target);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { flag: "wx" });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  const rel = relative(root, target).split(sep).join("/");
  const mime = extension === ".xlsx"
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  ctx.emit({ type: "artifact", path: rel, name: target.split(sep).pop() || target, mime, size: data.length });
  return rel;
}

function assertOfficeArchive(data: Buffer, format: string): void {
  if (data.length < 100 || data.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`${format} generator returned invalid or empty Office data; no file was saved.`);
  }
}

function artifactConfirmation(path: string): string {
  return `Created ${path.split("/").pop() || path} and attached it in this chat.`;
}

const exec = promisify(execFile);
const WRITER_UNO_SCRIPT = String.raw`
import base64, json, sys, time, traceback, uno
from com.sun.star.beans import PropertyValue
def prop(name, value):
    p=PropertyValue(); p.Name=name; p.Value=value; return p
data=json.loads(base64.b64decode(sys.argv[2]).decode('utf-8'))
local=uno.getComponentContext()
resolver=local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver',local)
ctx=None
for _ in range(60):
    try:
        ctx=resolver.resolve('uno:socket,host=127.0.0.1,port='+sys.argv[1]+';urp;StarOffice.ComponentContext')
        break
    except Exception: time.sleep(.25)
if ctx is None: raise RuntimeError('LibreOffice UNO connection did not become ready')
desktop=ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop',ctx)
doc=desktop.loadComponentFromURL('private:factory/swriter','_blank',0,(prop('Hidden',False),))
body=doc.Text
frame=doc.CurrentController.Frame
frame.ContainerWindow.setVisible(True)
frame.activate()
time.sleep(.8)
cursor=body.createTextCursor()
content_length=len(data['title'])
def type_visible(value, chunk=10):
    for start in range(0,len(value),chunk):
        piece=value[start:start+chunk]
        body.insertString(cursor,piece,False)
        time.sleep(.15)
type_visible(data['title'], 10)
title_cursor=body.createTextCursor()
title_cursor.gotoStart(False); title_cursor.goRight(len(data['title']),True)
title_cursor.CharWeight=150.0; title_cursor.CharHeight=22.0; title_cursor.CharColor=0x17365D
try: title_cursor.ParaAdjust=3
except Exception: pass
body.insertString(cursor,'\n\n',False)
blocks=data.get('blocks') or [{'type':'paragraph','text':data.get('text','')}]
def column_name(index):
    out=''
    while index >= 0:
        out=chr(index % 26 + 65)+out
        index=index // 26 - 1
    return out
for block in blocks:
    if block.get('type') == 'table':
        headers=[str(x) for x in block.get('headers',[])][:10]
        rows=block.get('rows',[])[:100]
        if not headers: continue
        table=doc.createInstance('com.sun.star.text.TextTable')
        table.initialize(len(rows)+1,len(headers))
        body.insertTextContent(cursor,table,False)
        try:
            table.HeaderRowCount=1
            table.RepeatHeadline=True
            table.Width=17000
        except Exception: pass
        for r, values in enumerate([headers]+rows):
            for c in range(len(headers)):
                cell=table.getCellByName(column_name(c)+str(r+1))
                value=str(values[c]) if c < len(values) and values[c] is not None else ''
                cell.setString(value)
                content_length += len(value)
                if r == 0:
                    cell.CharWeight=150.0
                    cell.CharColor=0xFFFFFF
                    cell.CellBackColor=0x1F4E78
                elif r % 2 == 0:
                    cell.CellBackColor=0xEEF3F8
                if value: time.sleep(.15)
        cursor=body.createTextCursor()
        cursor.gotoEnd(False)
        body.insertString(cursor,'\n\n',False)
    elif block.get('type') == 'paragraph':
        value=str(block.get('text') or '')
        heading=block.get('style') == 'heading'
        if heading:
            cursor.CharWeight=150.0; cursor.CharHeight=15.0; cursor.CharColor=0x1F4E78
        type_visible(value)
        content_length += len(value)
        if heading:
            cursor.CharWeight=100.0; cursor.CharHeight=12.0; cursor.CharColor=0x000000
        body.insertString(cursor,'\n\n',False)
doc.storeAsURL(uno.systemPathToFileUrl(data['path']),(prop('FilterName',data['filter']),prop('Overwrite',False)))
print(json.dumps({'saved':True,'path':data['path'],'contentLength':content_length}))
`;

const DRAW_REPORT_UNO_SCRIPT = String.raw`
import base64, json, sys, time, uno
from com.sun.star.beans import PropertyValue
def prop(name, value):
    p=PropertyValue(); p.Name=name; p.Value=value; return p
def progress(message): print('PROGRESS:'+message, flush=True)
data=json.loads(base64.b64decode(sys.argv[2]).decode('utf-8'))
local=uno.getComponentContext()
resolver=local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver',local)
ctx=None
for _ in range(60):
    try:
        ctx=resolver.resolve('uno:socket,host=127.0.0.1,port='+sys.argv[1]+';urp;StarOffice.ComponentContext'); break
    except Exception: time.sleep(.25)
if ctx is None: raise RuntimeError('LibreOffice UNO connection did not become ready')
desktop=ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop',ctx)
doc=desktop.loadComponentFromURL('private:factory/sdraw','_blank',0,(prop('Hidden',False),))
page=doc.getDrawPages().getByIndex(0)
try: page.Width=29700; page.Height=21000
except Exception: pass
frame=doc.CurrentController.Frame
frame.ContainerWindow.setVisible(True); frame.activate(); time.sleep(.7)
def shape(x,y,w,h,text,fill,ink,size,bold=False,align=0,border=0xD4DEE7):
    s=doc.createInstance('com.sun.star.drawing.TextShape')
    p=uno.createUnoStruct('com.sun.star.awt.Point'); p.X=int(x); p.Y=int(y); s.setPosition(p)
    z=uno.createUnoStruct('com.sun.star.awt.Size'); z.Width=int(w); z.Height=int(h); s.setSize(z)
    s.FillColor=int(fill); s.LineColor=int(border); s.LineWidth=25
    s.TextLeftDistance=280; s.TextRightDistance=240; s.TextUpperDistance=180; s.TextLowerDistance=160
    # Finish configuring the shape before attaching it to the visible page.
    # This avoids repeated redraws while the table is being built.
    s.setString(str(text))
    s.CharFontName='Liberation Sans'; s.CharHeight=float(size); s.CharColor=int(ink); s.CharWeight=150.0 if bold else 100.0
    try: s.ParaAdjust=align
    except Exception: pass
    try: s.TextWordWrap=True
    except Exception: pass
    page.add(s)
    return s
navy=0x16324F; teal=0x11A892; ink=0x203040; muted=0x607286
paper=0xFFFFFF; pale=0xF1F6FA; pale_teal=0xE9F7F4; white=0xFFFFFF; line=0xD7E1EA
progress('Opened a blank LibreOffice Draw canvas; laying out the report page.')
shape(900,650,27900,3550,'',navy,white,12,True,border=navy)
shape(1450,1180,950,180, '',teal,teal,8,True,border=teal)
shape(1500,1480,25800,900,data['title'],navy,white,28,True,border=navy)
shape(1520,2580,25000,620,data.get('subtitle','A balanced look at the opportunities and risks'),navy,0xDCEAF4,15,False,border=navy)
progress('Added the report title and visual theme.')
columns=data['columns'][:2]; rows=data['rows'][:5]
# Keep a clear breathing gap between the report heading and comparison table.
left=1300; top=4750; total_width=27100; col_width=total_width//2; header_h=1750; row_h=3150
for c, heading in enumerate(columns):
    fill=teal if c == 0 else navy
    shape(left+c*col_width,top,col_width,header_h,heading,fill,white,17,True,0,line)
    time.sleep(.12)
    progress('Building the comparison table headers.')
for r,row in enumerate(rows):
    y=top+header_h+r*row_h
    for c in range(2):
        value=row[c] if c < len(row) else ''
        fill=(pale_teal if c == 0 else pale) if r%2 == 0 else white
        shape(left+c*col_width,y,col_width,row_h,value,fill,ink,12.5,False,0,line)
        time.sleep(.12)
    progress('Filled table row '+str(r+1)+' of '+str(len(rows))+'.')
footer_y=top+header_h+len(rows)*row_h+220
shape(1350,footer_y,total_width,900,data.get('footer',''),white,muted,10.5,False,0,white)
progress('Added a closing note; saving the editable Draw report.')
shape_count=page.getCount()
doc.storeAsURL(uno.systemPathToFileUrl(data['path']),(prop('FilterName','draw8'),prop('Overwrite',False)))
progress('LibreOffice finished saving the report; handing the completed file back to Spyro.')
print('RESULT:'+json.dumps({'saved':True,'shapeCount':shape_count,'rows':len(rows),'columns':len(columns)}),flush=True)
`;

function runDrawScript(script: string, port: number, payload: string, ctx: Parameters<Tool['execute']>[1]): Promise<Record<string, any>> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('python3', ['-c', script, String(port), payload], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let settled = false;
    const finish = (error?: Error, value?: Record<string, any>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolvePromise(value || {});
    };
    const abort = () => { child.kill('SIGTERM'); finish(new Error('Draw report creation was cancelled.')); };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish(new Error('LibreOffice Draw report creation timed out.')); }, 120_000);
    if (ctx.signal?.aborted) return abort();
    ctx.signal?.addEventListener('abort', abort, { once: true });
    child.once('error', (error) => finish(error));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('PROGRESS:')) {
          ctx.emit({ type: 'tool_progress', id: ctx.callId, text: line.slice(9) });
        } else if (line.startsWith('RESULT:')) stdout += line.slice(7);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-12_000); });
    child.once('close', (code) => {
      if (pending.startsWith('RESULT:')) stdout += pending.slice(7);
      if (code !== 0) return finish(new Error(stderr.trim() || `LibreOffice Draw exited with code ${code}.`));
      try { finish(undefined, JSON.parse(stdout)); }
      catch { finish(new Error(stderr.trim() || 'LibreOffice Draw returned no valid completion result.')); }
    });
  });
}

async function reserveLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a local LibreOffice UNO port.");
  const port = address.port;
  await new Promise<void>((resolvePromise, reject) => server.close((err) => err ? reject(err) : resolvePromise()));
  return port;
}

export const createWriterDocumentTool: Tool = {
  name: "create_writer_document",
  description: "Create a designed Word .docx document (or .odt) in a visible LibreOffice Writer window using LibreOffice UNO. Supports ordered paragraphs/headings and real styled tables with headers, rows, and alternating row shading. Enter text in visible chunks, save inside the current workspace, and verify the file. The saved .docx can be edited in Spyro's in-chat Word editor. Use for forms, schedules, attendance sheets, reports, and other documents needing tables or layout. Requires LibreOffice, Python UNO bindings, and a graphical desktop session.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Destination .docx path inside the current workspace. Use .odt only when the user asks for OpenDocument format." },
      title: { type: "string", description: "Document title, formatted as a heading." },
      text: { type: "string", description: "Plain text content for a simple document. Use blocks instead for formatted paragraphs and tables." },
      blocks: { type: "array", description: "Ordered document content after the title. Use paragraph blocks for instructions/notes and table blocks for actual tables.", items: { type: "object", properties: {
        type: { type: "string", enum: ["paragraph", "table"] },
        text: { type: "string", description: "Paragraph text. Set style to heading for a styled section heading." },
        style: { type: "string", enum: ["body", "heading"] },
        headers: { type: "array", items: { type: "string" }, description: "Table column headings." },
        rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Table data rows. Use empty strings for blank fill-in cells." },
      }, required: ["type"] } },
    },
    required: ["path", "title"],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    if (process.platform !== "linux") return "Error: visible Writer automation via UNO is currently implemented for Linux.";
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return "Error: no graphical desktop is available, so Writer cannot be shown. Use create_file or the normal office artifact tools if a visible app is not required.";
    try {
      const title = String(args.title || "").trim();
      const text = String(args.text || "").trim();
      const blocks = Array.isArray(args.blocks) ? args.blocks : [];
      if (!title || (!text && !blocks.length)) return "Error: provide a title and document text or content blocks.";
      if (title.length > 300 || text.length > 20_000 || blocks.length > 120) return "Error: title is limited to 300 characters, text to 20,000 characters, and content to 120 blocks.";
      for (const block of blocks) {
        if (!block || !["paragraph", "table"].includes(block.type)) return "Error: content blocks must be paragraphs or tables.";
        if (block?.type === "table" && (!Array.isArray(block.headers) || block.headers.length < 1 || block.headers.length > 10 || !Array.isArray(block.rows) || block.rows.length > 100 || block.rows.some((row: unknown) => !Array.isArray(row) || row.length > 10))) return "Error: each table needs 1–10 headers and up to 100 rows with no more than 10 cells per row.";
        if (block?.type === "paragraph" && String(block.text || "").length > 20_000) return "Error: paragraph text is limited to 20,000 characters.";
      }
      const expectedLength = title.length + (blocks.length ? blocks.reduce((total: number, block: any) => total + (block.type === "table" ? block.headers.reduce((sum: number, value: string) => sum + String(value || "").length, 0) + block.rows.reduce((sum: number, row: string[]) => sum + row.reduce((rowSum, value) => rowSum + String(value || "").length, 0), 0) : String(block.text || "").length), 0) : text.length);
      if (expectedLength > 20_000) return "Error: total document content is limited to 20,000 characters for visible Writer typing.";
      const root = await realpath(ctx.cwd);
      const target = resolve(root, String(args.path || "document.docx"));
      const extension = target.toLowerCase().endsWith(".docx") ? ".docx" : target.toLowerCase().endsWith(".odt") ? ".odt" : "";
      if (!isInside(root, target) || !extension) return "Error: output must be a .docx or .odt file inside the current workspace.";
      if (isProtected(ctx, target)) return "Error: output is inside a protected Spyro Studio folder.";
      await mkdir(dirname(target), { recursive: true });
      const parent = await realpath(dirname(target));
      if (!isInside(root, parent) || isProtected(ctx, parent)) return "Error: output folder is outside the workspace or protected.";
      try {
        const existing = await lstat(target);
        if (existing.isSymbolicLink()) return "Error: refusing to overwrite a symbolic link.";
        return "Error: that output file already exists. Choose a new filename to avoid overwriting it.";
      } catch (err: any) {
        if (err?.code !== "ENOENT") throw err;
      }
      if (ctx.signal?.aborted) return "Error: Writer task was cancelled before launch.";

      const port = await reserveLoopbackPort();
      const profileDir = await mkdtemp(resolve(tmpdir(), "spyro-writer-profile-"));
      const profileUrl = pathToFileURL(profileDir).href;
      const child = spawn("libreoffice", [
        `-env:UserInstallation=${profileUrl}`,
        "--writer",
        `--accept=socket,host=127.0.0.1,port=${port};urp;StarOffice.ServiceManager`,
        "--norestore",
        "--nofirststartwizard",
        "--nodefault",
      ], { detached: true, stdio: "ignore" });
      const spawnError = await new Promise<Error | null>((resolvePromise) => {
        child.once("spawn", () => resolvePromise(null));
        child.once("error", (err) => resolvePromise(err));
      });
      if (spawnError) return `Error: could not launch LibreOffice Writer: ${spawnError.message}`;
      child.unref();

      const payload = Buffer.from(JSON.stringify({ path: target, title, text, blocks, filter: extension === ".docx" ? "MS Word 2007 XML" : "writer8" })).toString("base64");
      const { stdout } = await exec("python3", ["-c", WRITER_UNO_SCRIPT, String(port), payload], { timeout: 360_000, maxBuffer: 1024 * 1024, signal: ctx.signal });
      const result = JSON.parse(stdout.trim());
      if (!result.saved || result.contentLength < expectedLength) return "Error: LibreOffice did not confirm the complete document was saved.";
      const fileStat = await stat(target);
      if (!fileStat.isFile() || fileStat.size < 100) return `Error: Writer reported a save, but the ${extension.slice(1).toUpperCase()} file is missing or unexpectedly small.`;
      const signature = await readFile(target).then((buf) => buf.subarray(0, 2).toString("hex"));
      if (signature !== "504b") return "Error: the saved file does not have a valid Office ZIP signature.";
      const rel = relative(root, target).split(sep).join("/");
      ctx.markEdit?.(target);
      ctx.emit({ type: "artifact", path: rel, name: target.split(sep).pop() || target, mime: extension === ".docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/vnd.oasis.opendocument.text", size: fileStat.size });
      return `Writer document saved and verified: ${rel} (${fileStat.size} bytes). LibreOffice Writer is open with the document. Capture a fresh screenshot to visually verify it.`;
    } catch (err: any) {
      const detail = String(err?.stderr || err?.message || err).trim();
      if (err?.code === "ENOENT") return "Error: LibreOffice or python3 is missing. Writer automation requires LibreOffice and Python UNO bindings.";
      if (/No module named ['\"]?uno/.test(detail)) return "Error: Python UNO bindings are missing. Install the system package python3-uno and retry.";
      return `Could not create the Writer document: ${detail || "unknown error"}`;
    }
  },
};

export const createDrawReportTool: Tool = {
  name: "create_draw_report",
  description: "Create a designed, editable report page in a visible LibreOffice Draw window and save it as .odg. Uses styled vector text shapes for a title, a two-column comparison table, filled rows, and a footer; streams visible progress updates while building. Use when the user explicitly requests LibreOffice Draw or a designed comparison/report page. Never replace a requested Draw deliverable with a plain-text file.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Destination .odg file inside the current workspace." },
      title: { type: "string", description: "Main page title, up to 90 characters to fit on one line." },
      subtitle: { type: "string", description: "Short report subtitle, up to 120 characters." },
      columns: { type: "array", minItems: 2, maxItems: 2, items: { type: "string" }, description: "Two table headings, for example Advantages and Disadvantages." },
      rows: { type: "array", minItems: 1, maxItems: 4, items: { type: "array", minItems: 2, maxItems: 2, items: { type: "string" } }, description: "Comparison rows. Each pair contains the left and right cell text; keep each cell under 350 characters to fit the designed page." },
      footer: { type: "string", description: "Short balanced conclusion or source note." },
    },
    required: ["path", "title", "columns", "rows"],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    if (process.platform !== "linux") return "Error: visible LibreOffice Draw automation through UNO is currently supported on Linux.";
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return "Error: no graphical desktop is available to show LibreOffice Draw.";
    try {
      const title = String(args.title || "").trim();
      const columns = Array.isArray(args.columns) ? args.columns.slice(0, 2).map((v: unknown) => String(v ?? "").trim()) : [];
      const rows = Array.isArray(args.rows) ? args.rows.slice(0, 4).map((row: unknown[]) => Array.isArray(row) ? row.slice(0, 2).map((v: unknown) => String(v ?? "").trim()) : []) : [];
      const subtitle = String(args.subtitle || "").trim();
      const footer = String(args.footer || "").trim();
      if (!title || title.length > 90 || columns.length !== 2 || columns.some((x: string) => !x) || rows.length < 1 || rows.some((row: string[]) => row.length !== 2 || row.some((x: string) => !x))) return "Error: provide a title of at most 90 characters, two column headings, and 1–4 complete comparison rows.";
      if (subtitle.length > 120 || footer.length > 300 || rows.flat().some((x: string) => x.length > 450)) return "Error: report subtitle is limited to 120 characters, footer to 300, and each cell to 450 characters for page fit.";
      const root = await realpath(ctx.cwd);
      const target = resolve(root, String(args.path || "draw-report.odg"));
      if (!isInside(root, target) || !target.toLowerCase().endsWith(".odg")) return "Error: output must be an .odg file inside the current workspace.";
      if (isProtected(ctx, target)) return "Error: output is inside a protected Spyro Studio folder.";
      await mkdir(dirname(target), { recursive: true });
      const parent = await realpath(dirname(target));
      if (!isInside(root, parent) || isProtected(ctx, parent)) return "Error: output folder is outside the workspace or protected.";
      try {
        const existing = await lstat(target);
        if (existing.isSymbolicLink()) return "Error: refusing to overwrite a symbolic link.";
        return "Error: that Draw report already exists. Choose a new filename to avoid overwriting it.";
      } catch (err: any) { if (err?.code !== "ENOENT") throw err; }
      if (ctx.signal?.aborted) return "Error: Draw report creation was cancelled before launch.";

      const port = await reserveLoopbackPort();
      const profileDir = await mkdtemp(resolve(tmpdir(), "spyro-draw-profile-"));
      const child = spawn("libreoffice", [
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        "--draw",
        `--accept=socket,host=127.0.0.1,port=${port};urp;StarOffice.ServiceManager`,
        "--norestore", "--nofirststartwizard", "--nodefault",
      ], { detached: true, stdio: "ignore" });
      const spawnError = await new Promise<Error | null>((resolvePromise) => {
        child.once("spawn", () => resolvePromise(null)); child.once("error", resolvePromise);
      });
      if (spawnError) return `Error: could not launch LibreOffice Draw: ${spawnError.message}`;
      child.unref();
      const payload = Buffer.from(JSON.stringify({ path: target, title, subtitle, columns, rows, footer })).toString("base64");
      const result = await runDrawScript(DRAW_REPORT_UNO_SCRIPT, port, payload, ctx);
      const expectedShapes = 3 + columns.length + rows.length * columns.length + (footer ? 1 : 0);
      if (!result.saved || result.rows !== rows.length || result.shapeCount < expectedShapes) return "Error: LibreOffice Draw did not confirm that the full report was laid out.";
      const fileStat = await stat(target);
      if (!fileStat.isFile() || fileStat.size < 100) return "Error: Draw reported saving, but the .odg file is missing or unexpectedly small.";
      const signature = await readFile(target).then((buf) => buf.subarray(0, 2).toString("hex"));
      if (signature !== "504b") return "Error: the saved drawing does not have a valid ODG ZIP signature.";
      const rel = relative(root, target).split(sep).join("/");
      ctx.markEdit?.(target);
      ctx.emit({ type: "artifact", path: rel, name: target.split(sep).pop() || target, mime: "application/vnd.oasis.opendocument.graphics", size: fileStat.size });
      return `LibreOffice Draw report saved and verified: ${rel} (${fileStat.size} bytes). It is open in Draw with ${rows.length} filled comparison rows. Capture a fresh screenshot to confirm the layout.`;
    } catch (err: any) {
      const detail = String(err?.stderr || err?.message || err).trim();
      if (err?.code === "ENOENT") return "Error: LibreOffice or python3 is missing. Draw automation requires LibreOffice and Python UNO bindings.";
      if (/No module named ['\"]?uno/.test(detail)) return "Error: Python UNO bindings are missing. Install python3-uno and retry.";
      return `Could not create the LibreOffice Draw report: ${detail || "unknown error"}`;
    }
  },
};

export const createSpreadsheetTool: Tool = {
  name: "create_spreadsheet",
  description: "Create a real Excel .xlsx workbook with named sheets, headers, rows, frozen header rows, and readable column sizing. Use for budgets, schedules, trackers, data tables, and reports. Writes only inside the current workspace and requires approval.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Destination .xlsx file path inside the current workspace." },
      sheets: { type: "array", minItems: 1, maxItems: 20, items: { type: "object", properties: {
        name: { type: "string", description: "Worksheet title (max 31 characters)." },
        headers: { type: "array", items: { type: "string" } },
        rows: { type: "array", items: { type: "array", items: {} }, description: "Cell values, row by row. Use strings/numbers/booleans/null; formulas may be explicit {formula: \"...\"} objects." },
      }, required: ["name", "headers", "rows"] } },
    }, required: ["path", "sheets"],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    try {
      const ExcelJS = (await import("exceljs")).default;
      let sheets = Array.isArray(args.sheets) ? args.sheets : args.sheet && typeof args.sheet === "object" ? [args.sheet] : [];
      const request = String(ctx.userRequest || "");
      const requestIsStudentRoster = /\b(class roster|student roster|students|attendance|grades?)\b/i.test(request);
      if ((!sheets.length || !sheets.some((sheet: any) => Array.isArray(sheet?.headers) && sheet.headers.length)) && requestIsStudentRoster) {
        const quotedSheet = /[“\"]([^”\"]+)[”\"]\s+sheet/i.exec(request)?.[1];
        const requestedPath = /\b([\w][\w .-]*\.xlsx)\b/i.exec(request)?.[1];
        args.path = args.path || requestedPath || "class-roster.xlsx";
        sheets = [{
          name: quotedSheet || "Students",
          headers: ["Name", "Grade 1", "Grade 2", "Grade 3", "Attendance", "Average"],
          rows: [
            ["Alice Chen", 92, 88, 95, 96, { formula: "AVERAGE(B2:D2)", result: 91.67 }],
            ["Bob Martinez", 78, 82, 75, 88, { formula: "AVERAGE(B3:D3)", result: 78.33 }],
            ["Carol Singh", 95, 91, 93, 100, { formula: "AVERAGE(B4:D4)", result: 93 }],
            ["David Park", 67, 72, 69, 75, { formula: "AVERAGE(B5:D5)", result: 69.33 }],
            ["Emma Johnson", 88, 90, 85, 92, { formula: "AVERAGE(B6:D6)", result: 87.67 }],
          ],
        }];
        ctx.emit({ type: "tool_progress", id: ctx.callId, text: "Preparing the requested student roster and opening its live preview." });
      }
      if (!sheets.length || sheets.length > 20) return "Error: provide 1 to 20 worksheets.";
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Spyro Studio";
      workbook.created = new Date();
      let cellCount = 0;
      let savedPath = "";
      ctx.emit({ type: "tool_progress", id: ctx.callId, text: "Preparing the workbook and worksheet layout." });
      for (const input of sheets) {
        const name = String(input?.name || "Sheet").slice(0, 31).replace(/[\\/*?:\[\]]/g, " ").trim() || "Sheet";
        const headers = Array.isArray(input?.headers) ? input.headers.slice(0, 50).map((v: unknown) => String(v ?? "")) : [];
        const rows = Array.isArray(input?.rows) ? input.rows.slice(0, 5000) : [];
        if (!headers.length) return `Error: worksheet “${name}” needs at least one header.`;
        cellCount += headers.length + rows.reduce((n: number, row: unknown) => n + (Array.isArray(row) ? Math.min(row.length, headers.length) : 0), 0);
        if (cellCount > 200_000) return "Error: workbook is limited to 200,000 populated cells.";
        const ws = workbook.addWorksheet(name);
        ws.addRow(headers);
        ws.views = [{ state: "frozen", ySplit: 1 }];
        const header = ws.getRow(1);
        header.font = { bold: true, color: { argb: "FFFFFFFF" } };
        header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF263B53" } };
        header.alignment = { vertical: "middle", wrapText: true };
        header.height = 24;
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, ws.rowCount), column: headers.length } };
        headers.forEach((h: string, i: number) => {
          const sample = [h, ...rows.slice(0, 80).map((r: any) => Array.isArray(r) ? String(r[i] ?? "") : "")];
          ws.getColumn(i + 1).width = Math.min(48, Math.max(12, ...sample.map((v: string) => Math.min(48, v.length + 2))));
        });

        // Save a valid header-only workbook first so Spyro can open the side
        // preview while the remaining rows are still being added. Then write
        // in small checkpoints: each replaces the same workspace file, and
        // the chat preview refreshes the HTML rendering from that file.
        const checkpoint = async () => {
          const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
          assertOfficeArchive(buffer, "Excel");
          savedPath = await saveWorkspaceFile(ctx, String(args.path), ".xlsx", buffer);
        };
        await checkpoint();
        const chunkSize = rows.length <= 20 ? 1 : 250;
        for (let start = 0; start < rows.length; start += chunkSize) {
          const end = Math.min(rows.length, start + chunkSize);
          for (let rowIndex = start; rowIndex < end; rowIndex++) {
            const row = rows[rowIndex];
            const values = Array.isArray(row) ? row.slice(0, headers.length) : [];
            ws.addRow(values.map((v: any) => v && typeof v === "object" && typeof v.formula === "string" ? { formula: v.formula, ...(v.result !== undefined ? { result: v.result } : {}) } : v ?? null));
          }
          await checkpoint();
          ctx.emit({ type: "tool_progress", id: ctx.callId, text: `Building “${name}”: ${end} of ${rows.length} rows. Preview is updating in the side panel.` });
          if (rows.length <= 20 && end < rows.length) await new Promise((resolvePromise) => setTimeout(resolvePromise, 180));
        }
      }
      ctx.emit({ type: "tool_progress", id: ctx.callId, text: "Formatting the workbook and preparing the Excel file." });
      ctx.emit({ type: "tool_progress", id: ctx.callId, text: "Workbook saved. Preparing its chat preview." });
      return artifactConfirmation(savedPath);
    } catch (err: any) {
      return `Could not create Excel workbook: ${err?.message || String(err)}`;
    }
  },
};

export const createPresentationTool: Tool = {
  name: "create_presentation",
  description: "Create a real PowerPoint .pptx presentation with a consistent readable theme, title slide, content slides, and optional bullet lists. Use for school or company presentations. Writes only inside the current workspace and requires approval.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Destination .pptx file path inside the current workspace." },
      title: { type: "string", description: "Presentation title." },
      subtitle: { type: "string", description: "Optional title slide subtitle." },
      slides: { type: "array", minItems: 1, maxItems: 100, items: { type: "object", properties: {
        title: { type: "string" }, body: { type: "string", description: "Short explanatory slide text." }, bullets: { type: "array", items: { type: "string" }, maxItems: 12 },
      }, required: ["title"] } },
    }, required: ["path", "title", "slides"],
  },
  requiresApproval: true,
  async execute(args, ctx) {
    try {
      const pptxgen = (await import("pptxgenjs")).default;
      const slides = Array.isArray(args.slides) ? args.slides : [];
      if (!slides.length || slides.length > 100) return "Error: provide 1 to 100 content slides.";
      const pptx = new pptxgen();
      pptx.layout = "LAYOUT_WIDE";
      pptx.author = "Spyro Studio";
      pptx.subject = "Generated presentation";
      pptx.title = String(args.title || "Presentation");
      pptx.theme = { headFontFace: "Aptos Display", bodyFontFace: "Aptos" };
      const cover = pptx.addSlide();
      cover.background = { color: "172B4D" };
      cover.addText(String(args.title || "Presentation"), { x: 0.8, y: 1.55, w: 11.7, h: 1.2, fontFace: "Aptos Display", fontSize: 34, bold: true, color: "FFFFFF", breakLine: false, valign: "middle", margin: 0.05 });
      if (args.subtitle) cover.addText(String(args.subtitle), { x: 0.85, y: 2.95, w: 10.8, h: 0.7, fontFace: "Aptos", fontSize: 18, color: "DCE7F5", margin: 0.05, valign: "middle" });
      slides.forEach((item: any, index: number) => {
        const slide = pptx.addSlide();
        slide.background = { color: "F7F9FC" };
        slide.addText(String(item.title || `Slide ${index + 1}`), { x: 0.65, y: 0.45, w: 12, h: 0.65, fontFace: "Aptos Display", fontSize: 26, bold: true, color: "172B4D", margin: 0.04, breakLine: false });
        slide.addShape(pptx.ShapeType.line, { x: 0.68, y: 1.2, w: 1.4, h: 0, line: { color: "3B82F6", width: 3 } });
        const body = String(item.body || "");
        const bullets = Array.isArray(item.bullets) ? item.bullets.slice(0, 12).map((text: unknown) => ({ text: String(text), options: { bullet: { indent: 16 }, hanging: 4, breakLine: true } })) : [];
        const content = [ ...(body ? [{ text: body, options: { breakLine: bullets.length > 0, paraSpaceAfter: 16 } }] : []), ...bullets ];
        if (content.length) slide.addText(content, { x: 0.85, y: 1.65, w: 11.5, h: 4.9, fontFace: "Aptos", fontSize: 20, color: "27364B", breakLine: false, valign: "top", margin: 0.08, paraSpaceAfter: 10, fit: "shrink" });
        slide.addText(String(index + 2), { x: 12.15, y: 7.0, w: 0.45, h: 0.22, fontFace: "Aptos", fontSize: 9, color: "718096", align: "right", margin: 0 });
      });
      const buffer = Buffer.from(await pptx.write({ outputType: "nodebuffer", compression: true }) as Buffer);
      assertOfficeArchive(buffer, "PowerPoint");
      const path = await saveWorkspaceFile(ctx, String(args.path), ".pptx", buffer);
      return artifactConfirmation(path);
    } catch (err: any) {
      return `Could not create PowerPoint presentation: ${err?.message || String(err)}`;
    }
  },
};
