import { z } from "zod";
import { basename, join, relative, resolve, sep } from "node:path";
import { repoPath } from "./paths.js";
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
import { FolderStore } from "./storage/folder.js";
import { writeOpen } from "./storage/local.js";
import { canonical, ConflictError, type Kind, type Op, type Storage } from "./storage/types.js";
import { HUMAN, Versions, summarizeDoc, summarizeView, withVersion, type SaveMeta, type Version } from "./versions.js";

export { jsonText, writeJson, writeText } from "./storage/folder.js";
export { ConflictError } from "./storage/types.js";

export class NotFoundError extends UserError {}

const ID = /^[A-Za-z0-9_-]+$/;

/**
 * One project in a Storage backend: every read and write of its data goes
 * through `storage` (see storage/types.ts), addressed by the project's slug.
 */
export interface ProjectRef {
  storage: Storage;
  project: string;
}

/** The folder store over one data folder (the default, and the 0.1.0 single-repo layout). */
export function folderRef(dataDir: string, root = dataDir, slug = basename(resolve(root))): ProjectRef {
  return { storage: FolderStore.single({ dataDir, root, slug }), project: slug };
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
  /** Does a pending Approval (anyone's) already hold a change to this file? Then a write goes there too. */
  pending(target: ChangeTarget, ref: string): Promise<boolean>;
}

/**
 * Has a person ever approved this content? Yes when a version of it was saved
 * by a person (the canvas) or by approving an Approval, or when it has no
 * versions at all (it was there before versions were kept). Content only the
 * AI has written (new in this project, or new from pre-audit) has not: AI
 * writes to it apply directly, with no Approval.
 */
export function everApproved(versions: readonly { by: string; note?: string | undefined }[]): boolean {
  return !versions.length || versions.some((v) => v.by === HUMAN || /^approved /.test(v.note ?? ""));
}

/** One object per item (a JSON file in the folder store, a row in Postgres), validated on read and on write. */
class JsonDir<T extends { id: string }> {
  constructor(
    readonly dir: string,
    private readonly schema: { parse(x: unknown): T },
    private readonly noun: string,
    private readonly target: ChangeTarget,
    private readonly kind: Kind,
    readonly ref: ProjectRef,
    protected readonly stage?: Stage,
  ) {}

  protected async staging(): Promise<boolean> {
    return !!this.stage && (await this.stage.active());
  }

  /**
   * Does a write to this item wait in Approvals? Only when approvals are on and
   * it changes approved content (or a pending Approval already holds it). New
   * content, and content no person has approved yet, is written directly.
   */
  protected async stages(id: string): Promise<boolean> {
    if (!(await this.staging())) return false;
    return (await this.stage!.pending(this.target, id)) || (await this.approved(id));
  }

  /** Has a person approved this item? (No item: no.) Views look at their versions. */
  async approved(id: string): Promise<boolean> {
    return (await this.ref.storage.get(this.kind, this.ref.project, this.check(id))) !== null;
  }

