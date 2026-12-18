export function CapDemoPanel() {
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); } catch {} };
  return (
    <div style={{ marginTop: 18, padding: 16, border: "1px solid var(--border)", borderRadius: 14, background: "var(--bg-elev)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
        <div>
          <div style={{ color: "var(--text)", fontWeight: 700, fontSize: 15 }}>Record demo (Cap)</div>
          <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 4 }}>Record a quick build/demo video with Cap (open-source Loom alternative) and share it.</div>
        </div>
        <a href="https://cap.so" target="_blank" rel="noreferrer" style={{ color: "#1f1e1d", background: "#d97757", borderRadius: 10, padding: "8px 12px", fontWeight: 700, textDecoration: "none", fontSize: 13 }}>Get Cap</a>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button onClick={() => copy("Demo checklist: problem, what Spyro built, live preview, code/result, deploy link, CTA.")} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Copy demo checklist</button>
        <button onClick={() => window.open("https://cap.so/download", "_blank")} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Download Cap</button>
      </div>
      <div style={{ color: "var(--text-faint)", fontSize: 12, marginTop: 10 }}>Tip: start your preview, record with Cap, then share the link in your launch post.</div>
    </div>
  );
}
