import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ViewWatcher, jsonId, only, type Channel, type SpatialEvent } from "./folder-watch.js";
import {
  checkId,
  ConflictError,
  SINGLETON_ID,
  TEXT_KINDS,
  type Change,
  type Item,
  type Kind,
  type ListOptions,
  type Op,
  type Storage,
  type Watch,
  type WriteOptions,
} from "./types.js";

/**
 * FolderStore (the default backend): one file per object, in today's layout.
 *
 *   <home>/projects.json                 {projects: [{slug, name, created}]}
 *   <home>/projects/<slug>/
 *     project.json  pins.json  settings.json
 *     views/<id>.json  gaps/<id>.json  approvals/<id>.json  toolboxes/<id>.json
 *     views/<id>/versions/<n>.json       every saved version of a View
 *     reports/<name>.md
 *     doc-versions/<path, url-encoded>/<n>.json
 *     <path>.md                          docs, by their path in the project
 *
 * A single-repo project (0.1.0 `init`) is the same with `<repo>/.spatial/` as
 * the data folder and docs at their path in the repo (FolderStore.single).
 *
 * Live updates come from fs.watch with a slow poll behind it (see folder-watch.ts).
 * The only fs calls on project data are here and in folder-watch.ts.
 */

/** The file text a JSON object is saved as: 2-space JSON so it diffs cleanly. */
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

export async function readText(file: string): Promise<string | null> {
  return readFile(file, "utf8").catch(() => null);
}

const DIRS: Partial<Record<Kind, string>> = { view: "views", gap: "gaps", approval: "approvals", toolbox: "toolboxes" };
const SKIP_DIRS = new Set(["node_modules", ".git", ".spatial", ".spatial-local", ".local", "dist"]);
const MAX_DOCS = 5000;

const versionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

interface Place {
  /** Where project.json, views/, gaps/ ... are. */
  dataDir: string;
  /** Where docs are, by their path. */
  docRoot: string;
}

export interface FolderOptions {
  /** The home folder, with projects.json and projects/<slug>/. */
  home: string;
}

export interface SingleOptions {
  /** The project's data folder. */
  dataDir: string;
  /** Docs are read and written relative to this (default: dataDir). */
  root?: string;
  /** The project's slug (its id in this store). */
  slug: string;
}

interface IndexEntry {
  slug: string;
  name: string;
  created: string;
}

export class FolderStore implements Storage {
  readonly backend = "folder" as const;
  /** The home folder, or null for a single-project store. */
  readonly home: string | null;
  private readonly single: (SingleOptions & { root: string }) | null;
  private locks = new Map<string, Promise<unknown>>();

  constructor(opts: FolderOptions | { single: SingleOptions }) {
    if ("single" in opts) {
      this.home = null;
      this.single = { ...opts.single, root: opts.single.root ?? opts.single.dataDir };
    } else {
      this.home = resolve(opts.home);
      this.single = null;
    }
  }

  /** A store over one project's folder (a repo's `.spatial/`, or one home project). */
  static single(opts: SingleOptions): FolderStore {
    return new FolderStore({ single: opts });
  }

  /** The folders of one project. */
  place(project: string): Place {
    if (this.single) {
      if (project !== this.single.slug) throw new Error(`project ${project} is not in this folder store`);
      return { dataDir: this.single.dataDir, docRoot: this.single.root };
    }
    checkId("project", project);
    const dir = join(this.home!, "projects", project);
    return { dataDir: dir, docRoot: dir };
  }

  /** Whether `project` is this single-project store's project (a multi-project store has them all). */
  private holds(project: string): boolean {
    return !this.single || this.single.slug === project;
  }

  /** The file an object is in. */
  file(kind: Kind, project: string, id: string): string {
    checkId(kind, id);
    const { dataDir, docRoot } = this.place(project);
    if (kind === "project") return join(dataDir, "project.json");
    if (SINGLETON_ID[kind]) return join(dataDir, `${SINGLETON_ID[kind]}.json`);
    if (kind === "report") return join(dataDir, "reports", `${id}.md`);
    if (kind === "doc") return resolve(docRoot, id);
    if (kind === "doc_version") {
      const at = id.lastIndexOf("@");
      return join(dataDir, "doc-versions", encodeURIComponent(id.slice(0, at)), `${id.slice(at + 1)}.json`);
    }
    if (kind === "view_version") {
      const at = id.lastIndexOf("@");
      return join(dataDir, "views", id.slice(0, at), "versions", `${id.slice(at + 1)}.json`);
    }
    return join(dataDir, DIRS[kind]!, `${id}.json`);
  }

