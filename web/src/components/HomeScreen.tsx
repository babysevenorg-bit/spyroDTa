import { useEffect, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { DragonMark } from "./DragonMark";
import { Icon } from "./Icon";

export function ExperienceChoice({ onBuildNow, onAskSpyro }: { onBuildNow: () => void; onAskSpyro: () => void }) {
  return (
    <section className="experience-choice" aria-labelledby="experience-title">
      <span className="home-mark"><DragonMark size={44} /></span>
      <h1 id="experience-title">What would you like to do?</h1>
      <p>Choose how you want to work with Spyro.</p>
      <div className="experience-choice-cards">
        <button type="button" className="experience-choice-card build" onClick={onBuildNow}>
          <span className="experience-choice-icon"><Icon name="sparkles" size={21} /></span>
          <span className="experience-choice-copy"><strong>Build Now</strong><small>Use Spyro Max to build and refine a project.</small></span>
          <Icon name="arrow" size={18} className="experience-choice-arrow" />
        </button>
        <button type="button" className="experience-choice-card ask" onClick={onAskSpyro}>
          <span className="experience-choice-icon"><Icon name="chat" size={21} /></span>
          <span className="experience-choice-copy"><strong>Ask Spyro</strong><small>Open a separate chat to ask questions or work through an idea.</small></span>
          <Icon name="arrow" size={18} className="experience-choice-arrow" />
        </button>
      </div>
    </section>
  );
}

export type HomeTemplateSuggestion = { label: string; prompt: string };
export type HomeTemplate = {
  slug: string;
  name: string;
  description: string;
  category?: string;
  thumbnail: string;
  suggestions: HomeTemplateSuggestion[];
};

export type HomeProject = {
  name: string;
  path: string;
  origin?: string;
  fileCount?: number;
  mtime?: number;
};

const QUICK_STARTS = [
  { title: "Blog template", prompt: "Build a polished blog website with a home page, article cards, categories, and a sample article." },
  { title: "Flashcards", prompt: "Build an interactive flashcard study app with decks, shuffle, flip cards, and progress tracking." },
  { title: "Kanban board", prompt: "Build a drag-and-drop Kanban board with To Do, In Progress, and Done columns." },
  { title: "To-do list app", prompt: "Build a clean to-do app with task creation, due dates, filters, and completion states." },
  { title: "Game Studio", prompt: "Use Spyro's Game Studio workflow to help me create a playable game. Start with the smallest fun version, then build and run it so I can try it." },
  { title: "Solitaire game", prompt: "Build a playable Solitaire card game with standard rules, undo, and a new game button." },
];

export function HomeScreen({
  onSubmit,
  onUseTemplate,
  busy,
  provider,
  providerLabel,
  onChangeProvider,
  folder,
  onFiles,
  attachments = [],
  onRemoveAttachment,
  uploadsPending = false,
  allowModeChoice = false,
  onOpenBuilder,
  recentProjects = [],
  onOpenProject,
}: {
  onSubmit: (text: string, mode: "idea" | "chat", template?: HomeTemplate, referenceUrl?: string) => void;
  onUseTemplate: (template: HomeTemplate) => void;
  onFiles?: (files: FileList | File[]) => void;
  attachments?: string[];
  onRemoveAttachment?: (index: number) => void;
  uploadsPending?: boolean;
  busy: boolean;
  provider: string;
  providerLabel?: string;
  onChangeProvider?: (p: string) => void;
  folder?: string;
  /** Show the Build/Ask switch so one composer can start either workspace. */
  allowModeChoice?: boolean;
  /** Optional link to the Spyro Max Beta workspace powered by OpenHands. */
  onOpenBuilder?: () => void;
  recentProjects?: HomeProject[];
  onOpenProject?: (project: HomeProject) => void;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"idea" | "chat">("idea");
  const [referenceUrl, setReferenceUrl] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const documentRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  const [expanding, setExpanding] = useState(false);


  const expandText = async () => {
    const t = text.trim();
    if (!t || expanding) return;
    setExpanding(true);
    try {
      const res = await fetch("/api/expand-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: t, mode: "idea" }),
      });
      const data = await res.json();
      if (data?.expanded) setText(data.expanded);
    } catch {
      /* keep original */
    } finally {
      setExpanding(false);
    }
  };
  useEffect(() => {
    ref.current?.focus();
  }, []);

  const inferMode = (value: string): "idea" | "chat" => {
    const t = value.trim().toLowerCase();
    if (!t) return "idea";
    const build = /\b(build|create|make|add|implement|fix|refactor|design|generate|write|code|develop|ship|setup|set up|scaffold|clone|convert|turn|deploy|integrate|install|update|change|edit|remove|debug|test|launch|run)\b/.test(t)
      || /\b(website|app|page|landing|component|dashboard|game|bot|api|script|plugin|feature)\b/.test(t);
    const ask = /^(how|what|why|when|where|who|which|can you explain|could you explain|should i|is there|are there|do you|does|explain|tell me|help me understand|walk me through|compare|difference between|meaning of)\b/.test(t)
      || (/\?$/.test(t) && !build);
    if (ask && !build) return "chat";
    return "idea";
  };

  const submit = () => {
    const t = text.trim();
    if ((!t && !attachments.length) || busy || uploadsPending) return;
    const chosen = allowModeChoice ? inferMode(t) : mode;
    onSubmit(t, chosen, undefined, referenceUrl.trim());
    setText("");
    setReferenceUrl("");
  };

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-hero">
          <span className="home-mark">
            <DragonMark size={56} animated />
          </span>
          <h1>What can I help you build or figure out?</h1>
          <p className="home-tag">
            One screen for chat and building. Describe what you want, or ask a question — Spyro will handle it here.
          </p>
        </div>

        <div className="home-box">
          {attachments.length > 0 && (
            <div className="home-attachments" aria-label="Attached files">
              {attachments.map((name, index) => (
                <span className="home-attachment" key={`${name}-${index}`} title={name}>
                  <Icon name="file" size={14} /> {name}
                  {onRemoveAttachment && <button type="button" aria-label={`Remove ${name}`} onClick={() => onRemoveAttachment(index)}>×</button>}
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={ref}
            className="home-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="How can I help you today?"
            rows={2}
            disabled={busy}
          />
          <label className="home-reference-url">
            <Icon name="eye" size={15} />
            <input
              type="url"
              value={referenceUrl}
              onChange={(event) => setReferenceUrl(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); submit(); } }}
              placeholder="Design reference URL (optional)"
              aria-label="Optional design reference URL"
              disabled={busy}
            />
          </label>
          <div className="home-actions">
            <div className="home-upload-wrap">
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button type="button" className="home-upload" aria-label="Add files or photos" title="Add files or photos" disabled={busy || uploadsPending}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8.5 12.5 5.9-5.9a3.5 3.5 0 0 1 5 5l-8.1 8.1a5.5 5.5 0 0 1-7.8-7.8l8.1-8.1" /></svg><span>Add files</span>
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="home-upload-menu" side="top" align="start" sideOffset={9}>
                    <DropdownMenu.Item className="home-upload-item" onSelect={() => pdfRef.current?.click()}><span>PDF</span> Upload a PDF</DropdownMenu.Item>
                    <DropdownMenu.Item className="home-upload-item" onSelect={() => documentRef.current?.click()}><span>DOC</span> Upload a document</DropdownMenu.Item>
                    <DropdownMenu.Item className="home-upload-item" onSelect={() => textRef.current?.click()}><span>TXT</span> Upload a text file</DropdownMenu.Item>
                    <DropdownMenu.Item className="home-upload-item" onSelect={() => photoRef.current?.click()}><span>IMG</span> Upload a photo <small>Vision model needed</small></DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              <input ref={pdfRef} hidden type="file" accept="application/pdf,.pdf" multiple onChange={(e) => { if (e.target.files?.length) onFiles?.(e.target.files); e.target.value = ""; }} />
              <input ref={documentRef} hidden type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple onChange={(e) => { if (e.target.files?.length) onFiles?.(e.target.files); e.target.value = ""; }} />
              <input ref={textRef} hidden type="file" accept=".txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json" multiple onChange={(e) => { if (e.target.files?.length) onFiles?.(e.target.files); e.target.value = ""; }} />
              <input ref={photoRef} hidden type="file" accept="image/*" multiple onChange={(e) => { if (e.target.files?.length) onFiles?.(e.target.files); e.target.value = ""; }} />
              {uploadsPending && <span className="home-upload-pending" role="status">Reading files…</span>}
            </div>
            <span className="home-meta">
              {folder ? (
                <>
                  <span className="home-folder" title={folder}>
                    {folder.split("/").filter(Boolean).slice(-1)[0]}
                  </span>
                </>
              ) : (
                "no folder chosen"
              )}
            </span>
            <div className="home-right">
              {onChangeProvider && (
                <select
                  className="home-provider"
                  value={provider}
                  onChange={(e) => onChangeProvider(e.target.value)}
                  title="Model provider"
                >
                  <option value="openrouter">OpenRouter</option>
                  <option value="ollama">Ollama (local)</option>
                  <option value="huggingface">Hugging Face</option>
                  <option value="groq">Groq</option>
                  <option value="gemini">Gemini</option>
                  <option value="cerebras">Cerebras</option>
                  <option value="mistral">Mistral</option>
                  <option value="nvidia">NVIDIA</option>
                  <option value="together">Together</option>
                  <option value="github">GitHub</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="deepseek">DeepSeek</option>
                  <option value="xai">xAI</option>
                </select>
              )}
              <button
                type="button"
                className="home-wizard"
                onClick={expandText}
                disabled={busy || expanding || !text.trim()}
                title="Magic wand: expand your prompt into a detailed brief"
                aria-label="Expand prompt"
              >
                {expanding ? "…" : "🪄"}
              </button>
              <button className="home-go" onClick={submit} disabled={(!text.trim() && !attachments.length) || busy || uploadsPending}>
                <span className="home-go-label">
                  {busy ? "Working…" : "Start"}
                </span>{" "}
                <span className="home-go-key">↵</span>
              </button>
            </div>
          </div>
        </div>

        <div className="home-quick-starts" aria-label="Quick start prompts">
          {QUICK_STARTS.map((starter) => <button key={starter.title} type="button" disabled={busy} onClick={() => { setText(starter.prompt); ref.current?.focus(); }}>{starter.title}</button>)}
        </div>

        {recentProjects.length > 0 && (
          <section className="home-recent-block" aria-label="Recent projects">
            <div className="home-recent-heading">
              <h2 className="home-starter-heading">Pick up where you left off</h2>
              <span>Recent projects in this workspace</span>
            </div>
            <div className="home-recent-grid">
              {recentProjects.slice(0, 4).map((project) => {
                const age = project.mtime ? (() => {
                  const seconds = Math.floor((Date.now() - project.mtime) / 1000);
                  if (seconds < 60) return "just now";
                  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
                  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
                  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
                  return new Date(project.mtime).toLocaleDateString();
                })() : "";
                return (
                  <button
                    key={project.path}
                    type="button"
                    className="home-recent-card"
                    onClick={() => onOpenProject?.(project)}
                    title={project.path}
                    disabled={busy}
                  >
                    <span className="home-recent-icon"><Icon name="folder" size={17} /></span>
                    <span className="home-recent-copy">
                      <strong>{project.name}</strong>
                      <small>
                        {age}
                        {project.fileCount ? `${age ? " · " : ""}${project.fileCount} files` : ""}
                      </small>
                    </span>
                    <Icon name="arrow" size={14} className="home-recent-arrow" />
                  </button>
                );
              })}
            </div>
          </section>
        )}



        <p className="home-foot">
          Your files and provider settings stay on this device. {providerLabel ? `Connected to ${providerLabel}.` : ""}
        </p>
      </div>
    </div>
  );
}
