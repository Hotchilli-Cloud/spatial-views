import { readSettings, writeSettings } from "./approvals.js";
import { fillTemplate, findDocType, loadDocTypes, slugOf, type DocType } from "./doctypes.js";
import { UserError } from "./errors.js";
import { withTitle } from "./heading.js";
import { createChange, findChange } from "./openspec.js";
import type { Settings, View } from "./schema.js";
import { NotFoundError, type Spatial } from "./storage.js";

/**
 * The Project panel: the project's docs and Views (diagrams) in folders. The
 * folders and where each item was put are the project's settings (`tree`); an
 * item nobody placed goes in its default folder: PRDs, MDDs and Gaps (specs/)
 * and OpenSpec files in Specs, other docs in Docs, sequence Views in Logic and
 * the rest in Diagrams.
 */
export interface TreeFolder {
  id: string;
  name: string;
  /** The folder it sits in (none, or one no longer listed: at the top). */
  parent?: string;
  /** OpenSpec's Specs and Changes: they follow openspec/, so they can't be renamed, dropped or added to by hand. */
  fixed?: boolean;
}

export interface TreeItem {
  kind: "doc" | "view";
  /** A doc's path, or a View's id. */
  ref: string;
  name: string;
  folder: string;
  /** A doc's type (prd, mdd, gap...), from the folder it is in. */
  doc_type?: string;
  /** OpenSpec: the change a file belongs to (its proposal, tasks, design and delta specs are listed under it). */
  group?: string;
  /** A View's Sub Views: the Views its modules link to (the Diagrams panel's tree). */
  links?: string[];
  /** A View's type (high-level, sub-view...). */
  view_type?: string;
}

export type SpecFormat = Settings["spec_format"];

export interface ProjectTree {
  spec_format: SpecFormat;
  folders: TreeFolder[];
  items: TreeItem[];
  /** Deleted docs and Views: restorable from their versions. */
  deleted: TreeItem[];
  doc_types: Pick<DocType, "id" | "name" | "description" | "icon">[];
}

export const DEFAULT_FOLDERS: readonly TreeFolder[] = [
  { id: "specs", name: "Specs" },
  { id: "docs", name: "Docs" },
  { id: "diagrams", name: "Diagrams" },
  { id: "logic", name: "Logic" },
  { id: "software", name: "Software" },
  { id: "cloud", name: "Cloud" },
];

/** In the OpenSpec format, the Project panel's first two folders: openspec/specs and openspec/changes. */
export const OPENSPEC_FOLDERS: readonly TreeFolder[] = [
  { id: "openspec-specs", name: "Specs", fixed: true },
  { id: "openspec-changes", name: "Changes", fixed: true },
];
const isFixed = (id: string) => OPENSPEC_FOLDERS.some((f) => f.id === id);

/** The OpenSpec format's one doc type: a change (proposal, tasks and a delta spec). */
export const CHANGE_TYPE = { id: "change", name: "Change", description: "An OpenSpec change: proposal, tasks and a delta spec.", icon: "git-pull-request" };

/** Where an openspec/ file goes in the OpenSpec format, and what it is called (null: not a spec or a change file). */
export function openspecPlace(path: string): Pick<TreeItem, "folder" | "name" | "group"> | null {
  const spec = /^openspec\/specs\/([^/]+)\/spec\.md$/.exec(path);
  if (spec) return { folder: "openspec-specs", name: spec[1]! };
  const ch = /^openspec\/changes\/(?!archive\/)([^/]+)\/(.+)\.md$/.exec(path);
  if (!ch) return null;
  const file = ch[2]!;
  const delta = /^specs\/([^/]+)\/spec$/.exec(file);
  return { folder: "openspec-changes", group: ch[1]!, name: delta ? `spec: ${delta[1]}` : file };
}

export const itemKey = (kind: "doc" | "view", ref: string) => `${kind}:${ref}`;

const foldersOf = (s: Settings): TreeFolder[] => (s.tree?.folders?.length ? s.tree.folders : [...DEFAULT_FOLDERS]);

