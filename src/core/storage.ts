import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { absPath, repoPath } from "./paths.js";
import { UserError } from "./errors.js";
import {
  GapSchema,
  PinsFileSchema,
  ViewSchema,
  summarize,
  type Gap,
  type ChangeTarget,
  type Pin,
  type PinsFile,
  type View,
  type ViewSummary,
} from "./schema.js";

export class NotFoundError extends UserError {}

const ID = /^[A-Za-z0-9_-]+$/;

/** The file text a JSON item is saved as: 2-space JSON so it diffs cleanly. */
export const jsonText = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

/** Write through a temp file then rename. */
export async function writeText(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, file);
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  await writeText(file, jsonText(data));
}

/**
 * Where writes go when AI changes need approval (see approvals.ts). A store
 * with a Stage reads the live file with the pending Approval's changes on top, and
 * writes into the Approval instead of the file. `active()` false: write through.
 */
export interface Stage {
  active(): Promise<boolean>;
  /** The staged value for one file (null: staged as removed), or undefined when not staged. */
  read(target: ChangeTarget, ref: string): Promise<{ value: unknown } | undefined>;
  /** Every staged file of a kind. */
  all(target: ChangeTarget): Promise<{ ref: string; value: unknown }[]>;
  /** Stage a write: `before` is the live value (null: no file), `after` null removes it. */
  write(target: ChangeTarget, ref: string, before: unknown, after: unknown): Promise<void>;
}

/** One JSON file per item in a folder, validated on read and on write. */
class JsonDir<T extends { id: string }> {
  constructor(
    readonly dir: string,
    private readonly schema: { parse(x: unknown): T },
    private readonly noun: string,
    private readonly target: ChangeTarget,
    private readonly stage?: Stage,
  ) {}

  private async staging(): Promise<boolean> {
    return !!this.stage && (await this.stage.active());
  }

  protected path(id: string): string {
    if (!ID.test(id)) throw new NotFoundError(`no ${this.noun} ${id}`);
    return join(this.dir, `${id}.json`);
  }

  async all(): Promise<T[]> {
    const live = await this.liveAll();
    if (!(await this.staging())) return live;
    const staged = new Map((await this.stage!.all(this.target)).map((x) => [x.ref, x.value]));
    const out = live.filter((x) => !staged.has(x.id) || staged.get(x.id) !== null).map((x) => (staged.has(x.id) ? this.schema.parse(staged.get(x.id)) : x));
    const have = new Set(live.map((x) => x.id));
    for (const [ref, value] of [...staged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      if (!have.has(ref) && value !== null) out.push(this.schema.parse(value));
    return out;
  }

  /** Every item on disk, ignoring any approval. */
  async liveAll(): Promise<T[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }
    const items: T[] = [];
    for (const f of files.filter((f) => f.endsWith(".json")).sort()) {
      try {
        items.push(await this.liveGet(f.slice(0, -5)));
      } catch {
        // A broken file is left alone; it must not hide the others.
      }
    }
    return items;
  }

  async get(id: string): Promise<T> {
    if (await this.staging()) {
      const hit = await this.stage!.read(this.target, id);
      if (hit) {
        if (hit.value === null) throw new NotFoundError(`no ${this.noun} ${id}`);
        return this.schema.parse(hit.value);
      }
    }
    return this.liveGet(id);
  }

  /** The item on disk, ignoring any approval. */
  async liveGet(id: string): Promise<T> {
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
    const file = this.path(clean.id);
    if (await this.staging()) {
      await this.stage!.write(this.target, clean.id, await this.liveGet(clean.id).catch(() => null), clean);
      return clean;
    }
    await writeJson(file, clean);
    return clean;
  }

  async remove(id: string): Promise<void> {
    const file = this.path(id);
    if (!(await this.has(id))) throw new NotFoundError(`no ${this.noun} ${id}`);
    if (await this.staging()) {
      await this.stage!.write(this.target, id, await this.liveGet(id).catch(() => null), null);
      return;
    }
    await rm(file);
  }

  /** The file an item lives in. */
  fileFor(id: string): string {
    return this.path(id);
  }
}

/** Views live one per file in `<data>/views/<id>.json` (`<repo>/.spatial/views/` for a repo). */
export class ViewStore extends JsonDir<View> {
  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial"), stage?: Stage) {
    super(join(dataDir, "views"), ViewSchema, "View", "view", stage);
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
  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial"), stage?: Stage) {
    super(join(dataDir, "gaps"), GapSchema, "Gap", "gap", stage);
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

