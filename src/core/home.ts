import { afterAiChange, typeLayout } from "./layout.js";
import { APP } from "./versions.js";
import { loadTypes } from "./types.js";
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { UserError } from "./errors.js";
import { TOOLBOX_SCHEMA_URL } from "./types.js";
import { addModule, removeModule } from "./edit.js";
import { landingView } from "./context.js";
import { ProjectStore } from "./project.js";
import { describeRoots, NoProjectError, type Root } from "./scope.js";
import type { Project, Source, View } from "./schema.js";
import { NotFoundError, Spatial } from "./storage.js";
import { FolderStore } from "./storage/folder.js";
import type { Storage } from "./storage/types.js";

/**
 * The home folder (PRD §9.1): one global install, many projects.
 *
 *   ~/SpatialViews/                   (SPATIAL_VIEWS_HOME overrides it)
 *     projects.json                   {projects: [{slug, name, created}]}
 *     projects/<slug>/
 *       project.json  views/  gaps/  pins.json  reports/
 *     toolboxes/                      the user's toolboxes (*.yaml), with a README
 *
 * The folder is visible on purpose (C:\Users\<you>\SpatialViews on Windows,
 * /Users/<you>/SpatialViews on a Mac, ~/SpatialViews on Linux and WSL). An old
 * hidden ~/.spatial-views is moved here on first run (migrateHome).
 *
 * It starts with no projects. Sources (repos, docs, diagrams) stay where they
 * are and are only ever read; everything the project makes lives here, or in
 * Postgres (Settings → Storage): the same objects, one row each.
 */

export const SYSTEM_OVERVIEW = { id: "system-overview", name: "System Overview" } as const;

export const HOME_NAME = "SpatialViews";
/** The hidden home folder of earlier builds; migrateHome moves it to ~/SpatialViews. */
export const LEGACY_HOME_NAME = ".spatial-views";

export function homeDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  return resolve(env.SPATIAL_VIEWS_HOME?.trim() || join(home, HOME_NAME));
}

export type Migration =
  | { moved: false; reason: "override" | "no-legacy" | "both-exist"; from: string; to: string }
  | { moved: true; from: string; to: string };

/**
 * Move an old ~/.spatial-views to ~/SpatialViews, once. Nothing happens when
 * SPATIAL_VIEWS_HOME is set, when there is no old folder, or when the new one
 * is already there (then the old one is left alone and reported).
 */
