import { readFile, stat } from "node:fs/promises";
import { basename, join, posix, relative, resolve, sep, win32 } from "node:path";
import { ProjectSchema, type Audit, type AuditKind, type Project, type Source, type SourceKind } from "./schema.js";
import { UserError } from "./errors.js";
import { absPath, isAnyAbs, isFsRoot, nativeAbs, repoPath, samePath } from "./paths.js";
import { describeRoots, isInside, realInside, realPath, rootOf, ScopeError, type Root } from "./scope.js";
import { ConflictError, folderRef, NotFoundError, Spatial, type ProjectRef } from "./storage.js";

/**
 * A Project (PRD §9.1): its `project.json` lists the sources it reads (repos,
 * docs folders, diagram folders). Views, Gaps, pins and audit reports live in
 * the project's storage (the folder store: the project's data folder (`~/SpatialViews/projects/<slug>/`, or a repo's
 * `.spatial/` for a single-repo project; or Postgres). Sources stay where they
 * are on disk and are only ever read (they are not project data).
 */

export {
  AuditKindSchema,
  AuditSchema,
  ProjectSchema,
  SourceKindSchema,
  SourceSchema,
  type Audit,
  type AuditKind,
  type Project,
  type Source,
  type SourceKind,
} from "./schema.js";

/**
 * Where a source path is on this machine. Both spellings work everywhere: on
 * WSL / Linux a drive path `c:\git\api` maps to `/mnt/c/git/api`, and on
 * Windows `/mnt/c/git/api` maps to `c:\git\api`. Relative paths are taken
 * from the project folder.
 */
export function localPath(projectRoot: string, p: string, platform: NodeJS.Platform = process.platform): string {
  const raw = p.trim();
  if (!raw) throw new UserError("a path is needed");
  const abs = nativeAbs(raw, platform);
  if (abs) return abs;
  if (platform === "win32") return win32.resolve(projectRoot, raw);
  return posix.resolve(projectRoot, raw.replace(/\\/g, "/"));
}

/** The last path segment, for Windows or POSIX paths alike. */
function lastSegment(p: string): string {
  const parts = p.trim().split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? "source";
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "source";
}

async function isDir(p: string): Promise<boolean> {
  return (await stat(p).catch(() => null))?.isDirectory() === true;
}

/** Guess a source's kind: a repo has `.git`; a folder named like diagrams is diagrams; else docs. */
export async function detectKind(abs: string): Promise<SourceKind> {
  if (await stat(join(abs, ".git")).catch(() => null)) return "repo";
  return /diagram|drawio|miro|design/i.test(basename(abs)) ? "diagrams" : "docs";
}

/** The current commit of a git repo, read from `.git` without running git. */
export async function gitHead(repo: string): Promise<string | undefined> {
  let gitDir = join(repo, ".git");
  const dotGit = await stat(gitDir).catch(() => null);
  if (!dotGit) return undefined;
  const read = (f: string) => readFile(f, "utf8").then((s) => s.trim(), () => undefined);
  if (dotGit.isFile()) {
    // A worktree or submodule: `.git` is `gitdir: <path>`.
    const m = /^gitdir:\s*(.+)$/m.exec((await read(gitDir)) ?? "");
    if (!m) return undefined;
    gitDir = resolve(repo, m[1]!.trim());
  }
  const head = await read(join(gitDir, "HEAD"));
  if (!head) return undefined;
  if (/^[0-9a-f]{40}$/.test(head)) return head;
  const ref = /^ref:\s*(.+)$/.exec(head)?.[1];
  if (!ref) return undefined;
  const common = (await read(join(gitDir, "commondir"))) ?? ".";
  for (const dir of [gitDir, resolve(gitDir, common)]) {
    const loose = await read(join(dir, ref));
    if (loose && /^[0-9a-f]{40}$/.test(loose)) return loose;
    const packed = await read(join(dir, "packed-refs"));
    const line = packed?.split("\n").find((l) => l.endsWith(` ${ref}`));
    if (line) return line.split(" ")[0];
  }
  return undefined;
}

const REPORT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export interface ProjectStoreOptions {
  /** A single-repo project (0.1.0) may have no project.json: it reads as an empty project of this name. */
  fallbackName?: string;
  /** Refuse relative source paths (a home project has no folder they could be relative to). */
  absoluteSources?: boolean;
  /** The backend and the project's id in it (default: the folder store over `dataDir`). */
  ref?: ProjectRef;
}

/** The project (`<data>/project.json` in the folder store), its sources and audits, and its reports. */
export class ProjectStore {
  readonly file: string;
  readonly reportsDir: string;
  readonly dataDir: string;
  /** The reports folder as stored in pins and audits: `reports` (home) or `.spatial/reports` (repo). */
  readonly reportsRel: string;
  readonly ref: ProjectRef;

