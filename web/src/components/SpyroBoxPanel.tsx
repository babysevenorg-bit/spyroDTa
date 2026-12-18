import { useEffect, useState } from "react";

type Status = { ok?: boolean; error?: string; port?: number; localUrl?: string; lanUrls?: string[]; publicUrl?: string|null; recommendedUrl?: string; expoUrl?: string|null; maybeExpo?: boolean; webUrl?: string|null; expoWebUrl?: string|null; qrDataUrl?: string; note?: string; reachable?: boolean };

export function SpyroBoxPanel() {
  const [url, setUrl] = useState("http://127.0.0.1:8082");
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    if (!url.trim()) return;
    setLoading(true);
    try { const r = await fetch(`/api/spyro-box/status?url=${encodeURIComponent(url.trim())}`); setStatus(await r.json()); }
    catch (e: any) { setStatus({ ok: false, error: e.message || String(e) }); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const copy = async (v?: string|null) => { if (!v) return; try { await navigator.clipboard.writeText(v); } catch {} };
  return (
    <div style={{ marginTop: 18, padding: 16, border: "1px solid var(--border)", borderRadius: 14, background: "var(--bg-elev)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
        <div>
          <div style={{ color: "var(--text)", fontWeight: 700, fontSize: 15 }}>Spyro Box / Expo preview</div>
          <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 4 }}>Preview web apps on phone, and connect Expo Go (SDK 58) on PC/phone.</div>
        </div>
        <button onClick={load} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 10, padding: "8px 12px", cursor: "pointer" }}>{loading ? "Loading…" : "Refresh"}</button>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:19000 or 8082" style={{ flex: 1, background: "var(--bg-input,#1a1a19)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px" }} />
        <button onClick={load} style={{ background: "#d97757", color: "#1f1e1d", border: "none", borderRadius: 10, padding: "10px 14px", fontWeight: 700, cursor: "pointer" }}>Load</button>
      </div>
      {status?.error && <div style={{ color: "var(--red)", marginTop: 10, fontSize: 13 }}>{status.error}</div>}
      {status?.ok && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
            {status.qrDataUrl && <img src={status.qrDataUrl} alt="QR" style={{ width: 160, height: 160, borderRadius: 10, background: "#fff", padding: 6 }} />}
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ color: "var(--text-dim)", fontSize: 12, fontFamily: "monospace", wordBreak: "break-all" }}>{status.recommendedUrl}</div>
              {status.expoUrl && <div style={{ color: "var(--text-dim)", fontSize: 12, fontFamily: "monospace", wordBreak: "break-all", marginTop: 6 }}>Expo Go: {status.expoUrl}</div>}
              {status.expoWebUrl && <div style={{ color: "var(--text-dim)", fontSize: 12, fontFamily: "monospace", wordBreak: "break-all", marginTop: 6 }}>PC web: {status.expoWebUrl}</div>}
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <button onClick={() => copy(status.recommendedUrl)} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Copy link</button>
                {status.expoUrl && <button onClick={() => copy(status.expoUrl)} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Copy exp://</button>}
                {status.webUrl && <button onClick={() => window.open(status.webUrl || status.localUrl, "_blank")} style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Open on PC</button>}
              </div>
              <div style={{ color: "var(--text-faint)", fontSize: 12, marginTop: 10 }}>{status.note}</div>
      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
        <div style={{ color: "var(--text)", fontSize: 13, fontWeight: 600 }}>Expo quick start (SDK 58)</div>
        <div style={{ color: "var(--text-dim)", fontSize: 12, marginTop: 6, lineHeight: 1.5 }}>When building an Expo app, start with <code>npx expo start --host lan --port 19000</code> then use port <code>19000</code> here for QR / exp:// / PC preview.</div>
        <button onClick={() => copy(`Build me a React Native app using Expo (SDK 58) in a new folder called "spyro-rn-demo".
Requirements:
- Expo + TypeScript
- 3 screens: Home, Tasks, Settings (simple bottom tab navigation)
- Home: welcome card + "Add task" button
- Tasks: add/delete tasks, keep them in local state
- Settings: dark/light toggle and an About section
- Clean modern UI

After building:
1. install dependencies
2. start Expo with: npx expo start --host lan --port 19000
3. tell me the LAN URL and exp:// URL for Expo Go (use machine LAN IP, not localhost)
4. if anything fails, fix it and retry`)} style={{ marginTop: 10, background: "transparent", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", cursor: "pointer" }}>Copy Expo starter prompt</button>
      </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