  private decode(kind: Kind, text: string): unknown {
    return TEXT_KINDS.has(kind) ? text : JSON.parse(text);
  }

  private encode(kind: Kind, data: unknown): string {
    if (TEXT_KINDS.has(kind)) {
      if (typeof data !== "string") throw new TypeError(`${kind} data is markdown text`);
      return data;
    }
    return jsonText(data);
  }

  private async readItem<T>(kind: Kind, project: string, id: string, file: string): Promise<Item<T> | null> {
    const text = await readText(file);
    if (text === null) return null;
    const st = await stat(file).catch(() => null);
    return {
      kind,
      project,
      id,
      data: this.decode(kind, text) as T,
      version: versionOf(text),
      updated_at: st ? st.mtime.toISOString() : new Date(0).toISOString(),
    };
  }

  async get<T = unknown>(kind: Kind, project: string, id: string): Promise<Item<T> | null> {
    if (!this.holds(project)) return null;
    if (kind === "project" && id !== project) return null;
    return this.readItem<T>(kind, project, id, this.file(kind, project, id));
  }

  async list<T = unknown>(kind: Kind, project: string, opts: ListOptions = {}): Promise<Item<T>[]> {
    const keep = (id: string) => !opts.prefix || id.startsWith(opts.prefix);
    if (kind === "project") {
      const slugs = this.single ? [this.single.slug] : (await this.index()).map((e) => e.slug);
      const out: Item<T>[] = [];
      for (const slug of slugs.filter(keep)) {
        const hit = await this.get<T>("project", slug, slug).catch(() => null);
        if (hit) out.push(hit);
      }
      return out;
    }
    if (!this.holds(project)) return [];
    const ids = await this.ids(kind, project, opts.prefix);
    const out: Item<T>[] = [];
    for (const id of ids.filter(keep).sort()) {
      try {
        const hit = await this.get<T>(kind, project, id);
        if (hit) out.push(hit);
      } catch {
        // A broken file is left alone; it must not hide the others.
      }
    }
    return out;
  }

  async listIds(kind: Kind, project: string, opts: ListOptions = {}): Promise<string[]> {
    if (kind === "project") return (await this.list(kind, project, opts)).map((x) => x.id);
    if (!this.holds(project)) return [];
    return (await this.ids(kind, project, opts.prefix)).filter((id) => !opts.prefix || id.startsWith(opts.prefix)).sort();
  }

  private async ids(kind: Kind, project: string, prefix?: string): Promise<string[]> {
    const { dataDir, docRoot } = this.place(project);
    const ls = (d: string) => readdir(d).catch(() => [] as string[]);
    if (SINGLETON_ID[kind]) return (await stat(join(dataDir, `${SINGLETON_ID[kind]}.json`)).catch(() => null)) ? [SINGLETON_ID[kind]!] : [];
    if (kind === "report") return (await ls(join(dataDir, "reports"))).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    if (kind === "doc_version") {
      const base = join(dataDir, "doc-versions");
      const at = prefix?.lastIndexOf("@") ?? -1;
      const docs = prefix && at > 0 ? [encodeURIComponent(prefix.slice(0, at))] : await ls(base);
      const out: string[] = [];
      for (const d of docs)
        for (const f of await ls(join(base, d))) if (/^\d+\.json$/.test(f)) out.push(`${decodeURIComponent(d)}@${f.slice(0, -5)}`);
      return out;
    }
    if (kind === "view_version") {
      const base = join(dataDir, "views");
      const at = prefix?.lastIndexOf("@") ?? -1;
      const views = prefix && at > 0 ? [prefix.slice(0, at)] : (await readdir(base, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);
      const out: string[] = [];
      for (const v of views) for (const f of await ls(join(base, v, "versions"))) if (/^\d+\.json$/.test(f)) out.push(`${v}@${f.slice(0, -5)}`);
      return out;
    }
    if (kind === "doc") {
      const out: string[] = [];
      const walk = async (rel: string) => {
        const entries = await readdir(join(docRoot, rel), { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          if (out.length >= MAX_DOCS) return;
          const p = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory() && !SKIP_DIRS.has(e.name)) await walk(p);
          else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) out.push(p);
        }
      };
      await walk("");
      // The data folder's own files are not docs (a repo's .spatial/ is skipped by name).
      const own = relative(resolve(docRoot), resolve(dataDir)).split(sep).join("/");
      const skip = (own ? [own] : []).concat(own ? [] : ["reports", "doc-versions"]);
      return out.filter((p) => !skip.some((d) => p.startsWith(`${d}/`)));
    }
    return (await ls(join(dataDir, DIRS[kind]!))).map(jsonId).filter((x): x is string => x !== null);
  }

