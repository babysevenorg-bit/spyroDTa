export type LogItem = { id: string; ts: number; level: 'info'|'warn'|'error'; text: string };
type Listener = () => void;
let items: LogItem[] = [];
const listeners = new Set<Listener>();

export function log(text: string, level: LogItem['level'] = 'info') {
  items = [{ id: `${Date.now()}-${Math.random()}`, ts: Date.now(), level, text }, ...items].slice(0, 200);
  listeners.forEach((l) => l());
}
export function getLogs() { return items; }
export function clearLogs() { items = []; listeners.forEach((l) => l()); }
export function subscribeLogs(l: Listener) { listeners.add(l); return () => listeners.delete(l); }
