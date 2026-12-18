import { useState } from "react";
import type { UserQuestion, UserQuestionAnswer } from "../types";

interface Props {
  id: string;
  questions: UserQuestion[];
  onAnswer: (id: string, answers: UserQuestionAnswer[]) => void;
}

function extractUrl(text: string): string | null {
  const m = String(text || "").match(/https?:\/\/[^\s)]+/i);
  return m ? m[0] : null;
}

export function AskDialog({ id, questions, onAnswer }: Props) {
  const [selected, setSelected] = useState<Record<number, Set<string>>>({});
  const [custom, setCustom] = useState<Record<number, string>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const question = questions[questionIndex];
  if (!question) return null;
  const url = extractUrl(`${question.question} ${question.options?.[0]?.description || ""}`);
  const isApiKey = /api.?key|token|secret/i.test(question.header || "") || /api.?key|token|secret/i.test(question.question || "");

  const toggle = (qi: number, label: string) => {
    setSelected((prev) => {
      const next = { ...prev };
      const set = new Set(next[qi] || []);
      if (set.has(label)) set.delete(label);
      else if (questions[qi]?.multiple) set.add(label);
      else { set.clear(); set.add(label); }
      next[qi] = set;
      return next;
    });
  };

  const submit = (skipCurrent = false) => {
    const answers: UserQuestionAnswer[] = questions.map((q, qi) => {
      const picks = skipCurrent && qi === questionIndex ? [] : [...(selected[qi] || [])];
      const free = skipCurrent && qi === questionIndex ? "" : (custom[qi] || "").trim();
      if (free && !picks.includes(free)) picks.push(free);
      return { header: q.header, question: q.question, answers: picks };
    });
    onAnswer(id, answers);
  };

  const advance = () => setQuestionIndex((index) => Math.min(index + 1, questions.length - 1));
  const skip = () => {
    setSelected((prev) => ({ ...prev, [questionIndex]: new Set() }));
    setCustom((prev) => ({ ...prev, [questionIndex]: "" }));
    if (questionIndex === questions.length - 1) submit(true);
    else advance();
  };
  const active = selected[questionIndex] || new Set<string>();

  return (
    <div className="ask-dialog">
      <div className="ask-header">
        <div>
          <div className="ask-title">{isApiKey ? "API key needed" : "Spyro wants your input"}</div>
          <div className="ask-q-text">{question.question}</div>
          {url && <a className="ask-api-link" href={url} target="_blank" rel="noreferrer noopener" style={{display:"inline-block", marginTop:8, color:"var(--accent, #7c5cff)", textDecoration:"underline"}}>{isApiKey ? "Open API key page" : "Open link"} ↗</a>}
        </div>
        <div className="ask-nav">
          <span>{questionIndex + 1} of {questions.length}</span>
          <button type="button" aria-label="Previous question" disabled={questionIndex === 0} onClick={() => setQuestionIndex((index) => index - 1)}>‹</button>
          <button type="button" aria-label="Next question" disabled={questionIndex === questions.length - 1} onClick={advance}>›</button>
        </div>
      </div>
      {!!question.options?.length && <div className="ask-options">{question.options.map((option, index) => {
        const chosen = active.has(option.label);
        return <button type="button" key={option.label} className={`ask-option${chosen ? " active" : ""}`} aria-pressed={chosen} onClick={() => toggle(questionIndex, option.label)}>
          <span className="ask-option-number">{index + 1}</span><span className="ask-option-copy"><span className="ask-option-label">{option.label}</span>{option.description && <span className="ask-option-desc">{option.description}</span>}</span><span className="ask-option-mark">{chosen ? "✓" : ""}</span>
        </button>;
      })}</div>}
      <label className="ask-custom-row"><span className="ask-custom-mark">↳</span><input className="ask-custom" placeholder="Or type your own answer…" value={custom[questionIndex] || ""} onChange={(event) => setCustom((prev) => ({ ...prev, [questionIndex]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); questionIndex === questions.length - 1 ? submit() : advance(); } }} /></label>
      <div className="ask-actions">
        <button type="button" className="ask-skip" onClick={skip}>Skip</button>
        <button type="button" className="btn-send" onClick={() => questionIndex === questions.length - 1 ? submit() : advance()}>
          {questionIndex === questions.length - 1 ? "Submit" : "Continue"}
        </button>
      </div>
    </div>
  );
}
