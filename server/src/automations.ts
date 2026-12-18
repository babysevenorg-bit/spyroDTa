import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export type AutomationStatus = "active" | "paused" | "done";
export type TaskStatus = "pending" | "running" | "done" | "blocked" | "needs_approval";

export interface AutomationTask {
  id: string;
  day: number;            // 1-based
  slot: "morning" | "midday" | "evening" | "now";
  title: string;
  status: TaskStatus;
  note?: string;
  output?: string;
  dueAt?: string;
  updatedAt: string;
}

export interface Automation {
  id: string;
  name: string;
  template: "weekly_opportunity_scout" | "one_minute_test" | "research_week";
  goal: string;
  scope: string;
  createdAt: string;
  startDate: string;      // YYYY-MM-DD
  days: number;
  durationMinutes?: number;
  testMode?: boolean;
  status: AutomationStatus;
  approvalMode: "required" | "auto-safe"; // risky actions always require approval
  tasks: AutomationTask[];
  reports: Array<{ at: string; kind: "daily" | "system" | "finding" | "achievement"; text: string }>;
}

const dir = join(homedir(), ".claude-free", "automations");
const file = join(dir, "automations.json");

function ensure() { if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); if (!existsSync(file)) writeFileSync(file, "[]", "utf-8"); }
function load(): Automation[] { ensure(); try { const v = JSON.parse(readFileSync(file, "utf-8")); return Array.isArray(v) ? v : []; } catch { return []; } }
function save(items: Automation[]) { ensure(); writeFileSync(file, JSON.stringify(items, null, 2), "utf-8"); }
const id = () => Math.random().toString(36).slice(2, 10);

export function listAutomations(): Automation[] { return load().sort((a,b)=> b.createdAt.localeCompare(a.createdAt)); }
export function getAutomation(idv: string): Automation | undefined { return load().find((a) => a.id === idv); }

export function createAutomation(input: { template?: Automation["template"]; goal: string; scope: string; days?: number; durationMinutes?: number; startDate?: string; testMode?: boolean }): Automation {
  const template = input.template || "weekly_opportunity_scout";
  const testMode = !!input.testMode || template === "one_minute_test";
  const now = new Date();
  const startDate = input.startDate || now.toISOString().slice(0, 10);
  const tasks: AutomationTask[] = [];

  if (template === "one_minute_test") {
    const durationMinutes = Math.max(1, Math.min(30, Number(input.durationMinutes || 1)));
    const mk = (offsetSec: number, title: string) => ({
      id: id(), day: 1, slot: "now" as const, title, status: "pending" as const,
      dueAt: new Date(now.getTime() + offsetSec * 1000).toISOString(), updatedAt: now.toISOString(),
    });
    tasks.push(
      mk(5, "Start: confirm scope and plan the 1-minute test"),
      mk(25, "Scan: collect 1 quick opportunity/finding for the scope"),
      mk(50, "Report: send summary + next action to Telegram/Spyro"),
    );
    const a: Automation = {
      id: id(), name: "1-Minute Test Automation", template, goal: input.goal, scope: input.scope,
      createdAt: now.toISOString(), startDate, days: 1, durationMinutes, testMode: true, status: "active", approvalMode: "required",
      tasks, reports: [{ at: now.toISOString(), kind: "system", text: `Test automation created for scope "${input.scope}" (${durationMinutes} min).` }],
    };
    const items = load(); items.push(a); save(items); return a;
  }

  const days = Math.max(1, Math.min(30, Number(input.days || 7)));
  const durationMinutes = Math.max(testMode ? 1 : 1440, Math.min(43200, Number(input.durationMinutes || days * 1440)));
  for (let d = 1; d <= days; d++) {
    const dayDate = new Date(startDate + "T09:00:00");
    dayDate.setDate(dayDate.getDate() + (d - 1));
    const due = (h:number,m:number) => { const x=new Date(dayDate); x.setHours(h,m,0,0); return x.toISOString(); };
    const base = template === "research_week"
      ? [
          ["morning","Research: gather sources and key facts"] as const,
          ["midday","Analyze: extract insights and opportunities"] as const,
          ["evening","Report: summarize evidence and next steps"] as const,
        ]
      : [
          ["morning","Scan niche (YouTube/web/news) and save top findings"] as const,
          ["midday","Create one concrete money-making asset/action (draft only, no risky send/post)"] as const,
          ["evening","Send daily report: findings, action, next plan, blockers"] as const,
        ];
    const hours = { morning: [9,0], midday: [13,0], evening: [18,0] } as const;
    for (const [slot, title] of base) {
      const hm = hours[slot];
      tasks.push({ id: id(), day: d, slot, title, status: "pending", dueAt: due(hm[0], hm[1]), updatedAt: now.toISOString() });
    }
  }
  const name = template === "research_week" ? "Weekly Research Automation" : "Weekly Opportunity Scout";
  const a: Automation = {
    id: id(), name, template, goal: input.goal, scope: input.scope,
    createdAt: now.toISOString(), startDate, days, durationMinutes, testMode, status: "active", approvalMode: "required",
    tasks, reports: [{ at: now.toISOString(), kind: "system", text: `Automation created for scope "${input.scope}".` }],
  };
  const items = load(); items.push(a); save(items); return a;
}

export function createWeeklyOpportunityScout(input: { goal: string; scope: string; days?: number; startDate?: string }): Automation {
  return createAutomation({ ...input, template: "weekly_opportunity_scout" });
}

export function updateAutomation(idv: string, patch: Partial<Pick<Automation, "status" | "name" | "goal" | "scope">>): Automation | undefined {
  const items = load(); const i = items.findIndex((a) => a.id === idv); if (i < 0) return undefined;
  items[i] = { ...items[i], ...patch }; save(items); return items[i];
}

export function addReport(idv: string, kind: "daily" | "system" | "finding" | "achievement", text: string) {
  const items = load(); const i = items.findIndex((a) => a.id === idv); if (i < 0) return undefined;
  items[i].reports.push({ at: new Date().toISOString(), kind, text }); save(items); return items[i];
}

export function deleteAutomation(idv: string): boolean {
  const items = load(); const next = items.filter((a) => a.id !== idv);
  if (next.length === items.length) return false;
  save(next); return true;
}

export function setTaskStatus(automationId: string, taskId: string, status: TaskStatus, note?: string, output?: string) {
  const items = load(); const a = items.find((x) => x.id === automationId); if (!a) return undefined;
  const t = a.tasks.find((x) => x.id === taskId); if (!t) return undefined;
  t.status = status; if (note !== undefined) t.note = note; if (output !== undefined) t.output = output; t.updatedAt = new Date().toISOString();
  save(items); return a;
}

export function nextPendingTask(automationId: string): AutomationTask | undefined {
  const a = getAutomation(automationId); if (!a || a.status !== "active") return undefined;
  return a.tasks.find((t) => t.status === "pending" || t.status === "needs_approval");
}