  constructor(
    readonly root: string,
    dataDir = join(root, ".spatial"),
    private readonly opts: ProjectStoreOptions = {},
  ) {
    this.ref = opts.ref ?? folderRef(dataDir, root);
    this.dataDir = dataDir;
    this.file = join(dataDir, "project.json");
    this.reportsDir = join(dataDir, "reports");
    this.reportsRel = relative(resolve(root), resolve(this.reportsDir)).split(sep).join("/");
  }

  /** The store for a project's data. */
  static of(spatial: Spatial): ProjectStore {
    return new ProjectStore(spatial.root, spatial.dataDir, {
      ...(spatial.mode === "repo" ? { fallbackName: basename(resolve(spatial.root)) } : { absoluteSources: true }),
      ref: spatial.ref,
    });
  }

  async exists(): Promise<boolean> {
    return (await this.ref.storage.get("project", this.ref.project, this.ref.project)) !== null;
  }

  private async item(): Promise<{ value: Project; version: string | null }> {
    const it = await this.ref.storage.get("project", this.ref.project, this.ref.project);
    if (!it) {
      if (this.opts.fallbackName) return { value: { name: this.opts.fallbackName, created: "", sources: [], audits: [] }, version: null };
      throw new NotFoundError(`no project here: ${this.file} is missing (create_project or npx spatial-views new <name>)`);
    }
    return { value: ProjectSchema.parse(it.data), version: it.version };
  }

  async get(): Promise<Project> {
    return (await this.item()).value;
  }

  async save(p: Project, opts: { expected?: string | null } = {}): Promise<Project> {
    const clean = ProjectSchema.parse(p);
    await this.ref.storage.put("project", this.ref.project, this.ref.project, clean, opts);
    return clean;
  }

  /** Read, change and save, retrying if another client saved in between. */
  private async change<R>(fn: (p: Project) => Promise<R> | R): Promise<R> {
    for (let n = 1; ; n++) {
      const cur = await this.item();
      const out = await fn(cur.value);
      try {
        await this.save(cur.value, { expected: cur.version });
        return out;
      } catch (err) {
        if (!(err instanceof ConflictError) || n >= 5) throw err;
      }
    }
  }

  async create(name: string, now = new Date(), slug?: string, rootViewId?: string): Promise<Project> {
    if (!name.trim()) throw new UserError("a project needs a name");
    if (await this.exists()) throw new UserError(`a project already exists in ${this.dataDir}`);
    try {
      return await this.save({ name: name.trim(), ...(slug ? { slug } : {}), created: now.toISOString(), ...(rootViewId ? { root_view_id: rootViewId } : {}), sources: [], audits: [] }, { expected: null });
    } catch (err) {
      if (err instanceof ConflictError) throw new UserError(`a project already exists in ${this.dataDir}`);
      throw err;
    }
  }

  /** Each source as a scope root: its id and where it is on this machine. */
  async roots(): Promise<Root[]> {
    return (await this.get()).sources.map((s) => ({ id: s.id, abs: resolve(this.sourcePath(s)) }));
  }

  /** Where a source is on this machine. */
  sourcePath(s: Source): string {
    return localPath(this.root, s.path);
  }

  async source(id: string): Promise<Source> {
    const p = await this.get();
    const s = p.sources.find((x) => x.id === id) ?? p.sources.find((x) => x.path === id);
    if (!s) throw new NotFoundError(`no source ${id} (have: ${p.sources.map((x) => x.id).join(", ") || "none"})`);
    return s;
  }

  /**
   * Register a folder as a source. It must exist, and must not be the project
   * itself or inside it, nor a drive root (`/`, `C:\`, `D:\`) or a folder that
   * holds the project. Adding the same path again returns the existing source.
   */
  async addSource(
    input: { path: string; kind?: SourceKind; id?: string; name?: string },
    now = new Date(),
  ): Promise<{ source: Source; added: boolean }> {
    if (this.opts.absoluteSources && !isAnyAbs(input.path))
      throw new UserError(`${input.path}: give the full path of the folder (c:\\git\\api or /home/me/api)`);
    const abs = localPath(this.root, input.path);
    if (!(await isDir(abs))) throw new UserError(`${input.path} is not a folder (looked at ${abs})`);
    const real = await realPath(abs);
    if (isFsRoot(abs) || isFsRoot(real))
      throw new UserError(`${input.path} is the root of a drive; a source must be a folder inside it`);
    const project = await realPath(this.root);
    if (isInside(project, real))
      throw new UserError(`${input.path} is the project folder or inside it; a source must be outside the project`);
    if (isInside(real, project) || isInside(real, await realPath(this.dataDir)))
      throw new UserError(`${input.path} holds the project's own data; a source must be a folder the project only reads`);
    const kind = input.kind ?? (await detectKind(abs));
    const first = await this.get();
    const known = await this.sourceAt(first, abs, real);
    if (known) return { source: known, added: false };
    return this.change((p) => this.addTo(p, input, abs, real, kind, now));
  }

