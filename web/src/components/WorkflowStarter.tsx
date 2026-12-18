import { useState } from "react";
import { Icon } from "./Icon";

type Stage = "recommend" | "connect" | "ideas" | "preview";
type RuntimeMode = "smart" | "local" | "cloud" | "both";
type CommunicationMode = "smart" | "spyro" | "telegram" | "email" | "background";
type WorkflowIdea = { title: string; tag: string; summary: string; trigger: string; result: string; prompt: string };

const IDEAS: WorkflowIdea[] = [
  { title: "Daily inbox brief", tag: "Daily routine", summary: "Collect important new emails and turn them into a short morning briefing.", trigger: "Every morning", result: "A concise email or chat summary", prompt: "Build a daily inbox briefing that finds important unread emails, summarizes them, and sends me a concise morning digest. Ask which email and delivery app credentials to use if they are not already configured." },
  { title: "Meeting follow-up", tag: "Stay organized", summary: "Turn meeting notes into decisions, tasks, and a follow-up draft.", trigger: "After a meeting or new notes", result: "Action list and a reviewable follow-up draft", prompt: "Build a meeting follow-up workflow that takes new meeting notes, extracts decisions and action items, then prepares a follow-up message for my review before sending." },
  { title: "New lead helper", tag: "Small business", summary: "Organize new enquiries and prepare a timely, personalized response.", trigger: "When a new enquiry arrives", result: "A logged lead and reply draft", prompt: "Build a new-lead workflow that captures incoming enquiries, records the useful details, and drafts a personalized response for my review." },
  { title: "File drop organizer", tag: "Save time", summary: "Sort new files into the right folders and flag anything that needs attention.", trigger: "When a file arrives", result: "Organized files and an exception notice", prompt: "Build a file-organizing workflow that sorts newly received files by type and date, avoids overwriting existing files, and tells me when something needs attention." },
  { title: "Local folder report", tag: "Runs on your n8n machine", summary: "Review files in a local folder and create a preview report without changing the originals.", trigger: "Run it when you want", result: "A local CSV report of files and suggested groups", prompt: "Create a local-only workflow that reads a local folder I choose, groups files by extension and modified date, and writes a CSV report to a separate output folder. Start with a Manual Trigger. Do not move, rename, overwrite, or delete any source files. First verify that n8n can access the chosen paths and explain any required Docker volume mount or file-access setting. Validate the workflow with sample data; only run against my real folder after showing me the paths and preview plan." },
];

export function looksLikeWorkflowRequest(text: string) {
  return /\b(?:workflow|automation|automate|n8n|ai\s+agent|agent)\b/i.test(text) &&
    /\b(?:i want|i need|help me|create|build|make|set up|design|can you|could you)\b/i.test(text);
}

