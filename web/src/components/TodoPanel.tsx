import { useEffect, useState } from "react";
import { Icon } from "./Icon";

export interface Todo {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/**
 * The plan, shown as a card the user can watch progress against.
 * Stays pinned while work is in flight, folds away once everything is done.
 */
export function TodoPanel({ todos }: { todos: Todo[] }) {
  const done = todos.filter((t) => t.status === "completed").length;
  const active = todos.find((t) => t.status === "in_progress");
  const complete = todos.length > 0 && done === todos.length;
  const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;

  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (complete) setOpen(false);
    else setOpen(true);
  }, [complete]);

  return (
    <div className={`plan-card${complete ? " done" : ""}`}>
      <button type="button" className="plan-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="plan-head-left">
          <span className={`plan-status-dot${complete ? " done" : active ? " live" : ""}`} aria-hidden="true" />
          <span className="plan-label">{complete ? "Plan complete" : active ? "Working on plan" : "Plan"}</span>
        </span>
        <span className="plan-head-right">
          <span className="plan-count">{done}/{todos.length}</span>
          <span className="plan-caret">{open ? "▾" : "▸"}</span>
        </span>
      </button>

      <div className="plan-progress" aria-hidden="true">
        <span className="plan-progress-bar" style={{ width: `${pct}%` }} />
      </div>

      {open && (
        <ol className="plan-list">
          {todos.map((t, i) => (
            <li key={t.id} className={`plan-step ${t.status}`}>
              <span className="plan-dot">
                {t.status === "completed" ? <Icon name="check" size={13} /> : t.status === "in_progress" ? <span className="plan-dot-pulse" /> : <span className="plan-index">{i + 1}</span>}
              </span>
              <span className="plan-text-wrap">
                <span className={`plan-text${t.status === "in_progress" ? " working" : ""}`} title={t.content}>{t.content}</span>
                {t.status === "in_progress" && <span className="plan-badge live">In progress</span>}
                {t.status === "completed" && <span className="plan-badge done">Done</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