  /** The source that is this folder, as written or by its real path. */
  private async sourceAt(p: Project, abs: string, real: string): Promise<Source | undefined> {
    for (const s of p.sources) {
      const at = resolve(this.sourcePath(s));
      if (samePath(at, resolve(abs)) || samePath(await realPath(at), real)) return s;
    }
    return undefined;
  }

  private async addTo(
    p: Project,
    input: { path: string; kind?: SourceKind; id?: string; name?: string },
    abs: string,
    real: string,
    kind: SourceKind,
    now: Date,
  ): Promise<{ source: Source; added: boolean }> {
    const same = await this.sourceAt(p, abs, real);
    if (same) return { source: same, added: false };
    let id = input.id ?? slug(lastSegment(input.path));
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new UserError(`${id}: an id is letters, digits, - and _`);
    if (input.id && p.sources.some((s) => s.id === id)) throw new UserError(`a source ${id} already exists`);
    for (let n = 2; p.sources.some((s) => s.id === id); n++) id = `${slug(lastSegment(input.path))}-${n}`;
    const source: Source = {
      id,
      name: input.name?.trim() || lastSegment(input.path),
      kind,
      path: input.path.trim(),
      added: now.toISOString(),
    };
    p.sources.push(source);
    return { source, added: true };
  }

  /** Take a source off the project. The folder itself is not touched. */
  async removeSource(ref: string): Promise<Source> {
    const s = await this.source(ref);
    await this.change((p) => {
      p.sources = p.sources.filter((x) => x.id !== s.id);
    });
    return s;
  }

  /**
   * Record an audit run. Each source read by it gets its `last_audit_sha`: the
   * sha given, else the repo's current commit, else the audit time (non-git).
   */
  async recordAudit(
    input: { kind: AuditKind; report?: string; sources?: string[]; shas?: Record<string, string>; root_view_id?: string },
    now = new Date(),
  ): Promise<{ audit: Audit; sources: Source[] }> {
    const at = now.toISOString();
    if (input.report) this.reportName(input.report);
    return this.change(async (p) => {
      const ids = input.sources ?? p.sources.map((s) => s.id);
      for (const id of [...ids, ...Object.keys(input.shas ?? {})])
        if (!p.sources.some((s) => s.id === id)) throw new NotFoundError(`no source ${id}`);
      const touched: Source[] = [];
      for (const s of p.sources) {
        if (!ids.includes(s.id) && !input.shas?.[s.id]) continue;
        s.last_audit_sha = input.shas?.[s.id] ?? (s.kind === "repo" ? await gitHead(this.sourcePath(s)) : undefined) ?? at;
        touched.push(s);
      }
      const audit: Audit = { kind: input.kind, at, ...(input.report ? { report: this.reportRel(input.report) } : {}) };
      p.audits.push(audit);
      // The pre-audit fixes where the project opens (its System Overview), whatever is saved later.
      if (input.root_view_id) p.root_view_id = input.root_view_id;
      return { audit, sources: touched };
    });
  }

  /** A report's id in the store: its name without `.md`. */
  reportId(name: string): string {
    return this.reportName(name).slice(0, -3);
  }

  private reportName(name: string): string {
    let n = name.trim();
    for (const pre of [`${this.reportsRel}/`, ".spatial/reports/", "reports/"]) if (n.startsWith(pre)) n = n.slice(pre.length);
    n = n.replace(/\.md$/i, "");
    if (!REPORT.test(n) || n.includes("..")) throw new UserError(`${name}: a report name is letters, digits, ., - and _`);
    return `${n}.md`;
  }

  /** The stored path of a report (`reports/<name>.md`, or `.spatial/reports/<name>.md` in a repo). */
  reportRel(name: string): string {
    return `${this.reportsRel}/${this.reportName(name)}`;
  }

  async reportPath(name: string): Promise<string> {
    return join(this.reportsDir, this.reportName(name));
  }

  /** Write a report into the project's reports, never anywhere else. */
  async saveReport(name: string, markdown: string): Promise<string> {
    await this.get();
    await this.ref.storage.put("report", this.ref.project, this.reportId(name), markdown.endsWith("\n") ? markdown : markdown + "\n");
    return this.reportRel(name);
  }

  /** A report's markdown, or null. */
  async readReport(name: string): Promise<string | null> {
    return (await this.ref.storage.get<string>("report", this.ref.project, this.reportId(name)))?.data ?? null;
  }
}

