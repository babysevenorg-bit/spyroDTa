import { createElement, useEffect } from "react";

export function ModelViewer({ src, name }: { src: string; name?: string }) {
  useEffect(() => {
    if (document.querySelector("script[data-model-viewer]")) return;
    const s = document.createElement("script");
    s.type = "module";
    s.src = "https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js";
    s.setAttribute("data-model-viewer", "1");
    document.head.appendChild(s);
  }, []);

  return (
    <div className="model-viewer-wrap">
      <div className="model-viewer-head">
        <span>3D preview</span>
        <small>{name || "model"}</small>
        <a className="pv-open" href={src} target="_blank" rel="noreferrer" title="Open model">Open</a>
      </div>
      {createElement("model-viewer", {
        src,
        "camera-controls": true,
        "auto-rotate": true,
        "shadow-intensity": "0.7",
        exposure: "0.9",
        "environment-image": "neutral",
        style: { width: "100%", height: "100%", minHeight: 420, background: "#181817" },
      })}
    </div>
  );
}