/** A doc's title: its first `# heading`, else its file name. */
export function docTitle(path: string, text: string | null): string {
  const h = text ? /^#\s+(.+?)\s*#*\s*$/m.exec(text) : null;
  return h?.[1]?.trim() || path.split("/").pop()!.replace(/\.md$/i, "");
}

/** The doc type whose folder a path is in (the deepest match). */
export function docTypeOf(path: string, types: readonly DocType[]): DocType | undefined {
  return [...types].sort((a, b) => b.folder.length - a.folder.length).find((t) => path.startsWith(`${t.folder}/`) && t.id !== "plain");
}

function defaultFolder(item: Omit<TreeItem, "folder">, view: View | undefined, folders: readonly TreeFolder[]): string {
  const has = (id: string) => folders.some((f) => f.id === id);
  const pick = (...ids: string[]) => ids.find(has) ?? folders[0]?.id ?? "docs";
  if (item.kind === "view") return view?.kind === "sequence" ? pick("logic", "diagrams") : pick("diagrams");
  if (item.doc_type || item.ref.startsWith("specs/") || item.ref.startsWith("openspec/specs/") || item.ref.startsWith("openspec/changes/")) return pick("specs", "docs");
  return pick("docs");
}

/** Docs the Project panel lists: the project's own .md files (not its reports). */
const listed = (path: string) => !path.startsWith("reports/") && !path.startsWith(".spatial/");

/** Is a doc one the project's spec format lists? OpenSpec specs and changes only in OpenSpec; PRDs, MDDs and Gaps only in Spatial Views Spec. */
export function inFormat(path: string, format: SpecFormat, types: readonly DocType[]): boolean {
  const openspec = /^openspec\/(specs|changes)\//.test(path);
  if (format === "openspec") return openspec || !["prd", "mdd", "gap"].includes(docTypeOf(path, types)?.id ?? "");
  return !openspec;
}

export async function projectTree(spatial: Spatial): Promise<ProjectTree> {
  const settings = await readSettings(spatial);
  const format = settings.spec_format;
  const own = foldersOf(settings);
  // OpenSpec: its Specs and Changes come first and replace the Specs folder.
  const folders = format === "openspec" ? [...OPENSPEC_FOLDERS, ...own.filter((f) => f.id !== "specs")] : own;
  const place = settings.tree?.place ?? {};
  const types = await loadDocTypes(spatial.dataDir);
  const where = (item: Omit<TreeItem, "folder">, view?: View): string => {
    const f = place[itemKey(item.kind, item.ref)];
    return f && folders.some((x) => x.id === f) ? f : defaultFolder(item, view, folders);
  };

  const items: TreeItem[] = [];
  const docs = (await spatial.storage.listIds("doc", spatial.ref.project)).filter(listed);
  for (const path of docs) {
    // The spec format filters the specs: Spatial Views Spec lists PRDs, MDDs and Gaps, OpenSpec its Specs and Changes.
    if (!inFormat(path, format, types)) continue;
    // OpenSpec files: specs by capability, a change's files under the change; archived changes are left out.
    if (path.startsWith("openspec/changes/archive/")) continue;
    const at = path.startsWith("openspec/") ? openspecPlace(path) : null;
    if (at && format === "openspec") {
      items.push({ kind: "doc", ref: path, ...at });
      continue;
    }
    if (at) {
      const base = { kind: "doc" as const, ref: path, name: at.name, ...(at.group ? { group: at.group } : {}) };
      items.push({ ...base, folder: where(base) });
      continue;
    }
    // OpenSpec: PRDs, MDDs and Gap docs are plain docs there.
    const t = format === "openspec" ? undefined : docTypeOf(path, types);
    const base = { kind: "doc" as const, ref: path, name: docTitle(path, await spatial.docs.liveRead(path).catch(() => null)), ...(t ? { doc_type: t.id } : {}) };
    items.push({ ...base, folder: where(base) });
  }
  const views = await spatial.views.listViews();
  for (const v of views) {
    const links = [...new Set(v.modules.flatMap((m) => (m.linked_view_id && m.linked_view_id !== v.id ? [m.linked_view_id] : [])))];
    const base = { kind: "view" as const, ref: v.id, name: v.name, view_type: v.type, ...(links.length ? { links } : {}) };
    items.push({ ...base, folder: where(base, v) });
  }

  // Deleted: has versions, isn't live.
  const deleted: TreeItem[] = [];
  const liveDocs = new Set(docs);
  for (const path of await spatial.docs.history.objects()) {
    if (liveDocs.has(path) || !listed(path) || !inFormat(path, format, types)) continue;
    const last = await spatial.docs.history.latest(path);
    const base = { kind: "doc" as const, ref: path, name: docTitle(path, last?.data ?? null) };
    deleted.push({ ...base, folder: where(base) });
  }
  const liveViews = new Set(views.map((v) => v.id));
  for (const id of await spatial.views.versions.objects()) {
    if (liveViews.has(id)) continue;
    const last = await spatial.views.versions.latest(id);
    const base = { kind: "view" as const, ref: id, name: last?.data.name ?? id };
    deleted.push({ ...base, folder: where(base, last?.data) });
  }

  // A change's files stay together under it.
  const byName = (a: TreeItem, b: TreeItem) => (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name);
  return {
    spec_format: format,
    folders,
    items: items.sort(byName),
    deleted: deleted.sort(byName),
    doc_types: format === "openspec" ? [CHANGE_TYPE] : types.map(({ id, name, description, icon }) => ({ id, name, icon, ...(description ? { description } : {}) })),
  };
}