  protected check(id: string): string {
    if (!ID.test(id)) throw new NotFoundError(`no ${this.noun} ${id}`);
    return id;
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

  /** Every item in the store, ignoring any approval. */
  async liveAll(): Promise<T[]> {
    const items: T[] = [];
    for (const it of await this.ref.storage.list(this.kind, this.ref.project)) {
      try {
        items.push(this.schema.parse(it.data));
      } catch {
        // A broken item is left alone; it must not hide the others.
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

  /** The item and its version (for a save with an expected version), ignoring any approval. */
  async liveItem(id: string): Promise<{ value: T; version: string }> {
    const it = await this.ref.storage.get(this.kind, this.ref.project, this.check(id));
    if (!it) throw new NotFoundError(`no ${this.noun} ${id}`);
    return { value: this.schema.parse(it.data), version: it.version };
  }

  /** The item in the store, ignoring any approval. */
  async liveGet(id: string): Promise<T> {
    return (await this.liveItem(id)).value;
  }

  async has(id: string): Promise<boolean> {
    try {
      await this.get(id);
      return true;
    } catch {
      return false;
    }
  }

  /** Save; with `expected` (a version from liveItem, or null for new) it is refused with a ConflictError if someone saved first. */
  async save(item: T, opts: { expected?: string | null } = {}): Promise<T> {
    const clean = this.schema.parse(item);
    this.check(clean.id);
    if (await this.stages(clean.id)) {
      await this.stage!.write(this.target, clean.id, await this.liveGet(clean.id).catch(() => null), clean);
      return clean;
    }
    await this.ref.storage.put(this.kind, this.ref.project, clean.id, clean, opts);
    return clean;
  }

  /** The version of the item now (null: none), for an approval's conflict check. */
  async version(id: string): Promise<string | null> {
    return (await this.ref.storage.get(this.kind, this.ref.project, this.check(id)))?.version ?? null;
  }

  async remove(id: string): Promise<void> {
    this.check(id);
    if (!(await this.has(id))) throw new NotFoundError(`no ${this.noun} ${id}`);
    if (await this.stages(id)) {
      await this.stage!.write(this.target, id, await this.liveGet(id).catch(() => null), null);
      return;
    }
    await this.ref.storage.delete(this.kind, this.ref.project, id);
  }

  /** The write that puts `value` live (null removes it), for an atomic approve. */
  op(id: string, value: unknown, expected: string | null): Op {
    this.check(id);
    return value === null
      ? { op: "delete", kind: this.kind, project: this.ref.project, id, expected }
      : { op: "put", kind: this.kind, project: this.ref.project, id, data: this.schema.parse(value), expected };
  }
}

/** How many unnamed versions each View keeps (settings `keep_versions`; undefined: all of them). */
export async function keepVersions(ref: ProjectRef): Promise<number | undefined> {
  const it = await ref.storage.get<{ keep_versions?: unknown }>("settings", ref.project, "settings").catch(() => null);
  const n = it?.data?.keep_versions;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Who and why, for a View save (see versions.ts). */
export interface ViewSaveOptions extends SaveMeta {
  /** A version from liveItem, or null for new: refused with a ConflictError if someone saved first. */
  expected?: string | null;
}

/**
 * Views live one per file in `<data>/views/<id>.json` (`<repo>/.spatial/views/` for a repo).
 * Every live save also writes a version (`views/<id>/versions/<n>.json`), in the same transaction.
 */
export class ViewStore extends JsonDir<View> {
  readonly versions: Versions<View>;

  constructor(
    repoRoot: string,
    dataDir = join(repoRoot, ".spatial"),
    stage?: Stage,
    ref = folderRef(dataDir, repoRoot),
    /** Who saves: "human" for the canvas, the AI client's name for MCP. */
    private readonly actor: () => string = () => HUMAN,
  ) {
    super(join(dataDir, "views"), ViewSchema, "View", "view", "view", ref, stage);
    this.versions = new Versions<View>(ref.storage, ref.project, "view_version", (x) => ViewSchema.parse(x), summarizeView);
  }

  override async approved(id: string): Promise<boolean> {
    if (!(await super.approved(id))) return false;
    return everApproved(await this.versions.history(id));
  }

  /** Save, and write the new version with it (staged saves are versioned when approved). */
  override async save(item: View, opts: ViewSaveOptions = {}): Promise<View> {
    if (await this.stages(item.id)) return super.save(item);
    const clean = ViewSchema.parse(item);
    this.check(clean.id);
    const meta: SaveMeta = { by: opts.by || this.actor(), ...(opts.note ? { note: opts.note } : {}), ...(opts.restored_from ? { restored_from: opts.restored_from } : {}) };
    await withVersion(this.ref.storage, () => this.ops(clean.id, clean, opts.expected, meta), meta.by);
    await this.versions.prune(clean.id, await keepVersions(this.ref));
    return clean;
  }

  /** The writes that put a View live (null removes it; its versions stay) and record its version. */
  async ops(id: string, value: unknown, expected: string | null | undefined, meta: SaveMeta = {}): Promise<Op[]> {
    this.check(id);
    if (value === null) return [{ op: "delete", kind: "view", project: this.ref.project, id, ...(expected !== undefined ? { expected } : {}) }];
    const clean = ViewSchema.parse(value);
    const ops: Op[] = [{ op: "put", kind: "view", project: this.ref.project, id, data: clean, ...(expected !== undefined ? { expected } : {}) }];
    const v = await this.versions.op(id, clean, { by: meta.by || this.actor(), ...meta });
    if (v) ops.push(v);
    return ops;
  }

  /**
   * Delete a View (the Project panel's Delete). It is kept as a version first
   * (when the newest version isn't it already), so it can be restored. Modules
   * in other Views that link to it lose the link, each as a new version of
   * its View, in the same write.
   */
  async delete(id: string, by?: string): Promise<void> {
    const cur = await this.liveGet(this.check(id));
    const who = by || this.actor();
    const linking = (await this.liveAll()).filter((v) => v.id !== id && v.modules.some((m) => m.linked_view_id === id));
    await withVersion(this.ref.storage, async () => {
      const keep = await this.versions.op(id, cur, { by: who, note: "deleted" });
      const unlink: Op[] = [];
      for (const v of linking) {
        const next = { ...v, modules: v.modules.map((m) => (m.linked_view_id === id ? (({ linked_view_id: _drop, ...rest }) => rest)(m) : m)) };
        unlink.push(...(await this.ops(v.id, next, undefined, { by: who, note: `link to ${cur.name} removed (deleted)` })));
      }
      return [...(keep ? [keep] : []), { op: "delete", kind: "view", project: this.ref.project, id } as Op, ...unlink];
    }, who);
  }

  /** Restore: write version `n` as a new version ("restored from vN"). Nothing is deleted. */
  async restore(id: string, n: number, opts: SaveMeta = {}): Promise<View> {
    const v = await this.versions.get(this.check(id), n);
    return this.save({ ...v.data, id }, { ...opts, note: opts.note?.trim() || `restored from v${n}`, restored_from: n });
  }

  /**
   * Name a version. Without `n`: the View as it is now (a snapshot, "before
   * pre-audit"), written as a new version first if no version holds it yet.
   */
  async nameVersion(id: string, name: string | null, n?: number, by?: string): Promise<Version<View>> {
    this.check(id);
    if (n === undefined) {
      const cur = await this.liveGet(id);
      const who = by || this.actor();
      await withVersion(this.ref.storage, async () => {
        const op = await this.versions.op(id, cur, { by: who, note: "snapshot" });
        return op ? [op] : [];
      }, who);
      n = (await this.versions.latest(id))!.n;
    }
    return this.versions.name(id, n, name);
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
  constructor(repoRoot: string, dataDir = join(repoRoot, ".spatial"), stage?: Stage, ref = folderRef(dataDir, repoRoot)) {
    super(join(dataDir, "gaps"), GapSchema, "Gap", "gap", "gap", ref, stage);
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

/** The pin map (`<data>/pins.json` in the folder store). */
export class PinStore {
  readonly file: string;

  constructor(
    repoRoot: string,
    dataDir = join(repoRoot, ".spatial"),
    private readonly stage?: Stage,
    readonly ref: ProjectRef = folderRef(dataDir, repoRoot),
    /** Has a person approved this View? A pin on one that hasn't is written directly. */
    private readonly viewApproved: (id: string) => Promise<boolean> = async () => true,
  ) {
    this.file = join(dataDir, "pins.json");
  }

  private async staging(): Promise<boolean> {
    return !!this.stage && (await this.stage.active());
  }

  /**
   * Does this pin map wait in Approvals? Only when it changes pins on a View a
   * person has approved, or the sources (or a pending Approval holds the map).
   */
  private async stages(next: PinsFile): Promise<boolean> {
    if (!(await this.staging())) return false;
    if (await this.stage!.pending("pins", "pins")) return true;
    const live = await this.liveItem().then((x) => x?.value ?? { sources: [], pins: [] }, () => ({ sources: [], pins: [] }) as PinsFile);
    if (live.sources.length && canonical(live.sources) !== canonical(next.sources)) return true;
    const changed = [...live.pins.filter((p) => !next.pins.some((q) => samePin(p, q))), ...next.pins.filter((p) => !live.pins.some((q) => samePin(p, q)))];
    // A pin on a Gap waits for approval like the Gap.
    if (changed.some((p) => p.kind === "gap")) return true;
    for (const id of new Set(changed.flatMap((p) => (p.kind === "gap" ? [] : [p.view_id])))) if (await this.viewApproved(id)) return true;
    return false;
  }

  async read(): Promise<PinsFile> {
    if (await this.staging()) {
      const hit = await this.stage!.read("pins", "pins");
      if (hit && hit.value !== null) return PinsFileSchema.parse(hit.value);
    }
    return this.liveRead();
  }

  /** The pin map in the store, ignoring any approval. */
  async liveRead(): Promise<PinsFile> {
    return (await this.liveItem())?.value ?? { sources: [], pins: [] };
  }

  async liveItem(): Promise<{ value: PinsFile; version: string } | null> {
    const it = await this.ref.storage.get("pins", this.ref.project, "pins");
    return it ? { value: PinsFileSchema.parse(it.data), version: it.version } : null;
  }

  async write(data: PinsFile): Promise<PinsFile> {
    const clean = PinsFileSchema.parse(data);
    if (await this.stages(clean)) {
      const live = await this.liveItem().then((x) => x?.value ?? null, () => null);
      await this.stage!.write("pins", "pins", live, clean);
      return clean;
    }
    await this.ref.storage.put("pins", this.ref.project, "pins", clean);
    return clean;
  }

  /**
   * Read, change and write the map. Live, it retries if another client wrote in
   * between (an expected-version put), so two canvases adding pins keep both.
   */
  private async change<R>(fn: (data: PinsFile) => { next: PinsFile | null; out: R }): Promise<R> {
    if (await this.staging()) {
      const r = fn(await this.read());
      if (!r.next) return r.out;
      if (await this.stages(PinsFileSchema.parse(r.next))) {
        await this.write(r.next);
        return r.out;
      }
      // Not approved content: written directly, below.
    }
    for (let n = 1; ; n++) {
      const cur = await this.liveItem();
      const r = fn(cur ? structuredClone(cur.value) : { sources: [], pins: [] });
      if (!r.next) return r.out;
      try {
        await this.ref.storage.put("pins", this.ref.project, "pins", PinsFileSchema.parse(r.next), { expected: cur?.version ?? null });
        return r.out;
      } catch (err) {
        if (!(err instanceof ConflictError) || n >= 5) throw err;
      }
    }
  }

  async list(): Promise<Pin[]> {
    return (await this.read()).pins;
  }

  /** Add a pin; pinning the same path to the same target again is a no-op. Returns false then. */
  add(pin: Pin): Promise<boolean> {
    return this.change((data) => {
      if (data.pins.some((p) => samePin(p, pin))) return { next: null, out: false };
      data.pins.push(normalPin(pin));
      return { next: data, out: true };
    });
  }

  /** Remove matching pins; returns how many went. */
  remove(pin: Pin): Promise<number> {
    return this.change((data) => {
      const kept = data.pins.filter((p) => !samePin(p, pin));
      const gone = data.pins.length - kept.length;
      return { next: gone ? { ...data, pins: kept } : null, out: gone };
    });
  }

  addSource(path: string): Promise<boolean> {
    return this.change((data) => {
      if (data.sources.includes(path)) return { next: null, out: false };
      data.sources.push(path);
      return { next: data, out: true };
    });
  }

  op(value: unknown, expected: string | null): Op {
    return value === null
      ? { op: "delete", kind: "pins", project: this.ref.project, id: "pins", expected }
      : { op: "put", kind: "pins", project: this.ref.project, id: "pins", data: PinsFileSchema.parse(value), expected };
  }
}

/** One saved version of a doc (`doc-versions/<path>/<n>.json` in the folder store): data is the markdown. */
export type DocVersion = Version<string>;

/**
 * Docs the tools write (OpenSpec change files, audit reports), by path under the
 * project's root. Only .md files inside it, never in .git/ or the local hand-off folder.
 * Every write keeps a version (DocVersion), in the same transaction.
 */
export class DocFiles {
  constructor(
    readonly root: string,
    private readonly stage?: Stage,
    private readonly localRel = ".spatial-local",
    readonly ref: ProjectRef = folderRef(join(root, ".spatial"), root),
    private readonly actor: () => string = () => HUMAN,
  ) {
    this.history = new Versions<string>(ref.storage, ref.project, "doc_version", (x) => z.string().parse(x), summarizeDoc);
  }

  /** Every saved version of every doc, by path. */
  readonly history: Versions<string>;

  /** The checked repo path of a doc. */
  rel(path: string): string {
    const rel = repoPath(this.root, path);
    if (!rel.toLowerCase().endsWith(".md") || /^\.git(\/|$)/.test(rel) || rel === this.localRel || rel.startsWith(`${this.localRel}/`) || rel.split("/").includes(".."))
      throw new UserError(`${path}: only .md docs in the project can be written`);
    return rel;
  }

  async liveRead(path: string): Promise<string | null> {
    return (await this.liveItem(path))?.value ?? null;
  }

  async liveItem(path: string): Promise<{ value: string; version: string } | null> {
    const it = await this.ref.storage.get<string>("doc", this.ref.project, this.rel(path));
    return it ? { value: it.data, version: it.version } : null;
  }

  /** Has a person approved this doc (see everApproved)? A doc that isn't there: no. */
  async approved(path: string): Promise<boolean> {
    const rel = this.rel(path);
    if ((await this.liveItem(rel)) === null) return false;
    return everApproved(await this.history.history(rel));
  }

  /** Does a write to this doc wait in Approvals (approvals on, and approved content or already pending)? */
  private async stages(rel: string): Promise<boolean> {
    if (!this.stage || !(await this.stage.active())) return false;
    return (await this.stage.pending("doc", rel)) || (await this.approved(rel));
  }

  async read(path: string): Promise<string | null> {
    const rel = this.rel(path);
    if (this.stage && (await this.stage.active())) {
      const hit = await this.stage.read("doc", rel);
      if (hit) return hit.value as string | null;
    }
    return this.liveRead(rel);
  }

  async write(path: string, text: string, by?: string): Promise<string> {
    const rel = this.rel(path);
    if (await this.stages(rel)) {
      await this.stage!.write("doc", rel, await this.liveRead(rel), text);
      return rel;
    }
    await this.commit([{ rel, text, expected: undefined }], by ? { by } : {});
    return rel;
  }

  /**
   * Delete a doc. Its text is kept as a version first (when the newest version
   * isn't it already), so it can be restored from its history.
   */
  async remove(path: string, by?: string): Promise<string> {
    const rel = this.rel(path);
    const cur = await this.liveItem(rel);
    if (!cur) throw new NotFoundError(`no doc ${rel}`);
    const who = by || this.actor();
    await withVersion(this.ref.storage, async () => {
      const keep = await this.history.op(rel, cur.value, { by: who, note: "deleted" });
      return [...(keep ? [keep] : []), { op: "delete", kind: "doc", project: this.ref.project, id: rel } as Op];
    }, who);
    return rel;
  }

  /** Every saved version of a doc, oldest first. */
  async versions(path: string): Promise<DocVersion[]> {
    return this.history.list(this.rel(path));
  }

  /** The writes that put docs live and record their versions (null text removes a doc; its versions stay). */
  async ops(docs: { rel: string; text: string | null; expected: string | null | undefined }[], meta: SaveMeta = {}): Promise<Op[]> {
    const ops: Op[] = [];
    const by = meta.by || this.actor();
    for (const d of docs) {
      const rel = this.rel(d.rel);
      if (d.text === null) {
        ops.push({ op: "delete", kind: "doc", project: this.ref.project, id: rel, ...(d.expected !== undefined ? { expected: d.expected } : {}) });
        continue;
      }
      ops.push({ op: "put", kind: "doc", project: this.ref.project, id: rel, data: d.text, ...(d.expected !== undefined ? { expected: d.expected } : {}) });
      const v = await this.history.op(rel, d.text, { ...meta, by });
      if (v) ops.push(v);
    }
    return ops;
  }

  /** Write docs and their versions in one transaction (a version number taken by another client is retried). */
  private async commit(docs: { rel: string; text: string | null; expected: string | null | undefined }[], meta: SaveMeta = {}): Promise<void> {
    const by = meta.by || this.actor();
    await withVersion(this.ref.storage, () => this.ops(docs, { ...meta, by }), by);
    for (const d of docs) if (d.text !== null) await this.history.prune(this.rel(d.rel), await keepVersions(this.ref));
  }

  /** Restore: write version `n` of a doc as a new version ("restored from vN"). */
  async restore(path: string, n: number, opts: SaveMeta = {}): Promise<string> {
    const rel = this.rel(path);
    const v = await this.history.get(rel, n);
    const meta = { ...opts, note: opts.note?.trim() || `restored from v${n}`, restored_from: n };
    if (await this.stages(rel)) {
      await this.stage!.write("doc", rel, await this.liveRead(rel), v.data);
      return rel;
    }
    await this.commit([{ rel, text: v.data, expected: undefined }], meta);
    return rel;
  }

  /** Name a version of a doc; without `n`, the doc as it is now (written as a version first if none holds it). */
  async nameVersion(path: string, name: string | null, n?: number, by?: string): Promise<DocVersion> {
    const rel = this.rel(path);
    if (n === undefined) {
      const cur = await this.liveRead(rel);
      if (cur === null) throw new NotFoundError(`no doc ${rel}`);
      const who = by || this.actor();
      await withVersion(this.ref.storage, async () => {
        const op = await this.history.op(rel, cur, { by: who, note: "snapshot" });
        return op ? [op] : [];
      }, who);
      n = (await this.history.latest(rel))!.n;
    }
    return this.history.name(rel, n, name);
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
  /** The backend and the project's id in it (default: the folder store over `dataDir`). */
  ref?: ProjectRef;
  /** Who saves, for versions: "human" (default, the canvas) or the AI client's name. */
  actor?: () => string;
}

/**
 * One project's data. For a repo (0.1.0, `init`): the repo's `.spatial/`. For a
 * project in the home folder: `~/.spatial-views/projects/<slug>/`, with `root`
 * the same folder. Everything is read and written through `ref.storage`; with
 * Postgres the folder paths only name things (a doc's path, the local hand-off).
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
  readonly ref: ProjectRef;
  readonly actor: () => string;

  constructor(readonly root: string, opts: SpatialOptions = {}) {
    this.dataDir = opts.dataDir ?? join(root, ".spatial");
    this.localDir = opts.localDir ?? join(root, ".spatial-local");
    this.mode = opts.mode ?? "repo";
    this.stage = opts.stage;
    this.ref = opts.ref ?? folderRef(this.dataDir, root);
    this.actor = opts.actor ?? (() => HUMAN);
    this.views = new ViewStore(root, this.dataDir, this.stage, this.ref, this.actor);
    this.gaps = new GapStore(root, this.dataDir, this.stage, this.ref);
    this.pins = new PinStore(root, this.dataDir, this.stage, this.ref, (id) => this.views.approved(id).catch(() => true));
    this.docs = new DocFiles(root, this.stage, relative(resolve(root), resolve(this.localDir)).split(sep).join("/"), this.ref, this.actor);
  }

  get storage(): Storage {
    return this.ref.storage;
  }

  /** The same project's data, with writes going through `stage` (and saved as `actor`, when given). */
  withStage(stage: Stage, actor: () => string = this.actor): Spatial {
    return new Spatial(this.root, { dataDir: this.dataDir, localDir: this.localDir, mode: this.mode, stage, ref: this.ref, actor });
  }

  /** The local, never-committed UI hand-off file (open_view writes it, the canvas follows it). */
  get openFile(): string {
    return join(this.localDir, "open.json");
  }

  async requestOpen(viewId: string): Promise<void> {
    await writeOpen(this.localDir, viewId);
  }
}
