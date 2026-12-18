import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

interface Port {
  port: number;
  url: string;
  label: string;
  process: string;
  up: boolean;
}

interface Tunnel {
  port: number;
  provider: "cloudflare" | "ngrok";
  url: string;
  done: boolean;
  error: string;
}

/**
 * The Ports panel.
 *
 * Servers are discovered from what the agent and terminal actually printed —
 * a URL means "this process serves something" — then confirmed against the
 * kernel's listening sockets so the panel never shows a dead link as if it
 * were alive.
 */
export function PortsPanel({
  onOpen,
  onAdd,
}: {
  /** Open a server URL in the editor's preview tab. */
  onOpen: (url: string, label: string) => void;
  /** Run a command that starts a server (used by the quick-start buttons). */
  onAdd?: (command: string) => void;
}) {
  const [ports, setPorts] = useState<Port[]>([]);
  const [manual, setManual] = useState("");
  const [copied, setCopied] = useState("");
  const [tunnels, setTunnels] = useState<Tunnel[]>([]);
  const [provider, setProvider] = useState<"cloudflare" | "ngrok">("cloudflare");
  const [busyPort, setBusyPort] = useState<number | null>(null);
  const [tunnelError, setTunnelError] = useState("");
  const timer = useRef<number | null>(null);

  const load = useCallback(() => {
    Promise.all([fetch("/api/ports"), fetch("/api/ports/tunnels")])
      .then(async ([portsResponse, tunnelsResponse]) => [await portsResponse.json(), await tunnelsResponse.json()] as const)
      .then(([p, t]) => {
        setPorts(Array.isArray(p?.ports) ? p.ports : []);
        setTunnels(Array.isArray(t?.tunnels) ? t.tunnels : []);
      })
      .catch(() => setPorts([]));
  }, []);

  const startTunnel = async (port: Port) => {
    if (!window.confirm(`Create a public ${provider === "cloudflare" ? "Cloudflare Quick Tunnel" : "ngrok"} link for ${port.label} on port ${port.port}? Anyone with the link may access this local server. Stop the tunnel when you finish sharing.`)) return;
    setBusyPort(port.port);
    setTunnelError("");
    try {
      const response = await fetch("/api/ports/tunnels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", provider, port: port.port }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start the public tunnel.");
      load();
    } catch (error) {
      setTunnelError(error instanceof Error ? error.message : "Could not start the public tunnel.");
    } finally {
      setBusyPort(null);
    }
  };

  const stopTunnel = async (port: number) => {
    setBusyPort(port);
    try {
      const response = await fetch("/api/ports/tunnels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop", port }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not stop the public tunnel.");
      load();
    } catch (error) {
      setTunnelError(error instanceof Error ? error.message : "Could not stop the public tunnel.");
    } finally {
      setBusyPort(null);
    }
  };

  const copyTunnel = async (tunnel: Tunnel) => {
    await navigator.clipboard?.writeText(tunnel.url);
    setCopied(`tunnel-${tunnel.port}`);
    setTimeout(() => setCopied(""), 1500);
  };

  useEffect(() => {
    load();
    // Poll rather than push: a port can come up from outside Spyro entirely.
    timer.current = window.setInterval(load, 3000);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [load]);

  const close = async (port: number) => {
    await fetch("/api/ports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ close: port }),
    });
    load();
  };

  const addManual = async () => {
    const p = manual.trim().replace(/\D/g, "");
    if (!p) return;
    await fetch("/api/ports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: Number(p), manual: true }),
    });
    setManual("");
    load();
  };

  const QUICK = [
    { cmd: "npx vite --host 127.0.0.1 --port 0", label: "Vite" },
    { cmd: "python3 -m http.server 8000 --bind 127.0.0.1", label: "Static server" },
    { cmd: "npx next dev --hostname 127.0.0.1 --port 3000", label: "Next.js" },
  ];
  const visiblePorts = [...ports];
  for (const tunnel of tunnels) {
    if (!visiblePorts.some((port) => port.port === tunnel.port)) {
      visiblePorts.push({
        port: tunnel.port,
        url: `http://127.0.0.1:${tunnel.port}/`,
        label: `Tunnel on port ${tunnel.port}`,
        process: "",
        up: false,
      });
    }
  }

  return (
    <div className="ports">
      <div className="ports-head">
        <span>Local servers</span>
        <button className="find-btn" onClick={load} title="Refresh">
          ⟳
        </button>
      </div>

      <div className="ports-expose">
        <label htmlFor="port-tunnel-provider">Temporary public links</label>
        <select id="port-tunnel-provider" value={provider} onChange={(event) => setProvider(event.target.value as "cloudflare" | "ngrok")}>
          <option value="cloudflare">Cloudflare Quick Tunnel</option>
          <option value="ngrok">ngrok</option>
        </select>
        <small>Anyone with a link may reach the selected server. Stop sharing when finished.</small>
        {tunnelError && <span className="port-tunnel-error" role="alert">{tunnelError}</span>}
      </div>

      <div className="ports-list">
        {visiblePorts.map((p) => (
          <div key={p.port} className={`port${p.up ? " up" : ""}`}>
            <span className={`port-dot${p.up ? " on" : ""}`} title={p.up ? "Listening" : "Not listening"} />
            <div className="port-main">
              <button className="port-name" onClick={() => onOpen(p.url, p.label)} title={p.url}>
                {p.label}
              </button>
              <button
                className="port-url"
                onClick={() => {
                  navigator.clipboard?.writeText(p.url);
                  setCopied(String(p.port));
                  setTimeout(() => setCopied(""), 1500);
                }}
                title="Copy URL"
              >
                {copied === String(p.port) ? "copied" : p.url}
              </button>
              {p.process && p.process !== "manual" && <div className="port-cmd">{p.process}</div>}
              {(() => {
                const tunnel = tunnels.find((item) => item.port === p.port);
                if (!tunnel) return null;
                return <div className="port-tunnel-status">
                  {tunnel.url
                    ? <button className="port-tunnel-url" onClick={() => void copyTunnel(tunnel)} title="Copy public link">{copied === `tunnel-${p.port}` ? "copied" : tunnel.url}</button>
                    : tunnel.done
                      ? <pre className="port-tunnel-error">{tunnel.error || `${tunnel.provider} exited before providing a public URL. Check that it is installed and configured.`}</pre>
                      : <span>Starting {tunnel.provider} link…</span>}
                </div>;
              })()}
            </div>
            <div className="port-actions">
              {(() => {
                const tunnel = tunnels.find((item) => item.port === p.port);
                return tunnel && !tunnel.done
                  ? <button className="port-expose-button stop" disabled={busyPort === p.port} onClick={() => void stopTunnel(p.port)}>Stop link</button>
                  : tunnel && !p.up
                    ? <button className="port-expose-button" disabled={busyPort === p.port} onClick={() => void stopTunnel(p.port)}>Dismiss</button>
                    : <button className="port-expose-button" disabled={!p.up || busyPort === p.port} onClick={() => void startTunnel(p)}>{busyPort === p.port ? "Starting…" : tunnel?.done ? "Retry" : "Expose"}</button>;
              })()}
              <button className="find-btn" onClick={() => onOpen(p.url, p.label)} title="Open in preview">
                ▣
              </button>
              <button className="find-btn" onClick={() => window.open(p.url, "_blank")} title="Open in browser">
                ↗
              </button>
              <button className="find-btn" onClick={() => close(p.port)} title="Remove from list">
                <Icon name="close" size={13} />
              </button>
            </div>
          </div>
        ))}
        {visiblePorts.length === 0 && (
          <div className="ide-empty">
            No servers detected yet.
            <br />
            <small>Start one and its URL shows up here automatically.</small>
          </div>
        )}
      </div>

      <div className="ports-add">
        <input
          value={manual}
          placeholder="Add a port, e.g. 3000"
          onChange={(e) => setManual(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addManual()}
        />
        <button className="find-btn wide" onClick={addManual} disabled={!manual.trim()}>
          Add
        </button>
      </div>

      {onAdd && (
        <>
          <div className="ports-head">Start a server</div>
          <div className="ports-quick">
            {QUICK.map((q) => (
              <button
                key={q.cmd}
                className="db-btn"
                onClick={() => {
                  onAdd(q.cmd);
                  // A server takes a moment to bind; check again shortly.
                  setTimeout(load, 2500);
                  setTimeout(load, 6000);
                }}
              >
                {q.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