/** `<source_id>:<path>`: a file in a source (a drive letter like `c:\` is not one). */
const SOURCE_REF = /^([A-Za-z0-9_-]{2,}):(?![\\/]{2})(.+)$/;

/**
 * Where a pinned, pointed-at or served file is, if the active project may read it.
 *
 * - `<source_id>:<path>` is a file in one of the project's sources (read-only):
 *   `docs:prd.md`, `api:src/server.ts`.
 * - A full path inside a source is turned into that form.
 * - A plain relative path is in the project itself: repo-relative for a
 *   single-repo project, or the project's own `reports/` for a home project.
 *
 * Symlinks and `..` are resolved before the check, so neither can reach outside.
 * Anything else is refused with the list of allowed sources. Returns the stored
 * form and the real absolute path.
 */
export async function resolveDocPath(
  at: Spatial | string,
  path: string,
): Promise<{ rel: string; abs: string; source?: string; report?: string }> {
  const spatial = typeof at === "string" ? new Spatial(at) : at;
  const raw = path.trim();
  if (!raw) throw new UserError("a path is needed");
  const store = ProjectStore.of(spatial);
  const sources = await store.roots();
  const own: Root = spatial.mode === "repo" ? { id: "repo", abs: resolve(spatial.root) } : { id: "reports", abs: store.reportsDir };
  const allowed = spatial.mode === "repo" ? [own, ...sources] : sources;

  const inSource = async (src: Root, rest: string) => {
    const base = await realPath(src.abs);
    const abs = resolve(base, rest.replace(/\\/g, "/").replace(/^\/+/, ""));
    if (!isInside(base, abs)) throw new ScopeError(`${path} is outside source ${src.id}. Allowed: ${describeRoots(allowed)}`);
    const real = await realInside(src, abs, allowed);
    const rel = relative(base, real).split(/[\\/]/).join("/") || ".";
    return { rel: `${src.id}:${rel}`, abs: real, source: src.id };
  };

  const m = SOURCE_REF.exec(raw);
  if (m) {
    const src = sources.find((s) => s.id === m[1]);
    if (src) return inSource(src, m[2]!);
    if (spatial.mode === "home") throw new ScopeError(`${path}: no source ${m[1]}. Allowed: ${describeRoots(allowed)}`);
  }

  if (isAnyAbs(raw)) {
    const abs = localPath(spatial.root, raw);
    const hit = await rootOf(sources, abs);
    if (hit) return inSource(hit.root, hit.rel);
    if (spatial.mode === "home") throw new ScopeError(`${path} is outside the project's sources. Allowed: ${describeRoots(allowed)}`);
    if (!(await rootOf([own], abs))) throw new ScopeError(`${path} is outside the repo and the project's sources. Allowed: ${describeRoots(allowed)}`);
  }

  if (spatial.mode === "home") {
    const rel = raw.replace(/\\/g, "/");
    if (!rel.startsWith(`${store.reportsRel}/`))
      throw new ScopeError(`${path}: say which source it is in, as <source_id>:<path>. Allowed: ${describeRoots(allowed)}`);
    const abs = resolve(spatial.root, rel);
    if (!isInside(resolve(store.reportsDir), abs)) throw new ScopeError(`${path} is outside the project's reports`);
    if (spatial.storage.backend === "folder") await realInside(own, abs, allowed);
    const out = relative(resolve(spatial.root), abs).split(sep).join("/");
    const name = out.slice(store.reportsRel.length + 1);
    // A report is project data: read it through the store (readDoc), not from disk.
    return { rel: out, abs, ...(/^[^/]+\.md$/i.test(name) ? { report: store.reportId(name) } : {}) };
  }

  let rel: string;
  try {
    rel = repoPath(spatial.root, raw);
  } catch {
    throw new ScopeError(`${path} is outside the repo and the project's sources. Allowed: ${describeRoots(allowed)}`);
  }
  const abs = absPath(spatial.root, rel);
  await realInside(own, abs, allowed);
  return { rel, abs };
}

/**
 * The text of a path from resolveDocPath: a report through the project's store,
 * anything else (a file in a source, or in the repo) from where it is. Null when
 * there is nothing there.
 */
export async function readDoc(spatial: Spatial, doc: { abs: string; report?: string }): Promise<string | null> {
  if (doc.report) return ProjectStore.of(spatial).readReport(doc.report);
  if (!(await stat(doc.abs).catch(() => null))?.isFile()) return null;
  return readFile(doc.abs, "utf8").catch(() => null);
}

/** Whether a path from resolveDocPath is there (a report in the store, or a file or folder on disk). */
export async function docExists(spatial: Spatial, doc: { abs: string; report?: string }): Promise<boolean> {
  if (doc.report) return (await ProjectStore.of(spatial).readReport(doc.report)) !== null;
  return (await stat(doc.abs).catch(() => null)) !== null;
}
