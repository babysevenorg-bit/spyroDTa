import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * In-chat editor for Word, Excel, and PowerPoint files.
 *
 * The server parses the real file into JSON and writes it back after edits, so
 * the document on disk stays the source of truth. While Spyro is writing, the
 * editor reloads the file in the background unless the user has unsaved edits.
 */

type Cell = { text: string; formula?: string };
type Sheet = { name: string; rows: number; columns: number; widths: number[]; cells: Cell[][]; truncated: boolean };
type Slide = { name: string; runs: string[] };
type OfficeKind = "xlsx" | "xls" | "ods" | "csv" | "tsv" | "docx" | "doc" | "odt" | "rtf" | "pptx" | "ppt" | "odp" | "pdf";
type OfficeMode = "sheet" | "word" | "deck" | "pdf";
type OfficeDoc = {
  kind: OfficeKind;
  mode: OfficeMode;
  name: string;
  file: string;
  size: number;
  note?: string;
  sheets?: Sheet[];
  html?: string;
  warnings?: string[];
  slides?: Slide[];
};

const KIND_LABEL: Record<OfficeKind, string> = {
  xlsx: "Excel workbook",
  xls: "Excel 97 workbook",
  ods: "OpenDocument spreadsheet",
  csv: "CSV spreadsheet",
  tsv: "Tab-separated values",
  docx: "Word document",
  doc: "Word 97 document",
  odt: "OpenDocument text",
  rtf: "Rich Text document",
  pptx: "PowerPoint deck",
  ppt: "PowerPoint 97 deck",
  odp: "OpenDocument presentation",
  pdf: "PDF document",
};

function columnName(index: number): string {
  let value = "";
  let current = index;
  while (current >= 0) {
    value = String.fromCharCode((current % 26) + 65) + value;
    current = Math.floor(current / 26) - 1;
  }
  return value;
}

function documentUrl(path: string): string {
  return `/api/office/file?path=${encodeURIComponent(path)}`;
}

function renderUrl(path: string): string {
  return `/api/office/render?path=${encodeURIComponent(path)}`;
}

function cellKey(sheet: string, row: number, column: number): string {
  return `${sheet}|${row}|${column}`;
}

