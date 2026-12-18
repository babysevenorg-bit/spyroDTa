import { memo, useMemo, useState, useId, useRef, createElement, type ReactNode } from "react";
import { highlight, normalizeLang, hasHighlight } from "../highlight";
import { Icon } from "./Icon";

interface Block {
  type: "text" | "code";
  content: string;
  lang?: string;
}

function splitCode(text: string): Block[] {
  const blocks: Block[] = [];
  const re = /```(\w*)\n?([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) blocks.push({ type: "text", content: text.slice(last, m.index) });
    blocks.push({ type: "code", lang: m[1], content: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) blocks.push({ type: "text", content: text.slice(last) });
  return blocks;
}

const INLINE_RE =
  /(!\[[^\]]*\]\([^)]+\))|(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(_[^_]+_)|(\[[^\]]+\]\([^)]+\))|((?:https?:\/\/|www\.)[^\s<]+)/gi;

function inline(s: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;
  while ((m = INLINE_RE.exec(s))) {
    if (m.index > last) nodes.push(s.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}${i++}`;
    if (tok.startsWith("`")) {
      nodes.push(
        <code key={key} className="inline-code">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**") || tok.startsWith("__")) {
      nodes.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("![")) {
      const mm = /!\[([^\]]*)\]\(([^)]+)\)/.exec(tok);
      if (mm) {
        nodes.push(isInlineVideo(mm[2])
          ? <InlineVideo key={key} title={mm[1] || "Video preview"} src={mm[2]} />
          : isInlineHtmlPreview(mm[2])
            ? <InlineHtmlPreview key={key} title={mm[1] || "Preview"} src={mm[2]} />
          : <InlineImage key={key} alt={mm[1]} src={mm[2]} />);
      } else {
        nodes.push(tok);
      }
    } else if (tok.startsWith("[")) {
      const mm = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok);
      const href = mm?.[2] || "#";
      if (isInlineVideo(href)) {
        nodes.push(<InlineVideo key={key} title={mm?.[1] || "Video preview"} src={href} />);
        last = m.index + tok.length;
        continue;
      }
      if (isInlineHtmlPreview(href)) {
        nodes.push(<InlineHtmlPreview key={key} title={mm?.[1] || "Preview"} src={href} />);
        last = m.index + tok.length;
        continue;
      }
      if (isInlineSvg(href)) {
        nodes.push(<InlineImage key={key} alt={mm?.[1] || "SVG preview"} src={href} />);
        last = m.index + tok.length;
        continue;
      }
      let downloadable = false;
      try {
        const url = new URL(href, window.location.href);
        downloadable = url.origin === window.location.origin && url.pathname.startsWith("/preview/") &&
          /\.(pdf|zip|xlsx|pptx|docx|txt|csv|json)$/i.test(url.pathname);
      } catch {
        // Keep malformed or non-local links as ordinary links.
      }
      nodes.push(
        <a key={key} href={href} target={downloadable ? undefined : "_blank"} rel={downloadable ? undefined : "noreferrer"} download={downloadable || undefined}>
          {mm?.[1] || tok}
        </a>,
      );
    } else if (/^(?:https?:\/\/|www\.)/i.test(tok)) {
      const url = tok.replace(/[),.;:!?]+$/, "");
      const trailing = tok.slice(url.length);
      const href = /^www\./i.test(url) ? `https://${url}` : url;
      nodes.push(<a key={key} href={href} target="_blank" rel="noreferrer">{url}</a>, trailing);
    } else {
      nodes.push(<em key={key}>{tok.slice(1, -1)}</em>);
    }
    last = m.index + tok.length;
  }
  if (last < s.length) nodes.push(s.slice(last));
  return nodes;
}

const isRule = (t: string) => /^(-{3,}|\*{3,}|_{3,})$/.test(t);
const isHeading = (t: string) => /^#{1,6}\s+/.test(t);
const isUl = (t: string) => /^([-*+])\s+/.test(t);
const isOl = (t: string) => /^\d+\.\s+/.test(t);

