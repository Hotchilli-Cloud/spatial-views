import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { UserError } from "./errors.js";
import {
  GapSchema,
  PinsFileSchema,
  ViewSchema,
  summarize,
  type Gap,
  type Pin,
  type PinsFile,
  type View,
  type ViewSummary,
} from "./schema.js";

export class NotFoundError extends UserError {}

const ID = /^[A-Za-z0-9_-]+$/;

/** Write through a temp file then rename, 2-space JSON so it diffs cleanly. */
async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}

/** One JSON file per item in a folder, validated on read and on write. */
class JsonDir<T extends { id: string }> {
  constructor(
    readonly dir: string,
    private readonly schema: { parse(x: unknown): T },
    private readonly noun: string,
  ) {}

  protected path(id: string): string {
    if (!ID.test(id)) throw new NotFoundError(`no ${this.noun} ${id}`);
    return join(this.dir, `${id}.json`);
  }

  async all(): Promise<T[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }
    const items: T[] = [];
    for (const f of files.filter((f) => f.endsWith(".json")).sort()) {
      try {
        items.push(await this.get(f.slice(0, -5)));
      } catch {
        // A broken file is left alone; it must not hide the others.
      }
    }
    return items;
  }

  async get(id: string): Promise<T> {
    let raw: string;
    try {
      raw = await readFile(this.path(id), "utf8");
    } catch {
      throw new NotFoundError(`no ${this.noun} ${id}`);
    }
    return this.schema.parse(JSON.parse(raw));
  }

  async has(id: string): Promise<boolean> {
    try {
      await this.get(id);
      return true;
    } catch {
      return false;
    }
  }

  async save(item: T): Promise<T> {
    const clean = this.schema.parse(item);
    await writeJson(this.path(clean.id), clean);
    return clean;
  }

  async remove(id: string): Promise<void> {
    const file = this.path(id);
    if (!(await this.has(id))) throw new NotFoundError(`no ${this.noun} ${id}`);
    await rm(file);
  }
}

/** Views live one per file in `<data>/views/<id>.json` (`<repo>/.spatial/views/` for a repo). */
export class ViewStore extends JsonDir<View> {
  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial")) {
    super(join(dataDir, "views"), ViewSchema, "View");
  }

  listViews(): Promise<View[]> {
    return this.all();
  }

  async list(): Promise<ViewSummary[]> {
    return (await this.all()).map(summarize);
  }
}

/** Gaps live one per file in `<data>/gaps/<id>.json`. */
export class GapStore extends JsonDir<Gap> {
  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial")) {
    super(join(dataDir, "gaps"), GapSchema, "Gap");
  }
}

export function samePin(a: Pin, b: Pin): boolean {
  return JSON.stringify(normalPin(a)) === JSON.stringify(normalPin(b));
}

function normalPin(p: Pin): Pin {
  switch (p.kind) {
    case "view":
      return { path: p.path, kind: p.kind, view_id: p.view_id };
    case "module":
      return { path: p.path, kind: p.kind, view_id: p.view_id, module_id: p.module_id };
    case "feature":
      return { path: p.path, kind: p.kind, view_id: p.view_id, feature_id: p.feature_id };
    case "gap":
      return { path: p.path, kind: p.kind, gap_id: p.gap_id };
  }
}

/** The pin map, `<data>/pins.json`. */
export class PinStore {
  readonly file: string;

  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial")) {
    this.file = join(dataDir, "pins.json");
  }

  async read(): Promise<PinsFile> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch {
      return { sources: [], pins: [] };
    }
    return PinsFileSchema.parse(JSON.parse(raw));
  }

  async write(data: PinsFile): Promise<PinsFile> {
    const clean = PinsFileSchema.parse(data);
    await writeJson(this.file, clean);
    return clean;
  }

  async list(): Promise<Pin[]> {
    return (await this.read()).pins;
  }

  /** Add a pin; pinning the same path to the same target again is a no-op. Returns false then. */
  async add(pin: Pin): Promise<boolean> {
    const data = await this.read();
    if (data.pins.some((p) => samePin(p, pin))) return false;
    data.pins.push(normalPin(pin));
    await this.write(data);
    return true;
  }

  /** Remove matching pins; returns how many went. */
  async remove(pin: Pin): Promise<number> {
    const data = await this.read();
    const kept = data.pins.filter((p) => !samePin(p, pin));
    const gone = data.pins.length - kept.length;
    if (gone) await this.write({ ...data, pins: kept });
    return gone;
  }

  async addSource(path: string): Promise<boolean> {
    const data = await this.read();
    if (data.sources.includes(path)) return false;
    data.sources.push(path);
    await this.write(data);
    return true;
  }
}

export interface SpatialOptions {
  /** Where views/, gaps/, pins.json, project.json and reports/ are (default `<root>/.spatial`). */
  dataDir?: string;
  /** Where the never-committed UI hand-off files are (default `<root>/.spatial-local`). */
  localDir?: string;
  /**
   * `repo`: a single-repo project (0.1.0 `init`): plain paths are repo-relative.
   * `home`: a project in the home folder: files are only ever read from its sources.
   */
  mode?: "repo" | "home";
}

/**
 * One project's data. For a repo (0.1.0, `init`): the repo's `.spatial/`. For a
 * project in the home folder: `~/.spatial-views/projects/<slug>/`, with `root`
 * the same folder.
 */
export class Spatial {
  readonly views: ViewStore;
  readonly gaps: GapStore;
  readonly pins: PinStore;
  readonly dataDir: string;
  readonly localDir: string;
  readonly mode: "repo" | "home";

  constructor(readonly root: string, opts: SpatialOptions = {}) {
    this.dataDir = opts.dataDir ?? join(root, ".spatial");
    this.localDir = opts.localDir ?? join(root, ".spatial-local");
    this.mode = opts.mode ?? "repo";
    this.views = new ViewStore(root, this.dataDir);
    this.gaps = new GapStore(root, this.dataDir);
    this.pins = new PinStore(root, this.dataDir);
  }

  /** The local, never-committed UI hand-off file (open_view writes it, the canvas follows it). */
  get openFile(): string {
    return join(this.localDir, "open.json");
  }

  async requestOpen(viewId: string): Promise<void> {
    await writeJson(this.openFile, { view_id: viewId, at: new Date().toISOString() });
  }
}
