import { watch, type FSWatcher } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { projectToolboxDir, userToolboxDir } from "../types.js";

/**
 * What changed in `.spatial/`: a View, Gap or approval file (by id), the pin
 * map, the settings, a doc (by its versions folder), or an open_view request from MCP (`.spatial-local/open.json`).
 */
export type SpatialEvent = {
  type: "view" | "gap" | "pins" | "open" | "approval" | "settings" | "project" | "toolbox" | "report" | "types" | "doc";
  id: string;
  removed: boolean;
};
/** @deprecated the old name, kept for callers that only watch Views. */
export type ViewEvent = SpatialEvent;
type Listener = (e: SpatialEvent) => void;

export interface Channel {
  type: SpatialEvent["type"];
  dir: string;
  /** The id for a file name in `dir`, or null to ignore it. */
  match: (file: string) => string | null;
  fsw?: FSWatcher | null;
}

export const jsonId = (f: string) => (f.endsWith(".json") ? f.slice(0, -5) : null);
export const yamlId = (f: string) => (/\.ya?ml$/.test(f) ? f.replace(/\.ya?ml$/, "") : null);
export const only = (name: string, id: string) => (f: string) => (f === name ? id : null);

/**
 * Watches a project's data folder and reports what changed, so the canvas can
 * show what the AI does through MCP (a separate process) live. This is the
 * folder store's change stream (FolderStore.watch).
 *
 * fs.watch triggers a rescan straight away; a slow poll is the fallback where
 * fs.watch is unreliable (WSL /mnt drives, network file systems) or a folder
 * does not exist yet. A file counts as changed when its mtime, size or inode
 * changes (the stores save by rename, so every save is a new inode).
 */
export class ViewWatcher {
  private seen = new Map<string, string>();
  private listeners = new Set<Listener>();
  private timer: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private scanning: Promise<void> | null = null;
  private again = false;
  private ready: Promise<void>;

  constructor(
    private readonly channels: Channel[],
    private pollMs = 1000,
  ) {
    this.ready = this.scan(false);
    this.timer = setInterval(() => void this.rescan(), this.pollMs);
    this.timer.unref?.();
  }

  static forRepo(repoRoot: string, pollMs?: number): ViewWatcher {
    return ViewWatcher.forData(join(repoRoot, ".spatial"), join(repoRoot, ".spatial-local"), pollMs);
  }

  /** Watch one project's data folder (views/, gaps/, pins.json) and its local hand-off folder. */
  static forData(dataDir: string, localDir: string, pollMs?: number, userDir?: string): ViewWatcher {
    return new ViewWatcher(
      [
        { type: "view", dir: join(dataDir, "views"), match: jsonId },
        { type: "gap", dir: join(dataDir, "gaps"), match: jsonId },
        { type: "pins", dir: dataDir, match: only("pins.json", "pins") },
        { type: "open", dir: localDir, match: only("open.json", "open") },
        { type: "approval", dir: join(dataDir, "approvals"), match: jsonId },
        { type: "settings", dir: dataDir, match: only("settings.json", "settings") },
        // The project's toolboxes and the user's (~/SpatialViews/toolboxes).
        { type: "types", dir: projectToolboxDir(dataDir), match: yamlId },
        { type: "types", dir: userDir ?? userToolboxDir(), match: yamlId },
      ],
      pollMs,
    );
  }

  /** Resolves once the first scan (the baseline, which emits nothing) is done. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    for (const c of this.channels) (c.fsw?.close(), (c.fsw = null));
    this.timer = this.debounce = null;
    this.listeners.clear();
  }

  /** Scan now (serialised: a call during a scan queues one more scan). */
  rescan(): Promise<void> {
    if (this.scanning) {
      this.again = true;
      return this.scanning;
    }
    this.scanning = this.scan(true).finally(() => {
      this.scanning = null;
      if (this.again) {
        this.again = false;
        void this.rescan();
      }
    });
    return this.scanning;
  }

  private ensureFsWatch(c: Channel): void {
    if (c.fsw || !this.timer) return;
    try {
      c.fsw = watch(c.dir, () => {
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.rescan(), 30);
      });
      c.fsw.on("error", () => {
        c.fsw?.close();
        c.fsw = null; // the poll carries on, and the next scan tries again
      });
    } catch {
      c.fsw = null;
    }
  }

  private async scan(emit: boolean): Promise<void> {
    const now = new Map<string, string>();
    const meta = new Map<string, { type: SpatialEvent["type"]; id: string }>();
    for (const c of this.channels) {
      let files: string[] = [];
      try {
        files = await readdir(c.dir);
        this.ensureFsWatch(c);
      } catch {
        // The folder isn't there (yet): everything we knew in it is gone.
      }
      for (const f of files) {
        const id = c.match(f);
        if (id === null) continue;
        try {
          const s = await stat(join(c.dir, f));
          const key = `${c.type}:${id}`;
          now.set(key, `${s.mtimeMs}:${s.size}:${s.ino}`);
          meta.set(key, { type: c.type, id });
        } catch {
          // Removed between readdir and stat; the next scan settles it.
        }
      }
    }
    const events: SpatialEvent[] = [];
    for (const [key, sig] of now) if (this.seen.get(key) !== sig) events.push({ ...meta.get(key)!, removed: false });
    for (const key of this.seen.keys()) {
      if (now.has(key)) continue;
      const at = key.indexOf(":");
      events.push({ type: key.slice(0, at) as SpatialEvent["type"], id: key.slice(at + 1), removed: true });
    }
    this.seen = now;
    if (!emit) return;
    for (const e of events) for (const fn of this.listeners) fn(e);
  }
}