  // ---- Writes ----------------------------------------------------------------------

  /** One writer per file in this process, and a lock file across processes. */
  private async locked<R>(files: string[], fn: () => Promise<R>): Promise<R> {
    const keys = [...new Set(files)].sort();
    const prev = Promise.all(keys.map((k) => this.locks.get(k)));
    const run = prev.then(async () => {
      const held: string[] = [];
      try {
        for (const f of keys) held.push(await lockFile(f));
        return await fn();
      } finally {
        for (const h of held) await rm(h, { force: true }).catch(() => undefined);
      }
    });
    const settled = run.catch(() => undefined);
    for (const k of keys) this.locks.set(k, settled);
    void settled.then(() => {
      for (const k of keys) if (this.locks.get(k) === settled) this.locks.delete(k);
    });
    return run;
  }

  private async check(kind: Kind, project: string, id: string, file: string, expected: string | null | undefined): Promise<void> {
    if (expected === undefined) return;
    const text = await readText(file);
    const have = text === null ? null : versionOf(text);
    if (have !== expected) throw new ConflictError(kind, project, id);
  }

  async put<T = unknown>(kind: Kind, project: string, id: string, data: T, opts: WriteOptions = {}): Promise<Item<T>> {
    if (kind === "project" && id !== project) throw new TypeError("a project's id is its slug");
    const file = this.file(kind, project, id);
    const text = this.encode(kind, data);
    await this.locked([file], async () => {
      await this.check(kind, project, id, file, opts.expected);
      await writeText(file, text);
      if (kind === "project") await this.indexPut(project, data);
    });
    return { kind, project, id, data, version: versionOf(text), updated_at: new Date().toISOString(), ...(opts.by ? { updated_by: opts.by } : {}) };
  }

  async delete(kind: Kind, project: string, id: string, opts: WriteOptions = {}): Promise<boolean> {
    if (!this.holds(project)) return false;
    const file = this.file(kind, project, id);
    return this.locked([file], async () => {
      await this.check(kind, project, id, file, opts.expected);
      const had = (await stat(file).catch(() => null)) !== null;
      if (had) await rm(file);
      if (kind === "project") await this.indexDelete(project);
      return had;
    });
  }

