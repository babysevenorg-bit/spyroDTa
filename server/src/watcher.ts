import { watch, readdirSync, statSync, type FSWatcher } from "node:fs";
import { resolve } from "node:path";

const IGNORE = new Set([
  "node_modules", ".git", "dist", "dist-bundle", "dist-desktop", "dist-package",
  "build", "out", "coverage", "target", "vendor", "__pycache__", ".venv", "venv",
  ".cache", ".turbo", ".next", ".nuxt", ".svelte-kit", ".parcel-cache", "tmp",
  ".smoke-home", ".smoke-workspace", ".desktop-stage", "release-artifacts",
]);

/**
 * Directories are watched individually instead of using `fs.watch(root, {
 * recursive: true })`.
 *
 * The recursive form registers an inotify watch for *every* directory under
 * the workspace — including each project's node_modules. A workspace that
 * merely contains a few projects ends up with six-figure watch counts and
 * hundreds of MB of RSS, and every unrelated dependency write wakes the IDE.
 *
 * Walking the tree ourselves lets us prune dependency/build folders, which is
 * both far smaller and quieter. Files inside a watched directory still produce
 * events, so one watch per directory is enough.
 */
const MAX_DEPTH = 12;
const MAX_WATCHERS = 4000;

/**
 * Watches a workspace so the IDE reflects what the agent is doing *while* it
 * does it, rather than only after the run finishes.
 *
 * Editors report coarse events (a whole directory can change at once), so we
 * emit a quiet tick plus the set of touched paths and let the client work out
 * what actually needs reloading.
 */
export class WorkspaceWatcher {
  private watchers = new Map<string, FSWatcher>();
  private timer: NodeJS.Timeout | null = null;
  private pending = new Set<string>();
  private onTick: (paths: string[]) => void;

  constructor(onTick: (paths: string[]) => void) {
    this.onTick = onTick;
  }

  watch(root: string): void {
    this.unwatchAll();
    if (!root) return;
    this.watchTree(resolve(root), 0);
  }

  /** Watch one directory, then prune-walk its children. */
  private watchTree(dir: string, depth: number): void {
    if (depth > MAX_DEPTH || this.watchers.size >= MAX_WATCHERS || this.watchers.has(dir)) return;

    let entries: any;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    try {
      const w = watch(dir, { persistent: false }, (_event, filename) => {
        if (!filename) return;
        const name = String(filename);
        if (IGNORE.has(name)) return;
        const full = resolve(dir, name);
        this.pending.add(full);
        this.schedule();
        // A directory created after startup needs its own watch (and ones for
        // anything already inside it). stat failures mean it was removed.
        try {
          if (statSync(full).isDirectory()) this.watchTree(full, depth + 1);
        } catch {
          /* deleted between event and check */
        }
      });
      w.on("error", () => {
        this.drop(dir);
      });
      this.watchers.set(dir, w);
    } catch {
      // A directory may vanish or be unreadable; keep watching its siblings.
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (IGNORE.has(entry.name)) continue;
      this.watchTree(resolve(dir, entry.name), depth + 1);
      if (this.watchers.size >= MAX_WATCHERS) break;
    }
  }

  private drop(dir: string): void {
    const w = this.watchers.get(dir);
    this.watchers.delete(dir);
    try {
      w?.close();
    } catch {
      /* already closed */
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    // Editors write in bursts; coalesce so a single save is one refresh.
    this.timer = setTimeout(() => {
      const paths = [...this.pending];
      this.pending.clear();
      this.timer = null;
      if (paths.length) this.onTick(paths);
    }, 220);
  }

  unwatchAll(): void {
    for (const w of this.watchers.values()) {
      try {
        w.close();
      } catch {
        /* ignore */
      }
    }
    this.watchers.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending.clear();
  }
}