export async function migrateHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Promise<Migration> {
  const from = join(home, LEGACY_HOME_NAME);
  const to = join(home, HOME_NAME);
  if (env.SPATIAL_VIEWS_HOME?.trim()) return { moved: false, reason: "override", from, to: homeDir(env, home) };
  if (!(await stat(from).catch(() => null))?.isDirectory()) return { moved: false, reason: "no-legacy", from, to };
  if (await stat(to).catch(() => null)) return { moved: false, reason: "both-exist", from, to };
  try {
    await rename(from, to);
  } catch (e) {
    // Another drive or a locked folder: copy, then remove the old one.
    if (!["EXDEV", "EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await rm(from, { recursive: true, force: true }).catch(() => undefined);
  }
  return { moved: true, from, to };
}

export const TOOLBOX_README = `# Your toolboxes

Each \`*.yaml\` file in this folder is a toolbox: one icon on the canvas's
right-hand bar, holding module types and doc types. Save a file and the bar
updates live, with no restart. A mistake shows as a message naming the file and
line; the rest still loads.

- Start from \`my-toolbox.yaml\` here, or run \`npx spatial-views toolbox new <name> --user\`.
- Check a file: \`npx spatial-views toolbox check <file>.yaml\`.
- Icons: \`lucide:<name>\` (https://lucide.dev/icons), or \`./icons/<file>.svg\` in this folder.
- Same toolbox id as a built-in one (software, cloud, aws, azure, docs) extends it,
  field by field; a type with the same id changes that type.
- Turn a toolbox off per project in Settings.

Load order (a later file wins): built-in, then this folder, then the project's
\`toolboxes/\` folder (\`.spatial/toolboxes/\` in a repo).

This folder lives in your Spatial Views home: \`~/SpatialViews\`
(\`C:\\Users\\<you>\\SpatialViews\` on Windows). Set \`SPATIAL_VIEWS_HOME\` to move
it. An old \`~/.spatial-views\` is moved here on first run.
`;

export const EXAMPLE_TOOLBOX = `# yaml-language-server: $schema=${TOOLBOX_SCHEMA_URL}
# An example toolbox: change it, copy it, or delete it.
name: My toolbox
icon: lucide:briefcase
description: My own module types.
order: 200
types:
  - id: my-toolbox-service
    name: My service
    description: A service of mine.
    icon: lucide:box
    color: teal
    properties:
      - { name: owner, type: string }
`;

/**
 * First run: the home folder and its toolboxes folder, with a README and one
 * example toolbox. The example is written only when the folder is new, so a
 * person who deletes it does not get it back. Returns what it wrote.
 */
export async function ensureHome(dir: string = homeDir()): Promise<string[]> {
  const tb = join(dir, "toolboxes");
  const fresh = !(await stat(tb).catch(() => null));
  await mkdir(tb, { recursive: true });
  const wrote: string[] = [];
  const put = async (file: string, text: string) => {
    try {
      await writeFile(file, text, { encoding: "utf8", flag: "wx" });
      wrote.push(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  };
  await put(join(tb, "README.md"), TOOLBOX_README);
  if (fresh) await put(join(tb, "my-toolbox.yaml"), EXAMPLE_TOOLBOX);
  return wrote;
}

/** Migrate the old home, then make sure the folder and its toolboxes are there. Never throws. */
export async function prepareHome(env: NodeJS.ProcessEnv = process.env, log: (s: string) => void = console.error): Promise<void> {
  try {
    const m = await migrateHome(env);
    if (m.moved) log(`Spatial Views: moved ${m.from} to ${m.to}`);
    else if (m.reason === "both-exist") log(`Spatial Views: using ${m.to}; ${m.from} is still there (move what you need, then delete it)`);
    await ensureHome(homeDir(env));
  } catch (e) {
    log(`Spatial Views: could not set up ${homeDir(env)}: ${(e as Error).message}`);
  }
}

export interface ProjectEntry {
  slug: string;
  name: string;
  created: string;
}

export function projectSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "project"
  );
}

/** The active project: its data, its project.json, and the folders it may read. */
export class Workspace {
  readonly project: ProjectStore;

  constructor(
    readonly kind: "home" | "repo",
    readonly slug: string,
    readonly spatial: Spatial,
  ) {
    this.project = ProjectStore.of(spatial);
  }

  /**
   * A project in the home folder. `dir` is `<home>/projects/<slug>`: the folder
   * store keeps it there; with another store it only names the project's paths
   * (its local hand-off, `.local/`, is always on this machine).
   */
  static home(dir: string, slug: string, storage?: Storage): Workspace {
    const ref = { storage: storage ?? FolderStore.single({ dataDir: dir, slug }), project: slug };
    return new Workspace("home", slug, new Spatial(dir, { dataDir: dir, localDir: join(dir, ".local"), mode: "home", ref }));
  }

  /** A single-repo project: a repo with `.spatial/` (0.1.0, `init`). */
  static repo(root: string): Workspace {
    return new Workspace("repo", projectSlug(basename(resolve(root))), new Spatial(resolve(root)));
  }

  async info(): Promise<Project & { kind: "home" | "repo"; slug: string; dir: string }> {
    const p = await this.project.get();
    return { ...p, slug: this.slug, kind: this.kind, dir: this.spatial.dataDir };
  }

  /** The folders this project may read: its sources, plus the repo itself for a single-repo project. */
  async roots(): Promise<Root[]> {
    const sources = await this.project.roots();
    return this.kind === "repo" ? [{ id: "repo", abs: this.spatial.root }, ...sources] : sources;
  }

  async allowed(): Promise<string> {
    return describeRoots(await this.roots());
  }

  /** The View the project always opens on: root_view_id, else the System Overview, else the top View. */
  async landing(): Promise<View | null> {
    const p = await this.project.get().catch(() => null);
    return landingView(await this.spatial.views.listViews(), p?.root_view_id);
  }

  /** The View sources go on: System Overview, else the first high-level View, else a new System Overview. */
  async overview(create = true): Promise<View | null> {
    const views = await this.spatial.views.listViews();
    const hit = views.find((v) => v.id === SYSTEM_OVERVIEW.id) ?? views.find((v) => v.type === "high-level");
    if (hit || !create) return hit ?? null;
    // Drawn by the AI as sources are added: laid out until a person moves something.
    // Saved by the app, not a person: nobody has approved it yet, so the AI draws on it directly.
    return this.spatial.views.save({ ...SYSTEM_OVERVIEW, type: "high-level", auto_layout: true, modules: [], connections: [] }, { by: APP });
  }

  /** Add a source; a repo also gets a module on the System Overview. */
  async addSource(input: { path: string; kind?: Source["kind"]; id?: string; name?: string }) {
    const r = await this.project.addSource(input);
    let module: string | undefined;
    if (r.source.kind === "repo") {
      const v = (await this.overview())!;
      if (!v.modules.some((m) => m.id === r.source.id)) {
        const next = addModule(v, { id: r.source.id, name: r.source.name ?? r.source.id, description: `repo: ${r.source.path}` }).view;
        await this.spatial.views.save(await afterAiChange(next, "auto", new Set([r.source.id]), typeLayout(next, await loadTypes(this.spatial.dataDir))));
      }
      module = `${v.id}/${r.source.id}`;
    }
    return { ...r, ...(module ? { module } : {}) };
  }

  /** Take a source off the project, and its module off the System Overview. The folder is not touched. */
  async removeSource(ref: string) {
    const source = await this.project.removeSource(ref);
    const v = await this.overview(false);
    const had = v?.modules.some((m) => m.id === source.id) ?? false;
    if (v && had) await this.spatial.views.save(removeModule(v, source.id));
    return { removed: source, ...(had ? { module_removed: `${v!.id}/${source.id}` } : {}) };
  }
}

/** The projects (projects.json and projects/<slug>/ in the folder store). */
export class Home {
  readonly file: string;
  readonly storage: Storage;

  constructor(
    readonly dir: string = homeDir(),
    storage?: Storage,
  ) {
    this.file = join(dir, "projects.json");
    this.storage = storage ?? new FolderStore({ home: dir });
  }

  projectDir(slug: string): string {
    return join(this.dir, "projects", slug);
  }

  async list(): Promise<ProjectEntry[]> {
    const all = await this.storage.list<{ name?: string; created?: string }>("project", "");
    return all
      .map((p) => ({ slug: p.id, name: p.data?.name ?? p.id, created: p.data?.created ?? "" }))
      .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.slug < b.slug ? -1 : 1));
  }

  async find(ref: string): Promise<ProjectEntry> {
    const all = await this.list();
    const r = ref.trim().toLowerCase();
    const hit = all.find((p) => p.slug === r) ?? all.find((p) => p.name.toLowerCase() === r) ?? all.find((p) => p.slug === projectSlug(r));
    if (!hit) throw new NotFoundError(`no project ${ref} (have: ${all.map((p) => p.slug).join(", ") || "none; create_project"})`);
    return hit;
  }

  open(entry: ProjectEntry): Workspace {
    return Workspace.home(this.projectDir(entry.slug), entry.slug, this.storage);
  }

  /** A new project: its folder, project.json, and an empty System Overview View. */
  async create(name: string, now = new Date()): Promise<Workspace> {
    const clean = name.trim();
    if (!clean) throw new UserError("a project needs a name");
    const all = await this.list();
    const slug = projectSlug(clean);
    if (all.some((p) => p.slug === slug)) throw new UserError(`a project ${slug} already exists (use_project ${slug})`);
    const dir = this.projectDir(slug);
    const ws = Workspace.home(dir, slug, this.storage);
    if (await ws.project.exists()) throw new UserError(`${dir} already holds a project`);
    await ws.spatial.pins.write({ sources: [], pins: [] });
    await ws.overview();
    // The project itself last: once it is there it is listed, with its System Overview.
    await ws.project.create(clean, now, slug, SYSTEM_OVERVIEW.id);
    return ws;
  }
}

