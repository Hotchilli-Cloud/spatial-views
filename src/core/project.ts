import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, win32 } from "node:path";
import { ProjectSchema, type Audit, type AuditKind, type Project, type Source, type SourceKind } from "./schema.js";
import { UserError } from "./errors.js";
import { absPath, repoPath } from "./paths.js";
import { NotFoundError } from "./storage.js";

/**
 * A Project (PRD §9.1): a folder whose `.spatial/project.json` lists the
 * sources it reads (repos, docs folders, diagram folders). Views, Gaps, pins
 * and audit reports live in the project's own `.spatial/`. Sources stay where
 * they are on disk and are only ever read.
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

const WIN_ABS = /^[A-Za-z]:[\\/]|^\\\\/;

/**
 * Where a source path is on this machine. Windows paths work on Windows, and on
 * WSL / Linux a drive path `c:\git\api` maps to `/mnt/c/git/api`. Relative
 * paths are taken from the project folder.
 */
export function localPath(projectRoot: string, p: string, platform: NodeJS.Platform = process.platform): string {
  const raw = p.trim();
  if (!raw) throw new UserError("a path is needed");
  if (platform === "win32") return win32.resolve(projectRoot, raw);
  if (WIN_ABS.test(raw)) {
    if (raw.startsWith("\\\\")) throw new UserError(`${p}: network paths are not supported here`);
    const drive = raw[0]!.toLowerCase();
    return posix.join("/mnt", drive, ...raw.slice(3).split(/[\\/]+/).filter(Boolean));
  }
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

async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}

const REPORT = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** `<project>/.spatial/project.json`, its sources and audits, and `.spatial/reports/`. */
export class ProjectStore {
  readonly file: string;
  readonly reportsDir: string;

  constructor(readonly root: string) {
    this.file = join(root, ".spatial", "project.json");
    this.reportsDir = join(root, ".spatial", "reports");
  }

  async exists(): Promise<boolean> {
    return (await stat(this.file).catch(() => null)) !== null;
  }

  async get(): Promise<Project> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch {
      throw new NotFoundError(`no project here: ${this.file} is missing (create_project or npx spatial-views new <name>)`);
    }
    return ProjectSchema.parse(JSON.parse(raw));
  }

  async save(p: Project): Promise<Project> {
    const clean = ProjectSchema.parse(p);
    await writeJson(this.file, clean);
    return clean;
  }

  async create(name: string, now = new Date()): Promise<Project> {
    if (!name.trim()) throw new UserError("a project needs a name");
    if (await this.exists()) throw new UserError(`a project already exists in ${this.root}`);
    await mkdir(this.reportsDir, { recursive: true });
    return this.save({ name: name.trim(), created: now.toISOString(), sources: [], audits: [] });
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
   * itself or inside it. Adding the same path again returns the existing source.
   */
  async addSource(input: { path: string; kind?: SourceKind; id?: string }, now = new Date()): Promise<{ source: Source; added: boolean }> {
    const p = await this.get();
    const abs = localPath(this.root, input.path);
    if (!(await isDir(abs))) throw new UserError(`${input.path} is not a folder (looked at ${abs})`);
    const rel = relative(resolve(this.root), resolve(abs));
    if (rel === "" || !(rel.startsWith("..") || isAbsolute(rel)))
      throw new UserError(`${input.path} is the project folder or inside it; a source must be outside the project`);
    const same = p.sources.find((s) => resolve(this.sourcePath(s)) === resolve(abs));
    if (same) return { source: same, added: false };
    let id = input.id ?? slug(lastSegment(input.path));
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new UserError(`${id}: an id is letters, digits, - and _`);
    if (input.id && p.sources.some((s) => s.id === id)) throw new UserError(`a source ${id} already exists`);
    for (let n = 2; p.sources.some((s) => s.id === id); n++) id = `${slug(lastSegment(input.path))}-${n}`;
    const source: Source = { id, kind: input.kind ?? (await detectKind(abs)), path: input.path.trim(), added: now.toISOString() };
    p.sources.push(source);
    await this.save(p);
    return { source, added: true };
  }

  /**
   * Record an audit run. Each source read by it gets its `last_audit_sha`: the
   * sha given, else the repo's current commit, else the audit time (non-git).
   */
  async recordAudit(
    input: { kind: AuditKind; report?: string; sources?: string[]; shas?: Record<string, string> },
    now = new Date(),
  ): Promise<{ audit: Audit; sources: Source[] }> {
    const p = await this.get();
    const at = now.toISOString();
    const ids = input.sources ?? p.sources.map((s) => s.id);
    for (const id of [...ids, ...Object.keys(input.shas ?? {})])
      if (!p.sources.some((s) => s.id === id)) throw new NotFoundError(`no source ${id}`);
    if (input.report) await this.reportPath(input.report);
    const touched: Source[] = [];
    for (const s of p.sources) {
      if (!ids.includes(s.id) && !input.shas?.[s.id]) continue;
      s.last_audit_sha = input.shas?.[s.id] ?? (s.kind === "repo" ? await gitHead(this.sourcePath(s)) : undefined) ?? at;
      touched.push(s);
    }
    const audit: Audit = { kind: input.kind, at, ...(input.report ? { report: this.reportRel(input.report) } : {}) };
    p.audits.push(audit);
    await this.save(p);
    return { audit, sources: touched };
  }

  private reportName(name: string): string {
    const n = name.trim().replace(/^\.spatial\/reports\//, "").replace(/\.md$/i, "");
    if (!REPORT.test(n) || n.includes("..")) throw new UserError(`${name}: a report name is letters, digits, ., - and _`);
    return `${n}.md`;
  }

  /** The project-relative path of a report (`.spatial/reports/<name>.md`). */
  reportRel(name: string): string {
    return `.spatial/reports/${this.reportName(name)}`;
  }

  async reportPath(name: string): Promise<string> {
    return join(this.reportsDir, this.reportName(name));
  }

  /** Write a report into `.spatial/reports/`, never anywhere else. */
  async saveReport(name: string, markdown: string): Promise<string> {
    await this.get();
    const file = await this.reportPath(name);
    await mkdir(this.reportsDir, { recursive: true });
    await writeFile(file, markdown.endsWith("\n") ? markdown : markdown + "\n", "utf8");
    return this.reportRel(name);
  }
}

/** `<source_id>:<path>`: a file in a source (a drive letter like `c:\` is not one). */
const SOURCE_REF = /^([A-Za-z0-9_-]{2,}):(?![\\/]{2})(.+)$/;

/**
 * Where a pinned or served doc is. A plain path is inside the project (repo-relative).
 * `<source_id>:<path>` is a file in one of the project's sources (read-only):
 * `docs:prd.md`, `api:src/server.ts`. Returns the stored form and the absolute path.
 */
export async function resolveDocPath(root: string, path: string): Promise<{ rel: string; abs: string; source?: string }> {
  const m = SOURCE_REF.exec(path.trim());
  if (m) {
    const store = new ProjectStore(root);
    const src = (await store.exists()) ? (await store.get()).sources.find((s) => s.id === m[1]) : undefined;
    if (src) {
      const base = resolve(store.sourcePath(src));
      const abs = resolve(base, m[2]!.replace(/\\/g, "/").replace(/^\/+/, ""));
      const rel = relative(base, abs);
      if (rel.startsWith("..") || isAbsolute(rel)) throw new UserError(`${path} is outside source ${src.id}`);
      return { rel: `${src.id}:${rel.split(/[\\/]/).join("/") || "."}`, abs, source: src.id };
    }
  }
  const rel = repoPath(root, path);
  return { rel, abs: absPath(root, rel) };
}