function renderText(content: string): ReactNode[] {
  const lines = content.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  const inl = (s: string) => inline(s, `t${k}_`);
  const push = (node: ReactNode) => {
    out.push(node);
  };

  while (i < lines.length) {
    const t = lines[i].trim();
    if (t === "") {
      i++;
      continue;
    }

    const hm = /^(#{1,6})\s+(.*)$/.exec(t);
    if (hm) {
      const level = hm[1].length;
      push(
        createElement(
          `h${level}`,
          { key: k++, className: "md-h" },
          inl(hm[2]),
        ),
      );
      i++;
      continue;
    }

    if (isRule(t)) {
      push(<hr key={k++} className="md-hr" />);
      i++;
      continue;
    }

    if (t.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      push(
        <blockquote key={k++} className="md-quote">
          {inl(buf.join(" "))}
        </blockquote>,
      );
      continue;
    }

    if (isUl(t)) {
      const items: string[] = [];
      while (i < lines.length && isUl(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^([-*+])\s+/, ""));
        i++;
      }
      push(
        <ul key={k++} className="md-ul">
          {items.map((it, j) => (
            <li key={j}>{inl(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (isOl(t)) {
      const items: string[] = [];
      while (i < lines.length && isOl(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      push(
        <ol key={k++} className="md-ol">
          {items.map((it, j) => (
            <li key={j}>{inl(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const buf: string[] = [];
    while (i < lines.length) {
      const lt = lines[i].trim();
      if (
        lt === "" ||
        isHeading(lt) ||
        isRule(lt) ||
        lt.startsWith(">") ||
        isUl(lt) ||
        isOl(lt)
      )
        break;
      buf.push(lines[i]);
      i++;
    }
    push(
      <p key={k++} className="text-block">
        {inl(buf.join("\n"))}
      </p>,
    );
  }

  return out;
}

/** An image in the transcript: lazy, click to enlarge. */
function InlineImage({ alt, src }: { alt: string; src: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img className="md-image" src={src} alt={alt} loading="lazy" onClick={() => setOpen(true)} />
      {open && (
        <div className="lightbox" onClick={() => setOpen(false)}>
          <img src={src} alt={alt} />
          <button className="lightbox-x" onClick={() => setOpen(false)} aria-label="Close">
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
    </>
  );
}

/** A fenced code block: language chip, syntax colours, and copy. */
function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  const label = normalizeLang(lang) === "txt" ? "" : (lang || "").toLowerCase();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className={`code-block${hasHighlight(lang) ? " hl" : ""}`}>
      <div className="code-head">
        <span className="code-lang">{label}</span>
        <button className="code-copy" onClick={copy} title="Copy code">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code>{highlight(code, lang)}</code>
      </pre>
    </div>
  );
}

/** Render common Mermaid diagram types natively; keep source available for editing. */
function MermaidBlock({ source }: { source: string }) {
  const id = `spyro-diagram-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const svgRef = useRef<SVGSVGElement>(null);
  const graph = useMemo(() => {
    const kind = /^\s*sequenceDiagram\b/im.test(source) ? "sequence"
      : /^\s*classDiagram\b/im.test(source) ? "class"
      : /^\s*pie\b/im.test(source) ? "pie" : "flowchart";
    const horizontal = /^\s*(?:graph|flowchart)\s+(LR|RL)\b/im.test(source);
    const nodes = new Map<string, { label: string; shape: string }>();
    const edges: { from: string; to: string; label?: string; dashed: boolean }[] = [];
    const participants = new Map<string, string>();
    const messages: { from: string; to: string; label: string; dashed: boolean }[] = [];
    const classes = new Map<string, string[]>();
    const relations: { from: string; to: string; label: string }[] = [];
    const slices: { label: string; value: number }[] = [];
    let activeClass = "";
    const token = /([\w.-]+)(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?/g;
    for (const raw of source.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("%%")) continue;
      if (kind === "sequence") {
        const actor = /^(?:participant|actor)\s+([\w.-]+)(?:\s+as\s+(.+))?$/i.exec(line);
        if (actor) { participants.set(actor[1], actor[2]?.trim() || actor[1]); continue; }
        const message = /^([\w.-]+)\s*(-{1,2}>|-->>|->>|-x|--x)\s*([\w.-]+)\s*:\s*(.+)$/.exec(line);
        if (message) {
          participants.set(message[1], participants.get(message[1]) || message[1]);
          participants.set(message[3], participants.get(message[3]) || message[3]);
          messages.push({ from: message[1], to: message[3], label: message[4], dashed: message[2].startsWith("--") });
        }
        continue;
      }
      if (kind === "class") {
        const declaration = /^class\s+([\w.-]+)\s*\{?$/i.exec(line);
        if (declaration) { activeClass = declaration[1]; if (!classes.has(activeClass)) classes.set(activeClass, []); continue; }
        if (line === "}") { activeClass = ""; continue; }
        const relation = /^([\w.-]+)\s+(<\|--|\*--|o--|\.\.>|-->|\.\.|--\*)\s+([\w.-]+)(?:\s*:\s*(.+))?$/.exec(line);
        if (relation) {
          if (!classes.has(relation[1])) classes.set(relation[1], []);
          if (!classes.has(relation[3])) classes.set(relation[3], []);
          relations.push({ from: relation[1], to: relation[3], label: relation[4] || relation[2] });
        } else if (activeClass && !/^classDiagram\b/i.test(line)) classes.get(activeClass)?.push(line.replace(/^[-+#~]/, ""));
        continue;
      }
      if (kind === "pie") {
        const item = /^"?(.+?)"?\s*:\s*([\d.]+)$/.exec(line);
        if (item) slices.push({ label: item[1].replace(/^"|"$/g, ""), value: Number(item[2]) });
        continue;
      }
      if (/^(?:graph|flowchart)\s+/i.test(line)) continue;
      const parts = line.split(/\s*(-->|---|-.->|==>)\s*/);
      if (parts.length < 3) continue;
      const parsed: string[] = [];
      let edgeLabel: string | undefined;
      for (let i = 0; i < parts.length; i += 1) {
        if (i % 2) {
          const label = /\|([^|]+)\|/.exec(parts[i]);
          if (label) edgeLabel = label[1].trim();
          continue;
        }
        token.lastIndex = 0;
        const match = token.exec(parts[i].trim());
        if (!match) continue;
        const key = match[1];
        const label = match[2] ?? match[3] ?? match[4] ?? key;
        const shape = match[4] !== undefined ? "diamond" : match[3] !== undefined ? "round" : "rect";
        nodes.set(key, { label, shape });
        parsed.push(key);
      }
      for (let i = 0; i < parsed.length - 1; i += 1) {
        edges.push({ from: parsed[i], to: parsed[i + 1], label: edgeLabel, dashed: parts.some((p) => p.includes("-.->")) });
        edgeLabel = undefined;
      }
    }
    const list = [...nodes.entries()];
    const classList = [...classes.entries()];
    const participantList = [...participants.entries()];
    const width = kind === "sequence" ? Math.max(460, participantList.length * 170 + 80)
      : kind === "class" ? Math.max(420, classList.length * 210 + 30)
      : kind === "pie" ? 500 : horizontal ? Math.max(360, list.length * 190) : 760;
    const height = kind === "sequence" ? Math.max(220, 155 + messages.length * 58)
      : kind === "class" ? Math.max(260, ...classList.map(([, fields]) => fields.length * 24 + 110))
      : kind === "pie" ? 340 : horizontal ? 240 : Math.max(180, list.length * 110);
    const positions = new Map(list.map(([key], i) => [key, horizontal ? { x: 95 + i * 190, y: 100 } : { x: width / 2, y: 55 + i * 110 }]));
    return { kind, horizontal, list, edges, width, height, positions, participants: participantList, messages, classes: classList, relations, slices };
  }, [source]);
  const hasDiagram = graph.list.length > 0 || graph.participants.length > 0 || graph.classes.length > 0 || graph.slices.length > 0;

  const pieColors = ["#9b83f5", "#57c4a2", "#f0b45a", "#ee7185", "#5ca9e6", "#bb80d1", "#89b85a"];
  const pieSlices = useMemo(() => {
    const total = graph.slices.reduce((sum, slice) => sum + slice.value, 0);
    let angle = -Math.PI / 2;
    return graph.slices.map((slice, i) => {
      const next = angle + (total ? slice.value / total : 0) * Math.PI * 2;
      const point = (a: number) => [165 + 112 * Math.cos(a), 165 + 112 * Math.sin(a)];
      const [x1, y1] = point(angle); const [x2, y2] = point(next);
      const path = total ? `M165 165 L${x1} ${y1} A112 112 0 ${next - angle > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z` : "";
      angle = next;
      return { ...slice, path, color: pieColors[i % pieColors.length] };
    });
  }, [graph.slices]);

  const download = () => {
    if (!svgRef.current) return;
    const blob = new Blob([new XMLSerializer().serializeToString(svgRef.current)], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "spyro-diagram.svg";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="diagram-block">
      {hasDiagram && <div className="diagram-visual">
        <svg ref={svgRef} className="diagram-svg" role="img" aria-label={`Mermaid ${graph.kind} diagram`} viewBox={`0 0 ${graph.width} ${graph.height}`} xmlns="http://www.w3.org/2000/svg">
          <defs><marker id={`${id}-arrow`} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#a9a9b3" /></marker></defs>
          {graph.kind === "flowchart" && graph.edges.map((edge, i) => {
            const from = graph.positions.get(edge.from)!;
            const to = graph.positions.get(edge.to)!;
            const x1 = graph.horizontal ? from.x + 65 : from.x;
            const y1 = graph.horizontal ? from.y : from.y + 26;
            const x2 = graph.horizontal ? to.x - 65 : to.x;
            const y2 = graph.horizontal ? to.y : to.y - 26;
            return <g key={`${edge.from}-${edge.to}-${i}`} className="diagram-edge"><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#a9a9b3" strokeWidth="2" strokeDasharray={edge.dashed ? "6 4" : undefined} markerEnd={`url(#${id}-arrow)`} />{edge.label && <text x={(x1 + x2) / 2 + 8} y={(y1 + y2) / 2 - 5}>{edge.label}</text>}</g>;
          })}
          {graph.list.map(([key, node]) => {
            const { x, y } = graph.positions.get(key)!;
            const label = node.label;
            return <g key={key} className="diagram-node">{node.shape === "diamond" ? <polygon fill="#22232b" stroke="#9b83f5" strokeWidth="2" points={`${x},${y - 32} ${x + 72},${y} ${x},${y + 32} ${x - 72},${y}`} /> : <rect fill="#22232b" stroke="#9b83f5" strokeWidth="2" x={x - 66} y={y - 26} width="132" height="52" rx={node.shape === "round" ? 24 : 9} />}<text fill="#f0eff5" x={x} y={y + 5}>{label}</text></g>;
          })}
          {graph.kind === "sequence" && <>
            {graph.participants.map(([key, label], i) => { const x = 70 + i * ((graph.width - 140) / Math.max(1, graph.participants.length - 1)); return <g key={key} className="diagram-node"><rect x={x - 64} y="24" width="128" height="42" rx="8" /><text x={x} y="50">{label}</text><line x1={x} y1="66" x2={x} y2={graph.height - 20} stroke="#858591" strokeDasharray="5 5" /></g>; })}
            {graph.messages.map((msg, i) => { const from = graph.participants.findIndex(([key]) => key === msg.from); const to = graph.participants.findIndex(([key]) => key === msg.to); const step = (graph.width - 140) / Math.max(1, graph.participants.length - 1); const y = 100 + i * 58; const x1 = 70 + from * step; const x2 = 70 + to * step; return <g key={i} className="diagram-edge"><line x1={x1} y1={y} x2={x2} y2={y} stroke="#a9a9b3" strokeWidth="2" strokeDasharray={msg.dashed ? "6 4" : undefined} markerEnd={`url(#${id}-arrow)`} /><text x={(x1 + x2) / 2} y={y - 8}>{msg.label}</text></g>; })}
          </>}
          {graph.kind === "class" && <>
            {graph.relations.map((rel, i) => { const from = graph.classes.findIndex(([key]) => key === rel.from); const to = graph.classes.findIndex(([key]) => key === rel.to); const x1 = 105 + from * 210; const x2 = 105 + to * 210; return <g key={i} className="diagram-edge"><line x1={x1} y1="105" x2={x2} y2="105" stroke="#a9a9b3" strokeWidth="2" markerEnd={`url(#${id}-arrow)`} /><text x={(x1 + x2) / 2} y="95">{rel.label}</text></g>; })}
            {graph.classes.map(([name, fields], i) => { const x = 105 + i * 210; const boxHeight = 66 + fields.length * 24; return <g key={name} className="diagram-node"><rect x={x - 86} y="118" width="172" height={boxHeight} rx="8" /><text x={x} y="143">{name}</text>{fields.map((field, j) => <text key={j} x={x - 70} y={174 + j * 24} textAnchor="start">{field}</text>)}</g>; })}
          </>}
          {graph.kind === "pie" && <>
            {pieSlices.map((slice, i) => <path key={slice.label} d={slice.path} fill={slice.color} stroke="#22232b" strokeWidth="2" />)}
            {pieSlices.map((slice, i) => <g key={`legend-${slice.label}`}><rect x="310" y={50 + i * 34} width="14" height="14" fill={slice.color} rx="3" /><text x="334" y={62 + i * 34} textAnchor="start">{slice.label}: {slice.value}</text></g>)}
          </>}
        </svg>
      </div>}
      {graph.list.length === 0 && graph.participants.length === 0 && graph.classes.length === 0 && pieSlices.length === 0 && <div className="diagram-error">This Mermaid diagram type is available as source code below.</div>}
      <div className="diagram-actions">
        <span>Mermaid {graph.kind} diagram</span>
        <button type="button" className="code-copy" onClick={download} disabled={!hasDiagram}>Download SVG</button>
      </div>
      <CodeBlock code={source} lang="mermaid" />
    </div>
  );
}

function linkWorkspaceArtifacts(text: string, cwd?: string): string {
  if (!cwd) return text;
  const root = cwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pathPattern = new RegExp(`${root}/[^\\s"'<>|]+`, "g");
  return text.replace(pathPattern, (raw) => {
    const clean = raw.replace(/[),.;:]+$/, "");
    const suffix = raw.slice(clean.length);
    if (/\]\([^)]*$/.test(text.slice(Math.max(0, text.indexOf(raw) - 2), text.indexOf(raw)))) return raw;
    const rel = clean.slice(cwd.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
    if (!rel || rel.split("/").some((part) => part === "..")) return raw;
    const url = `/preview/${rel.split("/").map(encodeURIComponent).join("/")}${/\.(pdf|zip|xlsx|pptx|docx|txt|csv|json)$/i.test(rel) ? "?download=1" : ""}`;
    const image = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(rel);
    const name = rel.split("/").pop() || rel;
    return (image ? `![${name}](${url})` : `[${name}](${url})`) + suffix;
  });
}

function isInlineVideo(src: string): boolean {
  if (/\.(mp4|webm)(?:[?#]|$)/i.test(src)) {
    if (src.startsWith("/preview/") || src.startsWith("/media/")) return true;
    try {
      const url = new URL(src, window.location.href);
      if (url.origin === window.location.origin) return true;
      if (/^https?:$/i.test(url.protocol) && /\.(mp4|webm)(?:[?#]|$)/i.test(url.pathname)) return true;
    } catch { /* ignore */ }
  }
  return false;
}

function isInlineHtmlPreview(src: string): boolean {
  if (!/\.(html?|svg)(?:[?#]|$)/i.test(src)) return false;
  if (src.startsWith("/preview/")) return true;
  try {
    const url = new URL(src, window.location.href);
    return url.origin === window.location.origin && (url.pathname.startsWith("/preview/") || /\.(html?|svg)$/i.test(url.pathname));
  } catch { return false; }
}

function InlineHtmlPreview({ title, src }: { title: string; src: string }) {
  return (
    <span className="markdown-video-wrap">
      <iframe title={title} src={src} sandbox="allow-scripts allow-same-origin" style={{ width: "100%", minHeight: 420, border: "1px solid rgba(0,0,0,0.08)", borderRadius: 12, background: "#fff", colorScheme: "light" }} />
      <span className="markdown-video-title">{title}</span>
    </span>
  );
}

function isInlineSvg(src: string): boolean {
  try {
    const url = new URL(src, window.location.href);
    return url.origin === window.location.origin && url.pathname.startsWith("/preview/") && /\.svg$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function InlineVideo({ title, src }: { title: string; src: string }) {
  return (
    <span className="markdown-video-wrap">
      <video className="chat-video" controls playsInline preload="metadata" src={src} aria-label={title} />
      <span className="markdown-video-title">{title}</span>
    </span>
  );
}

/**
 * Memoised so a streamed token only re-parses the message it belongs to.
 * Without this, every delta re-rendered and re-parsed the whole transcript,
 * which gets noticeably sluggish in long sessions.
 */
export const Markdown = memo(function Markdown({ text, cwd, font }: { text: string; cwd?: string; font?: string }) {
  const blocks = useMemo(() => splitCode(text).map((block) =>
    block.type === "text" ? { ...block, content: linkWorkspaceArtifacts(block.content, cwd) } : block,
  ), [text, cwd]);
  return (
    <div className="markdown" style={font ? { fontFamily: font } : undefined}>
      {blocks.map((b, i) =>
        b.type === "code" && b.lang?.toLowerCase() === "mermaid" ? (
          <MermaidBlock key={i} source={b.content} />
        ) : b.type === "code" ? (
          <CodeBlock key={i} code={b.content} lang={b.lang} />
        ) : (
          <div key={i} className="md-text">
            {renderText(b.content)}
          </div>
        ),
      )}
    </div>
  );
});
