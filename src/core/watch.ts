import { watch, type FSWatcher } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export type ViewEvent = { type: "view"; id: string; removed: boolean };
type Listener = (e: ViewEvent) => void;

/**
 * Watches `<repo>/.spatial/views/` and reports which Views changed, so the
 * canvas can show what the AI does through MCP (a separate process) live.
 *
 * fs.watch triggers a rescan straight away; a slow poll is the fallback where
 * fs.watch is unreliable (WSL /mnt drives, network file systems) or the folder
 * does not exist yet. A View counts as changed when its file's mtime, size or
 * inode changes (the store saves by rename, so every save is a new inode).
 */
export class ViewWatcher {
  private seen = new Map<string, string>();
  private listeners = new Set<Listener>();
  private fsw: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private scanning: Promise<void> | null = null;
  private again = false;
  private ready: Promise<void>;

  constructor(
    readonly dir: string,
    private pollMs = 1000,
  ) {
    this.ready = this.scan(false);
    this.timer = setInterval(() => void this.rescan(), this.pollMs);
    this.timer.unref?.();
  }

  static forRepo(repoRoot: string, pollMs?: number): ViewWatcher {
    return new ViewWatcher(join(repoRoot, ".spatial", "views"), pollMs);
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
    this.fsw?.close();
    this.timer = this.debounce = this.fsw = null;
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

  private ensureFsWatch(): void {
    if (this.fsw || !this.timer) return;
    try {
      this.fsw = watch(this.dir, () => {
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.rescan(), 30);
      });
      this.fsw.on("error", () => {
        this.fsw?.close();
        this.fsw = null; // the poll carries on, and the next scan tries again
      });
    } catch {
      this.fsw = null;
    }
  }

  private async scan(emit: boolean): Promise<void> {
    const now = new Map<string, string>();
    let files: string[] = [];
    try {
      files = await readdir(this.dir);
      this.ensureFsWatch();
    } catch {
      // No .spatial/views yet: every View we knew of is gone.
    }
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const s = await stat(join(this.dir, f));
        now.set(f.slice(0, -5), `${s.mtimeMs}:${s.size}:${s.ino}`);
      } catch {
        // Removed between readdir and stat; the next scan settles it.
      }
    }
    const events: ViewEvent[] = [];
    for (const [id, sig] of now) if (this.seen.get(id) !== sig) events.push({ type: "view", id, removed: false });
    for (const id of this.seen.keys()) if (!now.has(id)) events.push({ type: "view", id, removed: true });
    this.seen = now;
    if (!emit) return;
    for (const e of events) for (const fn of this.listeners) fn(e);
  }
}