export function WorkflowStarter({
  initialIdea,
  connected,
  connectedUrl,
  onClose,
  onContinueChat,
  onRefresh,
  onSubmit,
}: {
  initialIdea: string;
  connected: boolean;
  connectedUrl?: string;
  onClose: () => void;
  onContinueChat: () => void;
  onRefresh: () => void;
  onSubmit: (prompt: string) => void;
}) {
  const [stage, setStage] = useState<Stage>("recommend");
  const [ideaIndex, setIdeaIndex] = useState(0);
  const [selected, setSelected] = useState<WorkflowIdea | null>(null);
  const [runtime, setRuntime] = useState<RuntimeMode>("smart");
  const [communication, setCommunication] = useState<CommunicationMode>("smart");
  const [customIdea, setCustomIdea] = useState(initialIdea);
  const [url, setUrl] = useState("http://127.0.0.1:5678/mcp-server/http");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connectedToLoopbackN8n = (() => {
    if (!connectedUrl) return false;
    try {
      const host = new URL(connectedUrl).hostname.replace(/^\[|\]$/g, "");
      return host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host) || host === "::1";
    } catch { return false; }
  })();
  const needsLocalFiles = /\b(local|folder|computer|desktop|disk|downloads?)\b/i.test(`${initialIdea} ${customIdea} ${selected?.prompt || ""}`);
  const prefersLocalRuntime = runtime === "local" || runtime === "both" || (runtime === "smart" && needsLocalFiles);
  const nonLoopbackLocalRuntime = connected && !connectedToLoopbackN8n && prefersLocalRuntime;

  const connect = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/mcp/n8n/configure", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, apiKey }),
      });
      const result = await response.json();
      if (!response.ok || !result.configured) throw new Error(result.error || result.message || "Spyro could not connect to n8n.");
      setApiKey("");
      onRefresh();
      setStage("ideas");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to n8n.");
    } finally { setBusy(false); }
  };

  const choose = (item: WorkflowIdea) => { setSelected(item); setStage("preview"); };
  const customPreview = () => {
    const description = customIdea.trim();
    if (!description) return;
    setSelected({ title: "Your workflow idea", tag: "Your idea", summary: description, trigger: "Spyro will recommend the right trigger", result: "A useful result based on your goal", prompt: description });
    setStage("preview");
  };
  const start = () => {
    if (!selected) return;
    const runtimeGuidance = {
      smart: "Choose the simplest reliable runtime based on this task and the connected n8n instance. If local data is required but the connected instance is not clearly local, explain the uncertainty and verify host/container file access before creating local file nodes.",
      local: "Use a local/self-hosted n8n runtime. First confirm the connected instance can access the local paths; a non-loopback address may still be a local Docker or LAN host. If access cannot be confirmed, explain the connector or mount change needed before creating local file nodes. Cloud apps can still be used through credentials configured in n8n.",
      cloud: "Prefer the connected remote or n8n Cloud runtime. Do not assume it can access files on this computer; use a supported cloud storage connector or explain the needed bridge if local files are essential.",
      both: "The workflow should combine local resources and cloud apps. Prefer one local/self-hosted n8n runtime when local files are required; verify host/container file access because a non-loopback address may still be a local Docker or LAN host. If the runtime is remote, explain the boundary before creating local file nodes. Connect cloud services using credentials stored in n8n. Check that any cloud event trigger can reach the runtime; explain network or file permission setup before claiming it will work.",
    }[runtime];
    const communicationGuidance: Record<CommunicationMode, string> = {
      smart: "Use the channel implied by my request; otherwise prefer returning results in Spyro Chat. Explain if the currently connected n8n tools cannot invoke the published workflow or return a live response to Spyro.",
      spyro: "I want to provide input and receive results in Spyro Chat. Use a supported chat/webhook request-response pattern and confirm that Spyro can actually invoke it; if not, finish the supported workflow setup and state what invocation bridge is still needed.",
      telegram: "I want to message this workflow through Telegram and receive its reply there. First inspect the available n8n MCP tools and existing Telegram credentials. Use a supported credential-creation tool if one is available; never invent a credential ID or put a bot token into workflow parameters or files. If Spyro cannot create credentials through the connected tools, say that plainly and give me the shortest n8n UI path to add the token. A bot token identifies the bot, but I must start the bot once before it can message me; then use the actual inbound Telegram update/chat ID rather than guessing one. Build the Telegram trigger and reply action, validate them, and explain exactly what remains before it can run.",
      email: "Use email for the workflow's input or result notifications as appropriate. Prefer an existing n8n credential; ask me to connect it in n8n if needed, and do not send a real message without my approval.",
      background: "Run it from a schedule or app event, and make its result and failures easy to find. Do not add external notifications unless I approve a destination.",
    };
    const connectionContext = connected ? `Spyro's current n8n MCP endpoint is ${connectedToLoopbackN8n ? "a loopback address" : "not a loopback address"}; this alone does not prove where its host/container runs. Do not expose or repeat its URL. ` : "";
    onSubmit(`Use n8n to help solve this real-world task: ${selected.prompt}\n\n${connectionContext}Runtime preference: ${runtimeGuidance}\nCommunication preference: ${communicationGuidance[communication]}\n\nStart by briefly explaining the workflow, its trigger, what it will do, and where its result will appear. Then inspect the connected n8n instance and existing workflows, build and validate the workflow, safely test it, and help put it into daily use. If I asked for a daily or automatic routine, activate it after safe validation. Do not send messages, publish posts, or cause other external side effects without my explicit approval. Report what actually succeeded and any setup I still need to complete.`);
  };
  const runtimeDetails: Record<RuntimeMode, { title: string; detail: string }> = {
    smart: { title: "Choose for me", detail: connected ? "Spyro checks the workflow needs against the connected n8n runtime." : "Spyro checks the workflow needs and your connected n8n runtime." },
    local: { title: "Local n8n", detail: "Run on your machine. Local folders need permission; a folder-watch trigger may need enabling. Cloud apps can connect with n8n credentials." },
    cloud: { title: "Cloud / remote n8n", detail: "Run remotely. It cannot see this computer's folders; its own file area can be restricted and temporary." },
    both: { title: "Local + cloud apps", detail: "Use local n8n for local files and connect online services through n8n credentials. Verify event triggers can reach n8n." },
  };
  const communicationLabels: Record<CommunicationMode, string> = {
    smart: "Choose for me (recommended)", spyro: "Talk to it in Spyro Chat", telegram: "Telegram bot", email: "Email or another app", background: "Run in the background",
  };

  return (
    <div className="workflow-starter-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="workflow-starter" role="dialog" aria-modal="true" aria-labelledby="workflow-starter-title">
        <button className="workflow-starter-close" type="button" onClick={onClose} aria-label="Close workflow setup">×</button>
        <div className="workflow-starter-progress"><span className="workflow-starter-mark"><Icon name="automation" size={18} /></span><span>SPYRO WORKFLOWS</span><b>{stage === "recommend" ? "1 / 4" : stage === "connect" ? "2 / 4" : stage === "ideas" ? "3 / 4" : "4 / 4"}</b></div>

        {stage === "recommend" && <div className="workflow-starter-content">
          <span className="workflow-starter-eyebrow">Turn a task into a working routine</span>
          <h2 id="workflow-starter-title">Want to build this with n8n?</h2>
          <p>n8n is Spyro’s recommended workflow engine. Spyro can design the automation, test it, and help get it running for you.</p>
          <div className="workflow-starter-benefits"><span>Build workflows and AI agents</span><span>Connect your everyday apps</span><span>Run on a schedule or when things happen</span></div>
          <div className="workflow-starter-actions"><button type="button" className="workflow-starter-secondary" onClick={onContinueChat}>Continue in chat</button><button type="button" className="workflow-starter-primary" onClick={() => setStage(connected ? "ideas" : "connect")}>{connected ? "Explore workflow ideas" : "Connect n8n"}<Icon name="arrow" size={15} /></button></div>
        </div>}

        {stage === "connect" && <div className="workflow-starter-content">
          <span className="workflow-starter-eyebrow">Step 2 · Connect once</span><h2 id="workflow-starter-title">Connect n8n to Spyro</h2>
          <p>In n8n, enable <b>Settings → Instance-level MCP</b> and copy the API key from “Connect your client.” The key is saved in Spyro’s private local configuration. The address you enter selects the n8n instance that runs workflows. A local n8n can connect to cloud apps; a cloud n8n cannot see this computer’s files unless you add an approved bridge.</p>
          <label>n8n MCP address<input value={url} onChange={(event) => setUrl(event.target.value)} /></label>
          <label>n8n MCP API key<input type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Paste the key from n8n" /></label>
          {error && <p className="workflow-starter-error" role="alert">{error}</p>}
          <div className="workflow-starter-actions"><button type="button" className="workflow-starter-secondary" onClick={() => setStage("recommend")}>Back</button><button type="button" className="workflow-starter-primary" disabled={busy || !apiKey.trim()} onClick={() => void connect()}>{busy ? "Connecting…" : "Connect and continue"}</button></div>
        </div>}

        {stage === "ideas" && <div className="workflow-starter-content workflow-starter-ideas">
          <span className="workflow-starter-eyebrow">Step 3 · Pick a starting point</span><h2 id="workflow-starter-title">What would make your day easier?</h2>
          <p>Choose a common workflow, or tell Spyro what you want to improve.</p>
          <fieldset className="workflow-runtime-picker"><legend>Where does it need to work?</legend>{(["smart", "local", "cloud", "both"] as RuntimeMode[]).map((mode) => <label className={`workflow-runtime-option${runtime === mode ? " selected" : ""}`} key={mode}><input type="radio" name="workflow-runtime" value={mode} checked={runtime === mode} onChange={() => setRuntime(mode)} /><span><strong>{runtimeDetails[mode].title}{mode === "smart" && <i>RECOMMENDED</i>}</strong><small>{runtimeDetails[mode].detail}</small></span></label>)}</fieldset>
          {nonLoopbackLocalRuntime && <p className="workflow-starter-runtime-warning" role="status">Your n8n address is not a loopback address. It may still be a local Docker or network instance; confirm that the n8n runtime can reach the folder and that any Docker mount and file permission settings allow it.</p>}
          <label className="workflow-channel-picker">How do you want to use it?<select value={communication} onChange={(event) => setCommunication(event.target.value as CommunicationMode)}>{Object.entries(communicationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {communication === "telegram" && <p className="workflow-starter-runtime-warning" role="status">Telegram needs a bot token saved as an n8n credential. You’ll also need to open the bot and tap <b>Start</b> once so Telegram has a chat to reply to. Spyro will check whether your connected n8n tools can save credentials; it won’t pretend a token alone has finished setup.</p>}
          <div className="workflow-starter-carousel"><button type="button" className="workflow-starter-arrow" aria-label="Previous suggestions" onClick={() => setIdeaIndex((ideaIndex + IDEAS.length - 1) % IDEAS.length)}>‹</button><div className="workflow-starter-cards">{[0, 1].map((offset) => { const item = IDEAS[(ideaIndex + offset) % IDEAS.length]; return <button type="button" className="workflow-starter-card" key={item.title} onClick={() => choose(item)}><span>{item.tag}</span><strong>{item.title}</strong><small>{item.summary}</small><em>See what it does <Icon name="arrow" size={13} /></em></button>; })}</div><button type="button" className="workflow-starter-arrow" aria-label="Next suggestions" onClick={() => setIdeaIndex((ideaIndex + 1) % IDEAS.length)}>›</button></div>
          <div className="workflow-starter-custom"><label htmlFor="workflow-custom-idea">Or describe your own idea</label><textarea id="workflow-custom-idea" value={customIdea} onChange={(event) => setCustomIdea(event.target.value)} placeholder="What task do you repeat, and what would a helpful result look like?" rows={2} /><button type="button" className="workflow-starter-primary" disabled={!customIdea.trim()} onClick={customPreview}>Preview my idea <Icon name="arrow" size={15} /></button></div>
        </div>}

        {stage === "preview" && selected && <div className="workflow-starter-content">
          <span className="workflow-starter-eyebrow">Step 4 · Before Spyro starts</span><h2 id="workflow-starter-title">{selected.title}</h2>
          <p>{selected.summary}</p>
          <div className="workflow-runtime-summary"><span>RUNS WITH</span><strong>{runtimeDetails[runtime].title}</strong><small>{runtimeDetails[runtime].detail}</small></div>
          {nonLoopbackLocalRuntime && <p className="workflow-starter-runtime-warning" role="status">This n8n address is not loopback, so Spyro cannot infer whether it shares this computer's files. Verify host/container path access before running local file steps.</p>}
          <div className="workflow-starter-preview"><div><span>WHEN IT STARTS</span><strong>{selected.trigger}</strong></div><div><span>WHAT YOU GET</span><strong>{selected.result}</strong></div></div>
          <p className="workflow-starter-note">Spyro will inspect your n8n setup, explain the plan, build and check the workflow, then help you put it to use. You can review the details and stop or adjust the plan in chat.</p>
          <div className="workflow-runtime-summary"><span>HOW YOU USE IT</span><strong>{communicationLabels[communication]}</strong></div>
          <div className="workflow-starter-actions"><button type="button" className="workflow-starter-secondary" onClick={() => setStage("ideas")}>Choose another</button><button type="button" className="workflow-starter-primary" onClick={start}>Looks good — let Spyro handle it <Icon name="arrow" size={15} /></button></div>
        </div>}
      </section>
    </div>
  );
}