  constructor(
    repoRoot: string,
    dataDir = join(repoRoot, ".spatial"),
    private readonly stage?: Stage,
  ) {
    this.file = join(dataDir, "pins.json");
  }

  async read(): Promise<PinsFile> {
    if (this.stage && (await this.stage.active())) {
      const hit = await this.stage.read("pins", "pins");
      if (hit && hit.value !== null) return PinsFileSchema.parse(hit.value);
    }
    return this.liveRead();
  }

  /** pins.json on disk, ignoring any approval. */
  async liveRead(): Promise<PinsFile> {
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
    if (this.stage && (await this.stage.active())) {
      const live = await readFile(this.file, "utf8").then((r) => PinsFileSchema.parse(JSON.parse(r)), () => null);
      await this.stage.write("pins", "pins", live, clean);
      return clean;
    }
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

/**
 * Docs the tools write (OpenSpec change files, audit reports), by path under the
 * project's root. Only .md files inside it, never in .git/ or the local hand-off folder.
 */
export class DocFiles {
  constructor(
    readonly root: string,
    private readonly stage?: Stage,
    private readonly localRel = ".spatial-local",
  ) {}

  /** The checked repo path of a doc. */
  rel(path: string): string {
    const rel = repoPath(this.root, path);
    if (!rel.toLowerCase().endsWith(".md") || /^\.git(\/|$)/.test(rel) || rel === this.localRel || rel.startsWith(`${this.localRel}/`) || rel.split("/").includes(".."))
      throw new UserError(`${path}: only .md docs in the project can be written`);
    return rel;
  }

  async liveRead(path: string): Promise<string | null> {
    return readFile(absPath(this.root, this.rel(path)), "utf8").catch(() => null);
  }

  async read(path: string): Promise<string | null> {
    const rel = this.rel(path);
    if (this.stage && (await this.stage.active())) {
      const hit = await this.stage.read("doc", rel);
      if (hit) return hit.value as string | null;
    }
    return this.liveRead(rel);
  }

  async write(path: string, text: string): Promise<string> {
    const rel = this.rel(path);
    if (this.stage && (await this.stage.active())) await this.stage.write("doc", rel, await this.liveRead(rel), text);
    else await writeText(absPath(this.root, rel), text);
    return rel;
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
  /** With a Stage, writes go into an Approval instead of the files (see approvals.ts). */
  stage?: Stage;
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
  readonly docs: DocFiles;
  readonly dataDir: string;
  readonly localDir: string;
  readonly mode: "repo" | "home";
  readonly stage?: Stage;

  constructor(readonly root: string, opts: SpatialOptions = {}) {
    this.dataDir = opts.dataDir ?? join(root, ".spatial");
    this.localDir = opts.localDir ?? join(root, ".spatial-local");
    this.mode = opts.mode ?? "repo";
    this.stage = opts.stage;
    this.views = new ViewStore(root, this.dataDir, this.stage);
    this.gaps = new GapStore(root, this.dataDir, this.stage);
    this.pins = new PinStore(root, this.dataDir, this.stage);
    this.docs = new DocFiles(root, this.stage, relative(resolve(root), resolve(this.localDir)).split(sep).join("/"));
  }

  /** The same project's data, with writes going through `stage`. */
  withStage(stage: Stage): Spatial {
    return new Spatial(this.root, { dataDir: this.dataDir, localDir: this.localDir, mode: this.mode, stage });
  }

  /** The local, never-committed UI hand-off file (open_view writes it, the canvas follows it). */
  get openFile(): string {
    return join(this.localDir, "open.json");
  }

  async requestOpen(viewId: string): Promise<void> {
    await writeJson(this.openFile, { view_id: viewId, at: new Date().toISOString() });
  }
}
