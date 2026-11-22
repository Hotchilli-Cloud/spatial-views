import { join } from "node:path";
import { ViewWatcher, only, type SpatialEvent } from "./folder-watch.js";
import type { Kind, Storage } from "./types.js";

/** What the canvas's event stream needs from a watcher. */
export interface EventSourceLike {
  subscribe(fn: (e: SpatialEvent) => void): () => void;
  whenReady(): Promise<void>;
  close(): void;
}

/** The kinds the canvas hears about (by the same names as before storage backends). */
const EVENT: Partial<Record<Kind, SpatialEvent["type"]>> = {
  view: "view",
  gap: "gap",
  pins: "pins",
  approval: "approval",
  settings: "settings",
  doc: "doc",
};

/**
 * One project's live changes for the canvas: the store's change stream (fs
 * watch for folders, LISTEN/NOTIFY for Postgres) plus this machine's open_view
 * hand-off file.
 */
export class ProjectEvents implements EventSourceLike {
  private listeners = new Set<(e: SpatialEvent) => void>();
  private readonly store: { ready: Promise<void>; close(): void };
  private readonly local: ViewWatcher;

  /** `dataDir`: the folder whose toolbox.yaml and types/*.yaml are watched too (module types are files). */
  constructor(storage: Storage, project: string, localDir: string, pollMs?: number, dataDir?: string) {
    const emit = (e: SpatialEvent) => this.listeners.forEach((fn) => fn(e));
    this.store = storage.watch(project, (c) => {
      const type = EVENT[c.kind];
      if (type) emit({ type, id: c.id, removed: c.removed });
    });
    this.local = new ViewWatcher(
      [
        { type: "open", dir: localDir, match: only("open.json", "open") },
        ...(dataDir
          ? [
              { type: "types" as const, dir: join(dataDir, "types"), match: (f: string) => (f.endsWith(".yaml") ? f.slice(0, -5) : null) },
              { type: "types" as const, dir: dataDir, match: only("toolbox.yaml", "toolbox") },
            ]
          : []),
      ],
      pollMs,
    );
    this.local.subscribe(emit);
  }

  async whenReady(): Promise<void> {
    await Promise.all([this.store.ready, this.local.whenReady()]);
  }

  subscribe(fn: (e: SpatialEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    this.store.close();
    this.local.close();
    this.listeners.clear();
  }
}