export interface SessionOptions {
  /** The home folder (default: SPATIAL_VIEWS_HOME or ~/SpatialViews). */
  home?: string;
  /** A single-repo project to start in (0.1.0 `init`, `--dir`). Without it, no project is active. */
  repo?: string;
  /** Start in this project (a fixed session over data someone already opened). */
  workspace?: Workspace;
  /** Where the home projects are kept (default: the folder store in `home`). */
  storage?: Storage;
}

export interface ProjectListing {
  slug: string;
  name: string;
  kind: "home" | "repo";
  active: boolean;
  created?: string;
  dir?: string;
}

/**
 * Which project is active. Everything that reads or writes project data goes
 * through `current`, which refuses until a project is picked.
 */
export class Session {
  readonly home: Home;
  private readonly repo: Workspace | null;
  private active: Workspace | null;
  private listeners = new Set<(ws: Workspace | null) => void>();

  constructor(opts: SessionOptions = {}) {
    this.home = new Home(opts.home ?? homeDir(), opts.storage);
    const given = opts.workspace ?? null;
    this.repo = given?.kind === "repo" ? given : opts.repo ? Workspace.repo(opts.repo) : null;
    this.active = given ?? this.repo;
  }

  /** A session over one project's data that someone already opened (tests, and createApiHandler(spatial)). */
  static fixed(spatial: Spatial, home?: string): Session {
    const ws =
      spatial.mode === "home"
        ? new Workspace("home", basename(spatial.root), spatial)
        : new Workspace("repo", projectSlug(basename(resolve(spatial.root))), spatial);
    return new Session({ ...(home ? { home } : {}), workspace: ws });
  }