/** Add or rename folders (the whole list, in order). A folder that still holds items can't be dropped. */
export async function saveFolders(spatial: Spatial, all: TreeFolder[]): Promise<TreeFolder[]> {
  // OpenSpec's Specs and Changes are not the project's own folders.
  const next = all.filter((f) => !isFixed(f.id));
  const ids = new Set<string>();
  for (const f of next) {
    if (!f.name.trim()) throw new UserError("a folder needs a name");
    if (ids.has(f.id)) throw new UserError(`two folders with the id ${f.id}`);
    ids.add(f.id);
  }
  const byId = new Map(next.map((f) => [f.id, f]));
  for (const f of next) {
    if (!f.parent) continue;
    if (isFixed(f.parent)) throw new UserError("Specs and Changes follow openspec/: they can't hold folders");
    if (!byId.has(f.parent)) throw new UserError(`${f.name} is in a folder that isn't there: ${f.parent}`);
    // Never inside itself, however deep.
    for (let at: string | undefined = f.parent, n = 0; at; at = byId.get(at)?.parent, n++)
      if (at === f.id || n > next.length) throw new UserError(`${f.name} can't go inside itself`);
  }
  const tree = await projectTree(spatial);
  const dropped = tree.folders.filter((f) => !f.fixed && !ids.has(f.id));
  for (const f of dropped)
    if (tree.items.some((i) => i.folder === f.id)) throw new UserError(`${f.name} isn't empty: move or delete what's in it first`);
  const s = await readSettings(spatial);
  const folders = next.map((f) => ({ id: f.id, name: f.name.trim(), ...(f.parent ? { parent: f.parent } : {}) }));
  await writeSettings(spatial, { tree: { ...s.tree, folders } });
  return folders;
}

