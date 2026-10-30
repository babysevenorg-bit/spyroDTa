import type { ChatItem } from "../types";

type Artifact = Extract<ChatItem, { kind: "artifact" }>;

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "File";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ArtifactCard({ artifact }: { artifact: Artifact }) {
  const preview = `/preview/${artifact.path.split("/").map(encodeURIComponent).join("/")}`;
  const href = `${preview}?download=1`;
  const ext = artifact.name.split(".").pop()?.toUpperCase() || "FILE";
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
  return (
    <div className="artifact-card">
      <div className="artifact-icon" aria-hidden="true">{ext.slice(0, 4)}</div>
      <div className="artifact-info">
        <div className="artifact-name" title={artifact.name}>{artifact.name}</div>
        <div className="artifact-meta">{formatSize(artifact.size)} · {ext} file</div>
      </div>
      <a className="artifact-download" href={href} download aria-label={`Download ${artifact.name}`}>
        Download
      </a>
    </div>
  );
}