  get hasProject(): boolean {
    return this.active !== null;
  }

  /** The active project, or the "pick a project" refusal. */
  get current(): Workspace {
    if (!this.active) throw new NoProjectError();
    return this.active;
  }

  get spatial(): Spatial {
    return this.current.spatial;
  }

  onChange(fn: (ws: Workspace | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(ws: Workspace): Workspace {
    const changed = this.active !== ws;
    this.active = ws;
    if (changed) for (const fn of this.listeners) fn(ws);
    return ws;
  }

  async list(): Promise<ProjectListing[]> {
    const out: ProjectListing[] = [];
    if (this.repo) {
      const p = await this.repo.project.get();
      out.push({ slug: this.repo.slug, name: p.name, kind: "repo", active: this.active === this.repo, dir: this.repo.spatial.root });
    }
    for (const e of await this.home.list())
      out.push({ ...e, kind: "home", active: this.active?.kind === "home" && this.active.slug === e.slug });
    return out;
  }

  async use(ref: string): Promise<Workspace> {
    if (this.repo) {
      const r = ref.trim().toLowerCase();
      const name = (await this.repo.project.get()).name.toLowerCase();
      if (r === this.repo.slug || r === name) return this.set(this.repo);
    }
    const entry = await this.home.find(ref);
    if (this.active?.kind === "home" && this.active.slug === entry.slug) return this.active;
    return this.set(this.home.open(entry));
  }

  /** Create a project in the home folder and make it the active one. */
  async create(name: string): Promise<Workspace> {
    return this.set(await this.home.create(name));
  }
}