/** A new folder's id from its name (unique among the folders). */
export function folderId(name: string, folders: readonly TreeFolder[]): string {
  const base = slugOf(name);
  let id = base;
  for (let n = 2; folders.some((f) => f.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Put an item in a folder. */
export async function placeItem(spatial: Spatial, kind: "doc" | "view", ref: string, folder: string): Promise<void> {
  const s = await readSettings(spatial);
  if (isFixed(folder)) throw new UserError("Specs and Changes follow openspec/: add a change instead");
  if (!foldersOf(s).some((f) => f.id === folder)) throw new NotFoundError(`no folder ${folder}`);
  await writeSettings(spatial, { tree: { ...s.tree, place: { ...(s.tree?.place ?? {}), [itemKey(kind, ref)]: folder } } });
}

/** A path not taken yet: `<base>.md`, else `<base>-2.md`, `-3`... */
async function freePath(spatial: Spatial, base: string): Promise<string> {
  let rel = `${base}.md`;
  for (let n = 2; (await spatial.docs.liveRead(rel)) !== null; n++) rel = `${base}-${n}.md`;
  return rel;
}

/** A new doc from a doc type's template, in the type's folder; optionally placed in a Project folder. */
export async function newDoc(spatial: Spatial, input: { type: string; title?: string; folder?: string }): Promise<TreeItem> {
  if (input.type === CHANGE_TYPE.id || (await readSettings(spatial)).spec_format === "openspec") return newChange(spatial, input.title);
  const type = findDocType(await loadDocTypes(spatial.dataDir), input.type);
  const title = input.title?.trim() || type.title;
  const path = await freePath(spatial, `${type.folder}/${slugOf(title)}`);
  const text = fillTemplate(type.template, { title });
  await spatial.docs.write(path, text.endsWith("\n") ? text : `${text}\n`);
  if (input.folder) await placeItem(spatial, "doc", path, input.folder);
  return { kind: "doc", ref: path, name: title, folder: input.folder ?? "", ...(type.id !== "plain" ? { doc_type: type.id } : {}) };
}

/**
 * A new OpenSpec change, in the layout OpenSpec's own commands read:
 * openspec/changes/<id>/proposal.md, tasks.md and specs/<id>/spec.md (a delta
 * spec with an ADDED requirement to fill in). Returns its proposal.
 */
export async function newChange(spatial: Spatial, title?: string): Promise<TreeItem> {
  const name = title?.trim() || "New change";
  const base = slugOf(name);
  let id = base;
  for (let n = 2; (await findChange(spatial.root, id)) || (await spatial.docs.liveRead(`openspec/changes/${id}/proposal.md`)) !== null; n++) id = `${base}-${n}`;
  const write = (rel: string, text: string) => spatial.docs.write(rel, text);
  const rel = await createChange(spatial.root, { id, title: name, intent: "", view: "", modules: [] }, write);
  await write(
    `${rel}/specs/${id}/spec.md`,
    `## ADDED Requirements\n\n### Requirement: ${name}\nThe system SHALL ...\n\n#### Scenario: ...\n- **WHEN** ...\n- **THEN** ...\n`,
  );
  return { kind: "doc", ref: `${rel}/proposal.md`, name: "proposal", folder: "openspec-changes", group: id };
}

/** A new, empty flow View (a diagram); optionally placed in a Project folder. */
export async function newView(spatial: Spatial, input: { name?: string; folder?: string }): Promise<View> {
  const name = input.name?.trim() || "New diagram";
  const base = slugOf(name);
  let id = base;
  for (let n = 2; await spatial.views.has(id); n++) id = `${base}-${n}`;
  const view = await spatial.views.save({ id, name, type: "sub-view", modules: [], connections: [] } as View, { note: "created" });
  if (input.folder) await placeItem(spatial, "view", id, input.folder);
  return view;
}

/** Rename a doc: its first `# heading` (added when it has none). The path stays, so pins still hold. */
export async function renameDoc(spatial: Spatial, path: string, title: string): Promise<string> {
  const name = title.trim();
  if (!name) throw new UserError("a doc needs a name");
  const text = await spatial.docs.liveRead(path);
  if (text === null) throw new NotFoundError(`no doc ${path}`);
  return spatial.docs.write(path, withTitle(text, name));
}

/** Restore a deleted doc or View from its newest version. */
export async function restoreItem(spatial: Spatial, kind: "doc" | "view", ref: string): Promise<void> {
  const versions = kind === "doc" ? spatial.docs.history : spatial.views.versions;
  const last = await versions.latest(kind === "doc" ? spatial.docs.rel(ref) : ref);
  if (!last) throw new NotFoundError(`no versions of ${ref}`);
  if (kind === "doc") await spatial.docs.restore(ref, last.n);
  else await spatial.views.restore(ref, last.n);
}