export function OfficeEditor({ path, aiWriting = false }: { path: string; aiWriting?: boolean }) {
  const [doc, setDoc] = useState<OfficeDoc | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [reloadNotice, setReloadNotice] = useState(false);
  const dirtyRef = useRef(false);
  const requestRef = useRef(0);

  // Excel state
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [activeSheet, setActiveSheet] = useState(0);
  const [selected, setSelected] = useState<{ row: number; column: number } | null>(null);
  const [visibleRows, setVisibleRows] = useState(120);

  // Word state
  const htmlRef = useRef("");
  const editorRef = useRef<HTMLDivElement>(null);

  // PowerPoint state
  const [slides, setSlides] = useState<Slide[]>([]);
  const slidesRef = useRef<Slide[]>([]);
  const pptxHost = useRef<HTMLDivElement>(null);
  const pptxFit = useRef<HTMLDivElement>(null);
  const [pptxScale, setPptxScale] = useState(1);

  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => { slidesRef.current = slides; }, [slides]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const response = await fetch(`/api/office/read?path=${encodeURIComponent(path)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not open that document.");
      if (request !== requestRef.current) return;
      setDoc(data);
      setRevision((value) => value + 1);
      setLoading(false);
      setError("");
      setReloadNotice(false);
      if (data.mode === "word" && !dirtyRef.current) {
        htmlRef.current = data.html || "";
        if (editorRef.current) editorRef.current.innerHTML = data.html || "";
      }
      if (data.mode === "deck" && !dirtyRef.current) setSlides(data.slides || []);
    } catch (err: any) {
      if (request !== requestRef.current) return;
      setLoading(false);
      setError(err?.message || String(err));
    }
  }, [path]);

  useEffect(() => {
    setLoading(true);
    setDoc(null);
    setEdits({});
    setSelected(null);
    setDirty(false);
    setError("");
    void load();
  }, [path, load]);

  // Live refresh while the agent is writing, unless the user is mid-edit.
  useEffect(() => {
    if (!aiWriting) return undefined;
    const timer = window.setInterval(() => {
      if (dirtyRef.current) {
        setReloadNotice(true);
        return;
      }
      void load();
    }, 1200);
    return () => window.clearInterval(timer);
  }, [aiWriting, load]);

  const save = useCallback(async () => {
    if (!doc || saving) return;
    setSaving(true);
    setError("");
    try {
      const body: Record<string, unknown> = { path, kind: doc.kind };
      if (doc.mode === "sheet") {
        const bySheet: Record<string, { row: number; column: number; value: string }[]> = {};
        for (const [key, value] of Object.entries(edits)) {
          const [name, row, column] = key.split("|");
          (bySheet[name] ||= []).push({ row: Number(row), column: Number(column), value });
        }
        body.sheets = Object.entries(bySheet).map(([name, cells]) => ({ name, cells }));
      } else if (doc.mode === "word") {
        body.html = editorRef.current?.innerHTML || htmlRef.current;
      } else if (doc.mode === "deck") {
        body.slides = (slidesRef.current || []).map((slide, index) => ({ slide: index + 1, runs: slide.runs }));
      } else {
        return;
      }
      const response = await fetch("/api/office/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not save the document.");
      setDirty(false);
      dirtyRef.current = false;
      setEdits({});
      setSavedAt(Date.now());
      await load();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  }, [doc, edits, load, path, saving]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && dirtyRef.current) {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  // Render the PowerPoint deck in a scaled sandbox. Re-running on every
  // revision keeps the visual in step with the file while Spyro writes.
  useEffect(() => {
    if (doc?.mode !== "deck" || !pptxHost.current) return undefined;
    let cancelled = false;
    const host = pptxHost.current;
    host.innerHTML = "";
    // PowerPoint rendering is heavy, so it is loaded only when a deck opens.
    void (async () => {
      try {
        const [{ init }, response] = await Promise.all([
          import("pptx-preview"),
          fetch(renderUrl(path), { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (!response.ok) throw new Error("Could not load the presentation file.");
        const previewer = init(host, { width: 960, height: 540 });
        const buffer = await response.arrayBuffer();
        if (!cancelled) await previewer.preview(buffer);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || String(err));
      }
    })();
    return () => { cancelled = true; };
  }, [doc?.mode, path, revision]);

  useEffect(() => {
    const host = pptxFit.current;
    if (!host) return undefined;
    const fit = () => setPptxScale(Math.min(1, Math.max(0.35, host.clientWidth / 960)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    return () => observer.disconnect();
  }, [doc?.mode]);

  // Word documents remount when the server sends a new version so the
  // contenteditable DOM picks up the fresh HTML without fighting the caret.
  useEffect(() => {
    if (doc?.mode !== "word" || !editorRef.current) return;
    if (!dirtyRef.current) editorRef.current.innerHTML = doc.html || "";
  }, [doc?.mode, doc?.html, revision]);

  const sheet = doc?.mode === "sheet" ? (doc.sheets?.[activeSheet] ?? doc.sheets?.[0]) : undefined;
  const sheetIndex = doc?.mode === "sheet" && sheet ? (doc.sheets || []).indexOf(sheet) : -1;
  const selectedRaw = useMemo(() => {
    if (!sheet || !selected) return "";
    const key = cellKey(sheet.name, selected.row, selected.column);
    if (key in edits) return edits[key];
    const cell = sheet.cells[selected.row - 1]?.[selected.column - 1];
    return cell?.formula ? `=${cell.formula}` : cell?.text || "";
  }, [edits, selected, sheet]);

  const setCell = (sheetName: string, row: number, column: number, value: string) => {
    setEdits((current) => ({ ...current, [cellKey(sheetName, row, column)]: value }));
    setDirty(true);
  };

  const updateSlideRun = (slideIndex: number, runIndex: number, value: string) => {
    setSlides((current) => current.map((slide, index) => index !== slideIndex
      ? slide
      : { ...slide, runs: slide.runs.map((run, runAt) => (runAt === runIndex ? value : run)) }));
    setDirty(true);
  };

  const discardAndReload = () => {
    if (dirty && !window.confirm("Discard your unsaved changes and reload the document?")) return;
    setEdits({});
    setDirty(false);
    dirtyRef.current = false;
    void load();
  };

  if (loading && !doc) {
    return <div className="office-editor office-editor-state"><span className="preview-building-orbit" aria-hidden="true"><i /><i /><i /></span><strong>Opening the document…</strong><p>Reading the file from your workspace.</p></div>;
  }
  if (!doc) {
    return <div className="office-editor office-editor-state"><strong>Could not open this document</strong><p>{error || "The file may have moved."}</p><button type="button" onClick={() => { setLoading(true); void load(); }}>Try again</button></div>;
  }

  const rowsToShow = sheet ? Math.min(Math.max(visibleRows, 1), Math.max(sheet.cells.length, 1)) : 0;
  const columnsToShow = sheet ? Math.min(Math.max(sheet.columns, 1), 24) : 0;
  const dirtyCount = Object.keys(edits).length;

  return (
    <section className="office-editor" aria-label={`${KIND_LABEL[doc.kind]} editor`}>
      <header className="office-editor-head">
        <div className="office-editor-title">
          <span className={`office-editor-badge ${doc.kind}`}>{doc.kind.toUpperCase()}</span>
          <div>
            <strong title={doc.file}>{doc.name}</strong>
            <small>{doc.mode === "pdf" ? "Read-only preview" : `${KIND_LABEL[doc.kind]} · ${dirty ? `${dirtyCount ? `${dirtyCount} changed ${doc.mode === "sheet" ? "cell" : "item"}${dirtyCount === 1 ? "" : "s"}` : "Unsaved changes"}` : savedAt ? "Saved to your workspace" : "Editing on this device"}`}</small>
          </div>
        </div>
        <div className="office-editor-actions">
          {aiWriting && <span className="office-editor-live"><i />Spyro is writing</span>}
          {reloadNotice && aiWriting && <span className="office-editor-pending" title="Finish your edit to see Spyro's latest changes">Update waiting</span>}
          <button type="button" className="office-editor-ghost" onClick={discardAndReload} disabled={saving} title="Reload from disk">Reload</button>
          {doc.mode !== "pdf" && <button type="button" className="office-editor-save" onClick={() => void save()} disabled={!dirty || saving}>{saving ? "Saving…" : "Save"}</button>}
        </div>
      </header>

      {error && <div className="office-editor-error">{error}</div>}

      {doc.mode === "sheet" && sheet && (
        <div className="office-xlsx">
          <div className="office-xlsx-formula">
            <span className="office-xlsx-ref">{selected ? `${columnName(selected.column - 1)}${selected.row}` : "—"}</span>
            <input
              aria-label="Cell contents"
              value={selectedRaw}
              disabled={!selected}
              placeholder={selected ? "Type a value or =formula" : "Select a cell"}
              onChange={(event) => { if (!selected) return; setCell(sheet.name, selected.row, selected.column, event.target.value); }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && selected) {
                  event.preventDefault();
                  setSelected({ row: Math.min(selected.row + 1, sheet.cells.length || selected.row), column: selected.column });
                }
              }}
            />
          </div>
          <div className="office-xlsx-sheets">
            {(doc.sheets || []).map((entry, index) => (
              <button type="button" key={entry.name} className={index === sheetIndex ? "active" : ""} onClick={() => { setActiveSheet(index); setSelected(null); setVisibleRows(120); }}>
                {entry.name}
              </button>
            ))}
          </div>
          <div className="office-xlsx-scroll">
            <table className="office-xlsx-grid">
              <thead>
                <tr>
                  <th className="corner" />
                  {Array.from({ length: columnsToShow }, (_, index) => <th key={index}>{columnName(index)}</th>)}
                </tr>
              </thead>
              <tbody>
                {sheet.cells.slice(0, rowsToShow).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    <th className="row-number">{rowIndex + 1}</th>
                    {Array.from({ length: columnsToShow }, (_, columnIndex) => {
                      const rowNumber = rowIndex + 1;
                      const columnNumber = columnIndex + 1;
                      const key = cellKey(sheet.name, rowNumber, columnNumber);
                      const source = row[columnIndex];
                      const isSelected = selected?.row === rowNumber && selected?.column === columnNumber;
                      const value = key in edits ? edits[key] : source?.text || "";
                      return (
                        <td key={columnIndex} className={isSelected ? "selected" : ""} onClick={() => setSelected({ row: rowNumber, column: columnNumber })}>
                          {isSelected ? (
                            <input
                              autoFocus
                              aria-label={`${columnName(columnIndex)}${rowNumber}`}
                              value={selectedRaw}
                              onFocus={(event) => event.currentTarget.select()}
                              onChange={(event) => setCell(sheet.name, rowNumber, columnNumber, event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  setSelected({ row: rowNumber + 1, column: columnNumber });
                                } else if (event.key === "Tab") {
                                  event.preventDefault();
                                  setSelected({ row: rowNumber, column: columnNumber + 1 });
                                } else if (event.key === "Escape") {
                                  setSelected(null);
                                }
                              }}
                            />
                          ) : (
                            <span className={edits[key] !== undefined ? "edited" : ""}>{value}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="office-xlsx-foot">
            <span>{sheet.rows} rows · {sheet.columns} columns{sheet.truncated ? " · large sheet shows the first part" : ""}</span>
            {rowsToShow < sheet.cells.length && <button type="button" onClick={() => setVisibleRows((value) => value + 120)}>Show more rows</button>}
          </footer>
        </div>
      )}

      {doc.mode === "word" && (
        <div className="office-docx">
          <div className="office-docx-toolbar" role="toolbar" aria-label="Text formatting">
            <button type="button" title="Bold" onMouseDown={(event) => { event.preventDefault(); document.execCommand("bold"); setDirty(true); }}><b>B</b></button>
            <button type="button" title="Italic" onMouseDown={(event) => { event.preventDefault(); document.execCommand("italic"); setDirty(true); }}><i>I</i></button>
            <button type="button" title="Underline" onMouseDown={(event) => { event.preventDefault(); document.execCommand("underline"); setDirty(true); }}><u>U</u></button>
            <span className="office-docx-divider" />
            <button type="button" title="Heading" onMouseDown={(event) => { event.preventDefault(); document.execCommand("formatBlock", false, "h2"); setDirty(true); }}>H2</button>
            <button type="button" title="Body text" onMouseDown={(event) => { event.preventDefault(); document.execCommand("formatBlock", false, "p"); setDirty(true); }}>Body</button>
            <button type="button" title="Bulleted list" onMouseDown={(event) => { event.preventDefault(); document.execCommand("insertUnorderedList"); setDirty(true); }}>• List</button>
            <button type="button" title="Numbered list" onMouseDown={(event) => { event.preventDefault(); document.execCommand("insertOrderedList"); setDirty(true); }}>1. List</button>
          </div>
          <div className="office-docx-scroll">
            <div
              key={`docx-${revision}`}
              ref={editorRef}
              className="office-docx-page"
              contentEditable
              suppressContentEditableWarning
              spellCheck
              onInput={() => setDirty(true)}
              dangerouslySetInnerHTML={{ __html: doc.html || "" }}
            />
          </div>
          {doc.warnings && doc.warnings.length > 0 && (
            <p className="office-docx-note">Some complex Word formatting may simplify when this document is saved.</p>
          )}
        </div>
      )}

      {doc.mode === "deck" && (
        <div className="office-pptx">
          <div className="office-pptx-scroll" ref={pptxFit}>
            <div className="office-pptx-stage" style={{ zoom: pptxScale, width: 960 }}>
              <div ref={pptxHost} className="office-pptx-host" />
            </div>
          </div>
          <details className="office-pptx-text">
            <summary>Edit slide text <small>{slides.reduce((total, slide) => total + slide.runs.length, 0)} text items</small></summary>
            <div className="office-pptx-text-list">
              {slides.map((slide, slideIndex) => (
                <section key={slide.name}>
                  <h4>{slide.name}</h4>
                  {slide.runs.length === 0 && <p>No editable text on this slide.</p>}
                  {slide.runs.map((run, runIndex) => (
                    <textarea
                      key={runIndex}
                      value={run}
                      rows={Math.min(6, Math.max(1, Math.ceil(run.length / 70)))}
                      onChange={(event) => updateSlideRun(slideIndex, runIndex, event.target.value)}
                    />
                  ))}
                </section>
              ))}
            </div>
          </details>
        </div>
      )}

      {doc.mode === "pdf" && (
        <div className="office-pdf">
          <iframe className="office-pdf-frame" src={documentUrl(path)} title={doc.name} />
        </div>
      )}

      {doc.note && <p className="office-editor-note">{doc.note}</p>}
    </section>
  );
}
