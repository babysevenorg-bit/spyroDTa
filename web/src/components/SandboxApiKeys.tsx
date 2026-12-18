import { useEffect, useState } from "react";

interface SandboxKey {
  id: string;
  label: string;
  kind?: "agent" | "web";
  createdAt: number;
  revoked: boolean;
  revokedReason?: string;
  tier: "standard" | "growth";
  dailyLimit: number;
  requestsToday: number;
  remainingToday: number;
  lastUsedAt?: number;
  reviewAvailable: boolean;
}

interface SandboxReply {
  choices?: { message?: { content?: string } }[];
  sandbox?: { keyId?: string; remainingToday?: number };
  error?: string;
}
interface SandboxImagePart { type: "image_url"; image_url: { url: string } }

export function SandboxApiKeys() {
  const [keys, setKeys] = useState<SandboxKey[]>([]);
  const [endpoint, setEndpoint] = useState("");
  const [sdkUrl, setSdkUrl] = useState("");
  const [modelLabel, setModelLabel] = useState("");
  const [label, setLabel] = useState("");
  const [keyKind, setKeyKind] = useState<"agent" | "web">("web");
  const [secret, setSecret] = useState("");
  const [playgroundKey, setPlaygroundKey] = useState("");
  const [selected, setSelected] = useState("");
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<"lite" | "max">("lite");
  const [image, setImage] = useState<SandboxImagePart | null>(null);
  const [instructions, setInstructions] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try {
      const response = await fetch("/api/sandbox/keys");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load sandbox keys.");
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      setEndpoint(data.endpoint || "");
      setSdkUrl(data.sdkUrl || "");
      setModelLabel(data.model ? `${data.provider}/${data.model}` : "");
      setSelected((current) => current || data.keys?.find((key: SandboxKey) => !key.revoked)?.id || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load sandbox keys.");
    }
  };

  useEffect(() => { void refresh(); }, []);

  const create = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/sandbox/keys", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label, kind: keyKind }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create the key.");
      setSecret(data.secret);
      setPlaygroundKey(data.secret);
      setKeys((existing) => [data.key, ...existing]);
      setSelected(data.key.id);
      setLabel("");
      setNotice("Key created. Copy it now; Spyro stores only its one-way hash and cannot show it again.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the key.");
    } finally { setBusy(false); }
  };

  const revoke = async (key: SandboxKey) => {
    if (!window.confirm(`Revoke “${key.label}”? Any app using this key will stop working immediately.`)) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/sandbox/keys/${key.id}/revoke`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not revoke this key.");
      setKeys(data.keys || []);
      if (selected === key.id) setSelected("");
      if (secret) setSecret("");
      setPlaygroundKey("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not revoke this key."); }
    finally { setBusy(false); }
  };

  const review = async (key: SandboxKey) => {
    if (!window.confirm("Spyro will send this project's folder name, top-level file names, and package metadata to your configured model to assess project value. This uses your model provider's quota. Continue?")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/sandbox/keys/${key.id}/review`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Spyro could not review the project.");
      setKeys(data.keys || []);
      setNotice(`${data.eligible ? "Expanded allowance granted" : "Standard allowance kept"} · ${data.reason} ${data.disclosure || ""}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Spyro could not review the project."); }
    finally { setBusy(false); }
  };

  const test = async () => {
    if (!selected || !prompt.trim()) return;
    setBusy(true); setError(""); setAnswer("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${playgroundKey.trim()}` },
        body: JSON.stringify({ mode, instructions, messages: [{ role: "user", content: image ? [{ type: "text", text: prompt.trim() }, image] : prompt.trim() }] }),
      });
      const data: SandboxReply = await response.json();
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
      if (data.sandbox?.keyId !== selected) throw new Error("The pasted key does not match the selected label. Check the key and try again.");
      setAnswer(data.choices?.[0]?.message?.content || "The model returned no text.");
      void refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Sandbox request failed."); }
    finally { setBusy(false); }
  };

  const copy = async (value: string, message: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(message); }
    catch { setError("Clipboard access is unavailable. Select and copy the text manually."); }
  };

  const activeKeys = keys.filter((key) => !key.revoked);
  const snippet = `<script src="${sdkUrl || "YOUR_SPYRO_LOCAL_SDK_URL"}"></script>\n<script>\n  const spyro = window.SpyroSandbox.create({ key: "YOUR_SPYRO_WEB_KEY", mode: "lite" });\n  const result = await spyro.chat({\n    instructions: "Answer questions about my website. If unsure, say so.",\n    messages: [{ role: "user", content: "Where can I find pricing?" }]\n  });\n  const reply = result.choices?.[0]?.message?.content;\n</script>`;

  return (
    <section className="sandbox-api-card" aria-labelledby="sandbox-api-title">
      <div className="sandbox-api-heading">
        <div className="sandbox-api-heading-main">
          <span className="sandbox-api-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M8 9l-3 3 3 3M16 9l3 3-3 3M13 8l-2 8"/></svg>
          </span>
          <div><span className="sandbox-api-eyebrow">Local development · included</span><h3 id="sandbox-api-title">Spyro Sandbox API</h3><p>Use Spyro's local agent or a simple browser SDK without exposing a provider key.{modelLabel && <> Current model: <code>{modelLabel}</code>.</>}</p></div>
        </div>
        <span className="sandbox-api-lock" aria-label="Local only"><span className="sandbox-api-lock-dot" /> LOCAL ONLY</span>
      </div>
      <div className="sandbox-api-notice"><strong>Local only, not production.</strong> Agent keys can use Spyro tools and subagents; Web SDK keys only call the configured model and are intended for localhost browser apps. Vision works when that model supports images. Approval-required actions are blocked in API calls. Provider usage limits or charges may apply. Never host or tunnel these keys.</div>

      <div className="sandbox-api-create">
        <label htmlFor="sandbox-key-kind">Key type</label>
        <select id="sandbox-key-kind" value={keyKind} onChange={(event) => setKeyKind(event.target.value as "agent" | "web")}><option value="web">Web SDK · browser chatbot, model only</option><option value="agent">Spyro Agent · tools and subagents</option></select>
        <label htmlFor="sandbox-key-label">Key label</label>
        <div className="sandbox-api-create-row"><input id="sandbox-key-label" value={label} maxLength={64} onChange={(event) => setLabel(event.target.value)} placeholder={keyKind === "web" ? "e.g. Local website chat widget" : "e.g. Local project assistant"} onKeyDown={(event) => { if (event.key === "Enter") void create(); }} /><button className="sandbox-api-primary" disabled={busy || !label.trim()} onClick={() => void create()}>{busy ? "Working…" : "Generate key"}</button></div>
      </div>

      {secret && <div className="sandbox-api-secret"><div><strong>Copy this key now</strong><small>It is shown once. Spyro saves only its hash.</small></div><code title="Spyro sandbox key">{secret.startsWith("spyro_web_") ? "spyro_web_" : "spyro_sbx_"}••••••••••••••••</code><button onClick={() => void copy(secret, "Sandbox key copied. Store it in an ignored local environment file.")}>Copy key</button><button className="sandbox-api-dismiss" onClick={() => setSecret("")}>Hide</button></div>}

      <div className="sandbox-api-keylist">
        <div className="sandbox-api-list-title"><strong>Your local keys</strong><button onClick={() => void refresh()} aria-label="Refresh sandbox keys">Refresh</button></div>
        {!keys.length && <p className="sandbox-api-empty">No sandbox keys yet. Generate one for a local project.</p>}
        {keys.map((key) => <article className={`sandbox-api-key${key.revoked ? " revoked" : ""}`} key={key.id}>
          <div className="sandbox-api-key-main"><strong>{key.label}</strong><span>{key.revoked ? "Revoked" : `${key.requestsToday} / ${key.dailyLimit} calls today`}</span><small>{key.kind === "web" ? "Web SDK · chat only" : "Spyro Agent · tools and subagents"} · {key.tier === "growth" ? "Expanded allowance" : "Standard allowance"} · created {new Date(key.createdAt).toLocaleDateString()}</small></div>
          {!key.revoked && <div className="sandbox-api-key-actions"><button disabled={busy || !key.reviewAvailable} onClick={() => void review(key)} title="Ask Spyro to assess the current project for an expanded local test allowance">{key.reviewAvailable ? "Project review" : "Reviewed today"}</button><button className="danger" disabled={busy} onClick={() => void revoke(key)}>Revoke</button></div>}
        </article>)}
      </div>

      <details className="sandbox-api-code"><summary>Connect a local chatbot</summary><p>For local testing only. A browser app can call this localhost endpoint; keep the key out of source control and never publish this app with the key in it.</p><pre>{snippet}</pre><button onClick={() => void copy(snippet, "Local integration snippet copied.")}>Copy snippet</button></details>

      <div id="sandbox-playground" className="sandbox-api-playground sandbox-console">
        <div className="sandbox-console-top">
          <div className="sandbox-console-dots" aria-hidden="true"><span /><span /><span /></div>
          <div className="sandbox-console-title"><strong>API Playground</strong><small>Local sandbox console</small></div>
          <span className="sandbox-console-status"><i /> Ready</span>
        </div>
        <div className="sandbox-api-list-title"><strong>Test a model call</strong><span>Runs against your local Spyro sandbox</span></div>
        <label>Spyro model<select value={mode} onChange={(event) => setMode(event.target.value as "lite" | "max")}><option value="lite">Spyro Lite · concise responses</option><option value="max">Spyro Max · detailed responses</option></select></label>
        <label>Sandbox key<select value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">Choose a key</option>{activeKeys.map((key) => <option key={key.id} value={key.id}>{key.label} · {key.remainingToday} left today</option>)}</select></label>
        <label>Paste the key once generated<input className="sandbox-api-key-input" type="password" autoComplete="off" value={playgroundKey} onChange={(event) => setPlaygroundKey(event.target.value)} placeholder="spyro_sbx_…" /></label>
        <label>Chatbot instructions <textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={2500} placeholder="Answer questions about the website. Help visitors find pages and be clear when you are unsure." rows={2} /></label>
        <label>Message <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={4000} placeholder="Ask a question to try the chatbot…" rows={2} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") void test(); }} /></label>
        <label>Image input <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) { setImage(null); return; }
          if (file.size > 3 * 1024 * 1024) { setError("Images must be 3 MB or smaller."); event.target.value = ""; return; }
          const reader = new FileReader();
          reader.onload = () => { if (typeof reader.result === "string") { setImage({ type: "image_url", image_url: { url: reader.result } }); setError(""); } };
          reader.onerror = () => setError("Could not read this image.");
          reader.readAsDataURL(file);
        }} /></label>
        {image && <div className="sandbox-image-selected"><img src={image.image_url.url} alt="Selected playground upload" /><span>Image attached · requires a vision-capable configured model</span><button onClick={() => setImage(null)}>Remove</button></div>}
        <div className="sandbox-api-test-row"><small>20 standard or 100 reviewed requests/key/day · 120 or 500 shared/day · UTC reset</small><button className="sandbox-api-primary" disabled={busy || !selected || !playgroundKey.trim() || !prompt.trim()} onClick={() => void test()}>{busy ? "Asking model…" : "Send test"}</button></div>
        {answer && <div className="sandbox-api-answer"><span>MODEL RESPONSE</span><p>{answer}</p></div>}
      </div>
      {error && <div className="sandbox-api-error" role="alert">{error}</div>}
      {notice && <div className="sandbox-api-success" role="status">{notice}</div>}
    </section>
  );
}
