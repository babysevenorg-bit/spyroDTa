import { useState } from "react";
import { Icon, type IconName } from "./Icon";
import { WebImageGallery, WebVideoGallery } from "./WebImages";
import type { VideoResult, WebImageResult } from "../types";

const LABELS: Record<string, string> = {
  bash: "Running a command",
  read_file: "Reading a file",
  write_file: "Creating a file",
  edit_file: "Updating a file",
  multi_edit: "Updating files",
  multiedit: "Updating files",
  glob: "Finding files",
  grep: "Searching project files",
  list_dir: "Reviewing a folder",
  webfetch: "Reading a webpage",
  web_search: "Searching the web",
  search_web_and_images: "Finding images and sources",
  search_youtube_videos: "Finding videos and sources",
  task: "Working with a specialist agent",
  todo_write: "Updating the task plan",
  notebook_read: "Reading a notebook",
  notebook_edit: "Updating a notebook",
  bash_output: "Checking command output",
  kill_shell: "Stopping a command",
  create_draw_report: "Creating a visual report",
  create_spreadsheet: "Building a spreadsheet",
  create_presentation: "Creating a presentation",
  create_writer_document: "Creating a document",
  computer_use: "Working in a desktop app",
};

function label(name: string): string {
  if (LABELS[name]) return LABELS[name];
  const clean = name.replace(/^mcp__/, "").replace(/__/g, " · ").replace(/[_-]+/g, " ");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function activityIcon(name: string): IconName {
  if (/web_search|search_web_and_images|webfetch|browser|youtube/i.test(name)) return "globe";
  if (/grep|glob|search/i.test(name)) return "search";
  if (/bash|shell|command|computer/i.test(name)) return "terminal";
  if (/spreadsheet/i.test(name)) return "chart";
  if (/presentation|writer_document|document|file|notebook|draw/i.test(name)) return "document";
  if (/edit|write|patch/i.test(name)) return "edit";
  if (/task|agent|todo/i.test(name)) return "plan";
  if (name.startsWith("mcp__")) return "plug";
  return "sparkles";
}

function readableSummary(name: string, args: Record<string, any>): string {
  const value = argSummary(name, args).trim();
  if (name === "webfetch" && value) {
    try {
      const url = new URL(value);
      return `${url.hostname}${url.pathname === "/" ? "" : url.pathname}`;
    } catch { return value; }
  }
  return value;
}

function argSummary(name: string, args: Record<string, any>): string {
  switch (name) {
    case "bash":
      return String(args.command || "");
    case "bash_output":
    case "kill_shell":
      return String(args.shell_id || args.id || "");
    case "read_file":
    case "write_file":
    case "edit_file":
    case "notebook_read":
    case "notebook_edit":
      return String(args.path || args.file_path || "");
    case "multi_edit":
    case "multiedit":
      return String(args.path || args.file_path || "");
    case "glob":
      return String(args.pattern || "");
    case "grep":
      return `${args.pattern}${args.include ? ` (${args.include})` : ""}`;
    case "list_dir":
      return String(args.path || ".");
    case "create_draw_report":
      return String(args.title || "");
    case "webfetch":
      return String(args.url || "");
    case "web_search":
    case "search_web_and_images":
    case "task":
      return String(args.query || args.prompt || args.description || "");
    default: {
      const s = JSON.stringify(args);
      return s.length > 100 ? s.slice(0, 100) + "…" : s;
    }
  }
}

/**
 * A useful one-line summary of a tool result.
 *
 * `read` returns numbered lines ("   1: use strict;"), so taking the first
 * line verbatim made every file read look identical — five reads in a row
 * rendered as five copies of "1: use strict;". Report the size instead, and
 * show the first line that actually carries content.
 */
function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  return `${Math.round(n / 102.4) / 10} KB`;
}

function firstLine(s: string, name?: string): string {
  const raw = s.trim();
  if (!raw) return "empty";

  const all = raw.split("\n");
  const numbered = all.filter((l) => /^\s*\d+:/.test(l));
  if (numbered.length && numbered.length === all.length) {
    const lines = numbered.length;
    const bodies = numbered.map((l) => l.replace(/^\s*\d+:\s?/, "").trim());
    // A single short line is just... the line. Reporting "1 lines · 0 KB"
    // tells the reader nothing at all.
    if (lines === 1) return bodies[0] ? truncate(bodies[0], 110) : "empty";
    const first = bodies.find((l) => l.length > 3);
    if (!first) return `${lines} lines · ${formatBytes(raw.length)}`;
    return `${lines} lines · ${truncate(first, 70)}`;
  }

  if (/^(Found|No matches|Error)/.test(raw)) {
    const line = raw.split("\n")[0];
    return line.length > 130 ? line.slice(0, 130) + "…" : line;
  }

  const line = raw.split("\n")[0] ?? "";
  return line.length > 130 ? line.slice(0, 130) + "…" : line;
}

