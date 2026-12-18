import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

type PublishStatus = {
  githubCli: boolean;
  githubConnected: boolean;
  githubUser: string;
  vercelCli: boolean;
  vercelGlobal: boolean;
  vercelConnected: boolean;
  vercelUser: string;
  isGitRepo: boolean;
  remote: string;
  branch: string;
  vercelLinked: boolean;
};

const GITHUB_TERMINAL = "spyro-publish-github-login";
const VERCEL_TERMINAL = "spyro-publish-vercel-login";

function defaultProjectSlug(cwd: string, title?: string): string {
  const folder = cwd.split(/[\\/]/).filter(Boolean).at(-1) || "spyro-project";
  const preferred = title && title !== "New session" ? title : folder;
  return preferred.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63) || "spyro-project";
}

function cleanTerminalOutput(value: string): string {
  return value
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|[@-_])/g, "")
    .replace(/\r/g, "")
    .replace(/&#x20;/g, " ");
}

export function PublishPanel({
  cwd,
  defaultName,
  onClose,
  onShellStart,
  shellOutput,
  shellRunning,
}: {
  cwd: string;
  defaultName?: string;
  onClose: () => void;
  onShellStart: (command: string, cwd: string, terminalId: string) => void;
  shellOutput: Record<string, string>;
  shellRunning: Record<string, string | null>;
}) {
  const [status, setStatus] = useState<PublishStatus | null>(null);
  const refreshing = useRef(false);
  const wasVercelConnecting = useRef(false);
  const [repoName, setRepoName] = useState(() => defaultProjectSlug(cwd, defaultName));
  const [projectName, setProjectName] = useState(() => defaultProjectSlug(cwd, defaultName));
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [busy, setBusy] = useState<"github" | "preview" | "production" | null>(null);
  const [error, setError] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [deployUrl, setDeployUrl] = useState("");
  const [deployTarget, setDeployTarget] = useState<"preview" | "production" | "pages" | "">("");
  const [pagesDir, setPagesDir] = useState("dist");

  const refresh = useCallback(async (deep = false) => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const response = await fetch(`/api/publish/status${deep ? "?deep=1" : ""}`, { cache: "no-store" });
      if (response.ok) setStatus(await response.json());
    } catch { /* retain the last status while the server reconnects */ }
    finally { refreshing.current = false; }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh, cwd]);

  const connectGithub = () => {
    setError("");
    onShellStart("gh auth login --web --hostname github.com --git-protocol https", cwd, GITHUB_TERMINAL);
  };

  const connectVercel = () => {
    setError("");
    onShellStart(status?.vercelGlobal ? "vercel login" : "npx --yes vercel login", cwd, VERCEL_TERMINAL);
  };

  const pushToGithub = async () => {
    setBusy("github");
    setError("");
    try {
      const response = await fetch("/api/publish/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoName, visibility }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not push this project to GitHub.");
      setRepoUrl(result.repoUrl || "");
      void refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not push this project to GitHub.");
    } finally {
      setBusy(null);
    }
  };

  const deploy = async (target: "preview" | "production") => {
    if (target === "production" && !window.confirm("Deploy this project to its Vercel production domain now?")) return;
    setBusy(target);
    setError("");
    setDeployUrl("");
    setDeployTarget("");
    try {
      const response = await fetch("/api/publish/vercel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, projectName }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Vercel deployment failed.");
      setDeployUrl(result.url || "");
      setDeployTarget(target);
      void refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Vercel deployment failed.");
    } finally {
      setBusy(null);
    }
  };

  const deployPages = async () => {
    setBusy("github");
    setError("");
    setDeployUrl("");
    setDeployTarget("");
    try {
      const response = await fetch("/api/publish/github-pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buildDir: pagesDir }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "GitHub Pages deploy failed.");
      setDeployUrl(result.pagesUrl || "");
      setDeployTarget("pages");
      setRepoUrl(result.repoUrl || repoUrl);
      void refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "GitHub Pages deploy failed.");
    } finally {
      setBusy(null);
    }
  };

  const githubOutput = cleanTerminalOutput(shellOutput[GITHUB_TERMINAL] || "");
  const vercelOutput = cleanTerminalOutput(shellOutput[VERCEL_TERMINAL] || "");
  const githubConnecting = Boolean(shellRunning[GITHUB_TERMINAL]);
  const vercelConnecting = Boolean(shellRunning[VERCEL_TERMINAL]);

  useEffect(() => {
    if (wasVercelConnecting.current && !vercelConnecting) window.setTimeout(() => void refresh(true), 250);
    wasVercelConnecting.current = vercelConnecting;
  }, [vercelConnecting, refresh]);

  return (
    <div className="publish-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="publish-dialog" role="dialog" aria-modal="true" aria-labelledby="publish-title">
        <header className="publish-header">
          <div><span className="publish-eyebrow">Build</span><h2 id="publish-title">Publish project</h2></div>
          <button type="button" className="publish-close" onClick={onClose} aria-label="Close publishing">×</button>
        </header>
        <p className="publish-intro">Connect your accounts once. Spyro will handle the Git commands and deployment steps for you.</p>
        <p className="publish-note" style={{marginTop:8}}><strong>Public vs Private:</strong> Public is best for simple GitHub Pages/static demos. Private keeps code restricted, but GitHub Pages may be unavailable on some plans/orgs; Vercel is recommended for private repos. If you use Supabase/Neon/API keys, store them in env settings and revoke/rotate temporary keys after setup.</p>

        <section className="publish-service">
          <div className="publish-service-heading">
            <span className="publish-service-icon github-mark">GH</span>
            <div><h3>GitHub</h3><p>{status?.githubConnected ? `Connected as ${status.githubUser}` : "Connect your account to create a repository and push this project."}</p></div>
            <span className={`publish-state${status?.githubConnected ? " connected" : ""}`}>{status?.githubConnected ? "Connected" : "Not connected"}</span>
          </div>
          {!status?.githubCli && <p className="publish-note">GitHub CLI is needed for secure browser sign-in. <a href="https://cli.github.com/" target="_blank" rel="noreferrer">Install gh</a>, then refresh.</p>}
          {status?.githubCli && !status.githubConnected && <button type="button" className="publish-secondary" disabled={githubConnecting} onClick={connectGithub}>{githubConnecting ? "Waiting for GitHub sign-in…" : "Connect GitHub"}</button>}
          {githubOutput && !status?.githubConnected && <pre className="publish-terminal-output">{githubOutput.slice(-1800)}</pre>}
          {status?.githubConnected && <div className="publish-form">
            {!status.remote && <>
              <label>Repository name<input value={repoName} onChange={(event) => setRepoName(event.target.value)} /></label>
              <label>Visibility<select value={visibility} onChange={(event) => setVisibility(event.target.value as "private" | "public")}><option value="private">Private · only you and invited collaborators</option><option value="public">Public · anyone can view this code</option></select></label>
            </>}
            <p className="publish-note">{status.remote ? `Spyro will push to the existing GitHub repository: ${status.remote}` : `Spyro creates a ${visibility} repository and pushes the current project.`} Credential files such as .env and private keys are excluded and checked.</p>
            <button type="button" className="publish-primary" disabled={busy !== null || (!status.remote && !repoName.trim())} onClick={() => void pushToGithub()}>{busy === "github" ? "Pushing project…" : status.remote ? "Commit and push to GitHub" : `Create ${visibility} repo and push`}</button>
            {repoUrl && <a className="publish-result" href={repoUrl} target="_blank" rel="noreferrer"><Icon name="check" size={15} /> Open GitHub repository</a>}
          </div>}
        </section>

        <section className="publish-service">
          <div className="publish-service-heading">
            <span className="publish-service-icon vercel-mark">▲</span>
            <div><h3>Vercel</h3><p>{status?.vercelConnected ? `Connected as ${status.vercelUser}` : "Connect once to deploy a preview or production build."}</p></div>
            <span className={`publish-state${status?.vercelConnected ? " connected" : ""}`}>{status?.vercelConnected ? "Connected" : "Not connected"}</span>
          </div>
          {!status?.vercelCli && <p className="publish-note">Node.js and npm are needed to start Vercel’s sign-in flow.</p>}
          {status?.vercelCli && !status.vercelConnected && <button type="button" className="publish-secondary" disabled={vercelConnecting} onClick={connectVercel}>{vercelConnecting ? "Waiting for Vercel sign-in…" : "Connect Vercel"}</button>}
          {vercelOutput && !status?.vercelConnected && <pre className="publish-terminal-output">{vercelOutput.slice(-1800)}</pre>}
          {status?.vercelConnected && <div className="publish-form">
            <label>Vercel project name<input value={projectName} onChange={(event) => setProjectName(event.target.value)} /></label>
            <p className="publish-note">Deployments are built by Vercel. Preview is the default; production requires a separate confirmation.</p>
            <div className="publish-deploy-actions">
              <button type="button" className="publish-primary" disabled={busy !== null} onClick={() => void deploy("preview")}>{busy === "preview" ? "Deploying preview…" : "Deploy preview"}</button>
              <button type="button" className="publish-secondary" disabled={busy !== null} onClick={() => void deploy("production")}>{busy === "production" ? "Deploying…" : "Deploy to production"}</button>
            </div>
            <div style={{marginTop:8}}>
              <label>GitHub Pages build folder<input value={pagesDir} onChange={(e)=>setPagesDir(e.target.value)} placeholder="dist (or . for static)" /></label>
              <div className="publish-deploy-actions" style={{marginTop:8}}>
                <button type="button" className="publish-secondary" disabled={busy !== null || !status?.githubConnected} onClick={() => void deployPages()}>Deploy GitHub Pages</button>
              </div>
              <p className="publish-note">GitHub Pages deploy pushes your built static folder to the <code>gh-pages</code> branch (requires GitHub connected + repo). For Vercel, connect Vercel then deploy.</p>
            </div>
            {deployUrl && <a className="publish-result" href={deployUrl} target="_blank" rel="noreferrer"><Icon name="check" size={15} /> {deployTarget === "production" ? "Production is live" : deployTarget === "pages" ? "GitHub Pages deployed" : "Open preview deployment"}{deployUrl ? ` · ${deployUrl}` : ""}</a>}
          </div>}
        </section>

        {error && <div className="publish-error" role="alert">{error}</div>}
        <footer className="publish-footer"><span>Project folder: {cwd}</span><button type="button" onClick={() => void refresh(true)}>Refresh connection status</button></footer>
      </section>
    </div>
  );
}
