import type { ChatItem } from "../types";

type Artifact = Extract<ChatItem, { kind: "artifact" }>;

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "File";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ArtifactCard({ artifact, onPreview }: { artifact: Artifact; onPreview: (url: string) => void }) {
  const ext = artifact.name.split(".").pop()?.toUpperCase() || "FILE";
  const officeFile = ["XLSX", "XLS", "ODS", "CSV", "TSV", "DOCX", "DOC", "ODT", "RTF", "PPTX", "PPT", "ODP", "PDF"].includes(ext);
  const preview = officeFile ? `/api/office/file?path=${encodeURIComponent(artifact.path)}` : `/preview/${artifact.path.split("/").map(encodeURIComponent).join("/")}`;
  const href = officeFile ? `${preview}&download=1` : `${preview}?download=1`;
  const officePreview = officeFile ? `/office-preview/${artifact.path.split("/").map(encodeURIComponent).join("/")}` : null;
  if (artifact.mime.startsWith("video/")) {
    return (
      <div className="video-artifact-card">
        <video className="chat-video" controls playsInline preload="metadata" src={preview} aria-label={artifact.name} />
        <div className="video-artifact-footer">
          <div className="artifact-info">
            <div className="artifact-name" title={artifact.name}>{artifact.name}</div>
            <div className="artifact-meta">{formatSize(artifact.size)} · video</div>
          </div>
          <a className="artifact-download" href={href} download aria-label={`Download ${artifact.name}`}>
            Download
          </a>
        </div>
      </div>
    );
  }
  const isHtml = artifact.mime === "text/html" || /\.(html?|svg)$/i.test(artifact.name);
  if (isHtml) {
    return (
      <div className="video-artifact-card">
        <iframe
          title={artifact.name}
          src={preview}
          sandbox="allow-scripts allow-same-origin"
          style={{ width: "100%", minHeight: 420, border: "1px solid rgba(0,0,0,0.08)", borderRadius: 12, background: "#fff", colorScheme: "light" }}
        />
        <div className="video-artifact-footer">
          <div className="artifact-info">
            <div className="artifact-name" title={artifact.name}>{artifact.name}</div>
            <div className="artifact-meta">{formatSize(artifact.size)} · diagram/page</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="artifact-download" onClick={() => onPreview(preview)} aria-label={`Open ${artifact.name}`}>Open</button>
            <a className="artifact-download" href={href} download aria-label={`Download ${artifact.name}`}>Download</a>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="artifact-card">
      <div className="artifact-icon" aria-hidden="true">{ext.slice(0, 4)}</div>
      <div className="artifact-info">
        <div className="artifact-name" title={artifact.name}>{artifact.name}</div>
        <div className="artifact-meta">{formatSize(artifact.size)} · {ext} file</div>
      </div>
      {officePreview && <button type="button" className="artifact-download" onClick={() => onPreview(officePreview)} aria-label={`Open ${artifact.name}`}>Open</button>}
      <a className="artifact-download" href={href} download aria-label={`Download ${artifact.name}`}>
        Download
      </a>
    </div>
  );
}