function diffStats(diff?: string): { add: number; del: number } | null {
  if (!diff) return null;
  let add = 0;
  let del = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+") && !l.startsWith("+++")) add++;
    else if (l.startsWith("-") && !l.startsWith("---")) del++;
  }
  return { add, del };
}

function editDiff(args: Record<string, any>): string {
  const del = String(args.old_string || "")
    .split("\n")
    .map((l) => "- " + l)
    .join("\n");
  const add = String(args.new_string || "")
    .split("\n")
    .map((l) => "+ " + l)
    .join("\n");
  return [del, add].filter(Boolean).join("\n");
}

function Diff({ text }: { text: string }) {
  return (
    <pre className="diff">
      {text.split("\n").map((l, i) => {
        let cls = "diff-line";
        if (l.startsWith("@@")) cls += " diff-hunk";
        else if (l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") || l.startsWith("index ")) cls += " diff-meta";
        else if (l.startsWith("+")) cls += " diff-add";
        else if (l.startsWith("-")) cls += " diff-del";
        return (
          <span key={i} className={cls}>
            {l}
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

export function ToolCard({
  name,
  args,
  result,
  status,
  progress,
  diff,
  images,
  videos,
}: {
  name: string;
  args: Record<string, any>;
  result?: string;
  status: "running" | "done" | "denied";
  progress?: string;
  diff?: string;
  images?: WebImageResult[];
  videos?: VideoResult[];
}) {
  const [open, setOpen] = useState(false);
  const stats = diffStats(diff);
  const bodyDiff = diff || (name === "edit_file" && args.old_string !== undefined ? editDiff(args) : undefined);

  const preview =
    status === "running"
      ? progress || "Running…"
      : status === "denied"
        ? "Denied"
        : stats
          ? `Added ${stats.add} lines, removed ${stats.del} lines`
          : result !== undefined
            ? firstLine(result, name)
            : "Done";

  const hasBody = Boolean(bodyDiff) || result !== undefined || Boolean(images?.length);
  const hasInlineImages = name === "search_web_and_images" && Boolean(images?.length);
  const summary = readableSummary(name, args);
  const statusLabel = status === "running" ? "Working" : status === "denied" ? "Not approved" : "Finished";
  const webActivity = /web_search|search_web_and_images|webfetch|browser/i.test(name);

  return (
    <div className={`tool tool-${status}`}>
      <button type="button" className={`tool-line${hasBody ? " clickable" : ""}`} onClick={() => hasBody && setOpen((o) => !o)} aria-expanded={hasBody ? open : undefined} disabled={!hasBody}>
        <span className={`tool-symbol ${status}${status === "running" && webActivity ? " web-live" : ""}`} aria-hidden="true"><Icon name={activityIcon(name)} size={17} className={`tool-activity-icon${status === "running" && webActivity ? " is-live-web" : ""}`} /></span>
        <span className="tool-content">
          <span className="tool-heading">
            <span className="tool-name">{label(name)}</span>
            <span className={`tool-status-label ${status}`}>{statusLabel}</span>
          </span>
          {summary && <span className="tool-arg">{summary}</span>}
        </span>
        {status === "running" && <span className="tool-spinner" aria-hidden="true" />}
        {hasBody && <Icon name="chevron" size={14} className={`tool-chevron-icon${open ? " open" : ""}`} />}
      </button>

      {!open && (
        <div className="tool-out">
          <span className={`tool-elbow ${status}`} aria-hidden="true">{status === "done" ? <Icon name="check" size={13} /> : status === "denied" ? <Icon name="warning" size={13} /> : null}</span>
          <span className="tool-preview">{preview}</span>
        </div>
      )}

      {hasInlineImages && images && (
        <div className="tool-body web-image-inline">
          <WebImageGallery images={images} />
        </div>
      )}

      {typeof name === "string" && name.startsWith("search_youtube") && videos && videos.length > 0 && (
        <div className="tool-body web-image-inline">
          <WebVideoGallery videos={videos} label={`Videos · ${String(args.query || "")}`} />
        </div>
      )}

      {open && hasBody && (
        <div className="tool-out">
          <span className="tool-elbow details" aria-hidden="true" />
          <div className="tool-body">
            {status === "running" && progress && <div className="tool-progress">{progress}</div>}
            {bodyDiff && <Diff text={bodyDiff} />}
            {result !== undefined && (
              <pre className="tool-result">{result.slice(0, 6000)}</pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