  /**
   * All or nothing: every expected version is checked first, every new file is
   * written beside its target, then they are swapped in; if a swap fails, every
   * file already swapped is put back.
   */
  async transact(ops: Op[]): Promise<void> {
    if (!ops.length) return;
    const steps = ops.map((o) => {
      return { o, file: this.file(o.kind, o.project, o.id), text: o.op === "put" ? this.encode(o.kind, o.data) : null };
    });
    if (new Set(steps.map((s) => s.file)).size !== steps.length) throw new TypeError("one write per object in a transaction");
    await this.locked(
      steps.map((s) => s.file),
      async () => {
        for (const s of steps) await this.check(s.o.kind, s.o.project, s.o.id, s.file, s.o.expected);
        const tag = `${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
        const backups: { file: string; old: string | null }[] = [];
        const temps: string[] = [];
        try {
          for (const s of steps) {
            if (s.text === null) continue;
            const tmp = `${s.file}.${tag}.tmp`;
            await mkdir(dirname(s.file), { recursive: true });
            await writeFile(tmp, s.text, "utf8");
            temps.push(tmp);
          }
          for (const s of steps) {
            const old = await readText(s.file);
            backups.push({ file: s.file, old });
            if (s.text === null) {
              if (old !== null) await rm(s.file);
            } else await rename(`${s.file}.${tag}.tmp`, s.file);
          }
        } catch (err) {
          for (const b of backups.reverse()) {
            if (b.old === null) await rm(b.file, { force: true }).catch(() => undefined);
            else await writeText(b.file, b.old).catch(() => undefined);
          }
          for (const t of temps) await rm(t, { force: true }).catch(() => undefined);
          throw err;
        }
        for (const s of steps) {
          if (s.o.kind !== "project") continue;
          if (s.o.op === "put") await this.indexPut(s.o.project, s.o.data);
          else await this.indexDelete(s.o.project);
        }
      },
    );
  }

  // ---- projects.json -------------------------------------------------------------

  private get indexFile(): string | null {
    return this.home ? join(this.home, "projects.json") : null;
  }

  async index(): Promise<IndexEntry[]> {
    if (!this.indexFile) return [];
    const raw = await readText(this.indexFile);
    if (!raw) return [];
    try {
      const data = JSON.parse(raw) as { projects?: IndexEntry[] };
      return Array.isArray(data.projects) ? data.projects : [];
    } catch {
      return [];
    }
  }

  private async indexPut(slug: string, data: unknown): Promise<void> {
    if (!this.indexFile) return;
    const p = (data ?? {}) as { name?: string; created?: string };
    await this.locked([this.indexFile], async () => {
      const all = await this.index();
      const entry = { slug, name: p.name ?? slug, created: p.created ?? "" };
      const at = all.findIndex((e) => e.slug === slug);
      if (at >= 0 && all[at]!.name === entry.name && all[at]!.created === entry.created) return;
      if (at >= 0) all[at] = entry;
      else all.push(entry);
      await writeJson(this.indexFile!, { projects: all });
    });
  }

  private async indexDelete(slug: string): Promise<void> {
    if (!this.indexFile) return;
    await this.locked([this.indexFile], async () => {
      const all = await this.index();
      if (all.some((e) => e.slug === slug)) await writeJson(this.indexFile!, { projects: all.filter((e) => e.slug !== slug) });
    });
  }

  // ---- Watch -----------------------------------------------------------------------

  /** The watcher channels of one project's data folder. */
  channels(project: string): Channel[] {
    const { dataDir } = this.place(project);
    return [
      { type: "view", dir: join(dataDir, "views"), match: jsonId },
      { type: "gap", dir: join(dataDir, "gaps"), match: jsonId },
      { type: "approval", dir: join(dataDir, "approvals"), match: jsonId },
      { type: "toolbox", dir: join(dataDir, "toolboxes"), match: jsonId },
      { type: "pins", dir: dataDir, match: only("pins.json", "pins") },
      { type: "settings", dir: dataDir, match: only("settings.json", "settings") },
      { type: "project", dir: dataDir, match: only("project.json", project) },
      { type: "report", dir: join(dataDir, "reports"), match: (f) => (f.endsWith(".md") ? f.slice(0, -3) : null) },
      // Docs live in the repo, anywhere: every write keeps a version, so a doc's versions folder changes with it.
      { type: "doc", dir: join(dataDir, "doc-versions"), match: docVersionsId },
    ];
  }

  watch(project: string | null, fn: (c: Change) => void, pollMs?: number): Watch {
    const watchers = new Map<string, ViewWatcher>();
    let closed = false;
    const add = (slug: string) => {
      if (closed || watchers.has(slug)) return watchers.get(slug)!.whenReady();
      const w = new ViewWatcher(this.channels(slug), pollMs);
      w.subscribe((e: SpatialEvent) => fn({ kind: e.type as Kind, project: slug, id: e.id, removed: e.removed }));
      watchers.set(slug, w);
      return w.whenReady();
    };
    let index: ViewWatcher | null = null;
    let ready: Promise<void>;
    if (project !== null || this.single) {
      ready = add(project ?? this.single!.slug).then(() => undefined);
    } else {
      // Every project: watch the index, and each project in it.
      index = new ViewWatcher([{ type: "project", dir: this.home!, match: only("projects.json", "*") }], pollMs);
      index.subscribe(() => void this.index().then((all) => all.forEach((e) => void add(e.slug))));
      ready = Promise.all([index.whenReady(), this.index().then((all) => Promise.all(all.map((e) => add(e.slug))))]).then(() => undefined);
    }
    return {
      ready,
      close: () => {
        closed = true;
        index?.close();
        for (const w of watchers.values()) w.close();
        watchers.clear();
      },
    };
  }

  async close(): Promise<void> {
    // Nothing held open: watches are closed by their owners.
  }
}

/** Take `<file>.lock` (create-exclusive), waiting for another process's; a lock older than 10s is stale. */
async function lockFile(file: string): Promise<string> {
  const lock = `${file}.lock`;
  await mkdir(dirname(file), { recursive: true });
  for (let n = 0; ; n++) {
    try {
      const h = await open(lock, "wx");
      await h.close();
      return lock;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const st = await stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 10_000) await rm(lock, { force: true }).catch(() => undefined);
      else if (n > 400) throw new Error(`${file} is locked by another process`);
      else await new Promise((r) => setTimeout(r, 5 + Math.random() * 10));
    }
  }
}

/** A doc's path from its versions folder's name (doc-versions/<encoded path>/). */
function docVersionsId(name: string): string | null {
  try {
    return decodeURIComponent(name);
  } catch {
    return null;
  }
}
