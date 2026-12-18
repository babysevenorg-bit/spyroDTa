import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface MaxBashEvent {
  id: string;
  timestamp: string;
  kind: "BashCommand" | "BashOutput";
  [key: string]: unknown;
}

const MAX_EVENTS = 20_000;
const MAX_STORED_OUTPUT = 256 * 1024;
const MAX_HISTORY_BYTES = 16 * 1024 * 1024;

/** Durable Agent Server-compatible bash event history for the local Max runtime. */
export class MaxBashEventStore {
  private readonly shellIds = new Map<string, string>();

  constructor(private readonly file = join(homedir(), ".claude-free", "max-bash-events.json")) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.recoverInterruptedCommands();
  }

  recordCommand(command: string, cwd: string, timeout: number): MaxBashEvent {
    const event: MaxBashEvent = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      kind: "BashCommand",
      command: command.slice(0, 32_000),
      cwd,
      timeout,
    };
    this.append(event);
    return event;
  }

  recordOutput(commandId: string, stdout: string, stderr: string, exitCode: number | null, order = 0): MaxBashEvent {
    const event: MaxBashEvent = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      kind: "BashOutput",
      command_id: commandId,
      order,
      exit_code: exitCode,
      stdout: stdout.slice(0, MAX_STORED_OUTPUT),
      stderr: stderr.slice(0, MAX_STORED_OUTPUT),
    };
    this.append(event);
    return event;
  }

  search(query: URLSearchParams): { items: MaxBashEvent[]; next_page_id: string | null } {
    const kind = query.get("kind__eq");
    const commandId = query.get("command_id__eq");
    const after = query.get("timestamp__gte");
    const before = query.get("timestamp__lt");
    const hasOrderAfter = query.has("order__gt");
    const orderAfter = Number(query.get("order__gt"));
    const start = Math.max(0, Number.parseInt(query.get("page_id") || "0", 10) || 0);
    const limit = Math.min(200, Math.max(1, Number.parseInt(query.get("limit") || "100", 10) || 100));
    const filtered = this.read().filter((event) => {
      if ((kind === "BashCommand" || kind === "BashOutput") && event.kind !== kind) return false;
      if (commandId && event.command_id !== commandId && event.id !== commandId) return false;
      if (after && event.timestamp < after) return false;
      if (before && event.timestamp >= before) return false;
      if (hasOrderAfter && Number.isFinite(orderAfter) && event.kind === "BashOutput" && Number(event.order) <= orderAfter) return false;
      return true;
    });
    const ordered = query.get("sort_order") === "TIMESTAMP_DESC" ? filtered.reverse() : filtered;
    const items = ordered.slice(start, start + limit);
    const next = start + items.length < ordered.length ? String(start + items.length) : null;
    return { items, next_page_id: next };
  }

  get(id: string): MaxBashEvent | null {
    return this.read().find((event) => event.id === id) || null;
  }

  getMany(ids: string[]): Array<MaxBashEvent | null> {
    const events = new Map(this.read().map((event) => [event.id, event]));
    return ids.map((id) => events.get(id) || null);
  }

  associateShell(commandId: string, shellId: string): void {
    this.shellIds.set(commandId, shellId);
  }

  shellForCommand(commandId: string): string | undefined {
    return this.shellIds.get(commandId);
  }

  clear(): number {
    const count = this.read().length;
    this.write([]);
    return count;
  }

  private append(event: MaxBashEvent): void {
    const events = this.read();
    events.push(event);
    this.write(events.slice(-MAX_EVENTS));
  }

  private recoverInterruptedCommands(): void {
    const events = this.read();
    const commands = new Map<string, { order: number; completed: boolean }>();
    for (const event of events) {
      if (event.kind === "BashCommand") commands.set(event.id, { order: -1, completed: false });
      else if (typeof event.command_id === "string") {
        const command = commands.get(event.command_id);
        if (!command) continue;
        command.order = Math.max(command.order, Number(event.order) || 0);
        if (event.exit_code !== null && event.exit_code !== undefined) command.completed = true;
      }
    }
    const now = new Date().toISOString();
    let recovered = false;
    for (const [commandId, command] of commands) {
      if (command.completed) continue;
      events.push({
        id: randomUUID(),
        timestamp: now,
        kind: "BashOutput",
        command_id: commandId,
        order: command.order + 1,
        exit_code: 130,
        stdout: "",
        stderr: "Command interrupted because Spyro Max restarted.",
      });
      recovered = true;
    }
    if (recovered) this.write(events);
  }

  private read(): MaxBashEvent[] {
    if (!existsSync(this.file)) return [];
    try {
      const events = JSON.parse(readFileSync(this.file, "utf8"));
      return Array.isArray(events) ? events.filter((event) =>
        event && typeof event.id === "string" && typeof event.timestamp === "string" &&
        (event.kind === "BashCommand" || event.kind === "BashOutput"),
      ) as MaxBashEvent[] : [];
    } catch {
      return [];
    }
  }

  private write(events: MaxBashEvent[]): void {
    const kept: MaxBashEvent[] = [];
    let size = 2; // JSON array brackets
    for (let index = events.length - 1; index >= 0 && kept.length < MAX_EVENTS; index -= 1) {
      const serializedEvent = JSON.stringify(events[index]);
      const eventBytes = Buffer.byteLength(serializedEvent) + (kept.length ? 1 : 0);
      if (size + eventBytes > MAX_HISTORY_BYTES) break;
      size += eventBytes;
      kept.push(events[index]);
    }
    kept.reverse();
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(kept), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
}
