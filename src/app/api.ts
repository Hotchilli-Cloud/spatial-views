import type { Toolbox } from "../core/types.js";
import type { Version, VersionInfo } from "../core/versions.js";
import type { Approval, ApprovalStatus, Decision, Gap, GapState, Pin, PinsFile, Project, Settings, View, ViewSummary } from "../core/schema.js";

export interface ProjectListing {
  slug: string;
  name: string;
  kind: "home" | "repo";
  active: boolean;
}

export type ProjectInfo = Project & { slug: string; kind: "home" | "repo"; dir: string };

/** The draft changed since the person opened it: nothing was applied. */
export class StaleApproval extends Error {}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  return (await res.json()) as T;
}

const send = (method: string, url: string, body: unknown) =>
  fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export interface ChangeEntry {
  id: string;
  path: string;
  archived: boolean;
  archived_on?: string;
  progress: { done: number; total: number };
}

export interface DocsIndex {
  sources: string[];
  docs: { source: string; files: string[] }[];
  openspec: { specs: { capability: string; path: string }[]; changes: ChangeEntry[] } | null;
}

export interface DocFile {
  path: string;
  text: string;
  mermaid: { index: number; title?: string; flowchart: boolean }[];
}

export interface ChangeDoc extends Omit<ChangeEntry, "progress"> {
  progress: { done: number; total: number };
  proposal?: string;
  design?: string;
  tasks?: string;
  deltas: { capability: string; path: string; text: string; ops: string[] }[];
}

export interface TreeFolder {
  id: string;
  name: string;
  parent?: string;
  fixed?: boolean;
}
export interface TreeItem {
  kind: "doc" | "view";
  ref: string;
  name: string;
  folder: string;
  doc_type?: string;
  group?: string;
  /** A View's Sub Views (the Views its modules link to), and its type. */
  links?: string[];
  view_type?: string;
}
export interface ProjectTree {
  spec_format: "spatial-views" | "openspec";
  folders: TreeFolder[];
  items: TreeItem[];
  deleted: TreeItem[];
  doc_types: { id: string; name: string; description?: string; icon: string }[];
}

export interface ApprovalSummary {
  id: string;
  /** People's number for it: #12. */
  n?: number;
  title: string;
  author: string;
  created: string;
  status: ApprovalStatus;
  decided?: string;
  changes: number;
  /** How many times the AI amended the draft. */
  revisions: number;
  views: string[];
  docs: string[];
}

export type StorageKind = "folder" | "postgres";
/** Settings → Storage: the saved choice and the running backend (never the URL, only host/db). */
export interface StorageInfo {
  kind: StorageKind;
  from: "env" | "config" | "default";
  where?: string;
  url_set: boolean;
  running?: StorageKind;
}

export const api = {
  /** Server-Sent Events: `view`, `gap`, `pins`, `approval`, `settings` and `open_view` when the project's data changes; `project` on a switch. */
  eventsUrl: "/api/events",
  flags: () => fetch("/api/flags").then((r) => json<{ experimental: boolean }>(r)),
  projects: () => fetch("/api/projects").then((r) => json<{ projects: ProjectListing[]; active: string | null }>(r)),
  createProject: (name: string) => send("POST", "/api/projects", { name }).then((r) => json<ProjectInfo>(r)),
  useProject: (project: string) => send("POST", "/api/projects/use", { project }).then((r) => json<ProjectInfo>(r)),
  project: () => fetch("/api/project").then((r) => json<ProjectInfo>(r)),
  list: () => fetch("/api/views").then((r) => json<ViewSummary[]>(r)),
  /** The View the project always opens on (root_view_id, else its System Overview). */
  home: () => fetch("/api/home").then((r) => json<{ view_id: string | null }>(r)),
  /** The View open_view asked for, with the breadcrumb trail down to it. */
  open: () => fetch("/api/open").then((r) => json<{ view_id: string; trail: string[] }>(r)),
  trail: (viewId: string) => fetch(`/api/trail?view=${encodeURIComponent(viewId)}`).then((r) => json<string[]>(r)),
  get: (id: string) => fetch(`/api/views/${encodeURIComponent(id)}`).then((r) => json<View>(r)),
  save: (view: View) => send("PUT", `/api/views/${encodeURIComponent(view.id)}`, view).then((r) => json<View>(r)),
  toolbox: () => fetch("/api/toolbox").then((r) => json<Toolbox>(r)),
  openToolboxFolder: () => send("POST", "/api/toolbox/open-folder", {}).then((r) => json<{ dir: string }>(r)),
  /** A doc from a doc type's template, pinned to a module or the View. */
  newDoc: (body: { type: string; view_id: string; module_id?: string; title?: string }) =>
    send("POST", "/api/docs/new", body).then((r) => json<{ path: string; title: string; pin?: Pin }>(r)),
  /** Tidy layout: the server lays the View out (ELK) with the sizes the canvas measured; `view` + `save: false` for a draft. */
  layout: (id: string, body: { direction?: "right" | "down"; sizes?: Record<string, { w: number; h: number }>; view?: View; save?: boolean }) =>
    send("POST", `/api/views/${encodeURIComponent(id)}/layout`, body).then((r) => json<View>(r)),

  /** Versions of a View: the history (newest first), one version, name it, restore it (a new version). */
  versions: (id: string) => fetch(`/api/views/${encodeURIComponent(id)}/versions`).then((r) => json<VersionInfo[]>(r)),
  version: (id: string, n: number) => fetch(`/api/views/${encodeURIComponent(id)}/versions/${n}`).then((r) => json<Version<View>>(r)),
  nameVersion: (id: string, n: number | undefined, name: string | null) =>
    send("PUT", `/api/views/${encodeURIComponent(id)}/versions${n ? `/${n}` : ""}`, { name }).then((r) => json<VersionInfo>(r)),
  restoreVersion: (id: string, n: number) => send("POST", `/api/views/${encodeURIComponent(id)}/versions/${n}/restore`, {}).then((r) => json<View>(r)),

  gaps: () => fetch("/api/gaps").then((r) => json<Gap[]>(r)),
  createGap: (body: { title: string; intent?: string; milestone?: string; view: string; modules: string[] }) =>
    send("POST", "/api/gaps", body).then((r) => json<Gap>(r)),
  updateGap: (id: string, patch: { state?: GapState }) =>
    send("PATCH", `/api/gaps/${encodeURIComponent(id)}`, patch).then((r) => json<Gap>(r)),

  pins: () => fetch("/api/pins").then((r) => json<PinsFile>(r)),
  addPin: (pin: Pin) => send("POST", "/api/pins", pin).then((r) => json<{ added: boolean }>(r)),
  removePin: (pin: Pin) => send("POST", "/api/pins/remove", pin).then((r) => json<{ removed: number }>(r)),

  docs: () => fetch("/api/docs").then((r) => json<DocsIndex>(r)),
  doc: (path: string) => fetch(`/api/doc?path=${encodeURIComponent(path)}`).then((r) => json<DocFile>(r)),
  change: (id: string) => fetch(`/api/openspec/changes/${encodeURIComponent(id)}`).then((r) => json<ChangeDoc>(r)),
  importDocs: (path: string) =>
    send("POST", "/api/import", { path }).then((r) => json<{ source: string; docs: string[]; flowcharts: unknown[] }>(r)),
  draftView: (path: string, index: number) => send("POST", "/api/draft-view", { path, index }).then((r) => json<View>(r)),

  /** The Project panel: folders, docs and Views, deleted items, and the doc types. */
  tree: () => fetch("/api/tree").then((r) => json<ProjectTree>(r)),
  saveFolders: (folders: { id?: string; name: string; parent?: string }[]) => send("PUT", "/api/tree/folders", { folders }).then((r) => json<TreeFolder[]>(r)),
  place: (kind: "doc" | "view", ref: string, folder: string) => send("POST", "/api/tree/place", { kind, ref, folder }).then((r) => json<{ ok: true }>(r)),
  newTreeDoc: (type: string, folder?: string, title?: string) =>
    send("POST", "/api/tree/new-doc", { type, ...(folder ? { folder } : {}), ...(title ? { title } : {}) }).then((r) => json<TreeItem>(r)),
  newView: (folder: string, name?: string) => send("POST", "/api/tree/new-view", { folder, ...(name ? { name } : {}) }).then((r) => json<View>(r)),
  restore: (kind: "doc" | "view", ref: string) => send("POST", "/api/tree/restore", { kind, ref }).then((r) => json<{ ok: true }>(r)),
  projectDoc: (path: string) => fetch(`/api/project-doc?path=${encodeURIComponent(path)}`).then((r) => json<{ path: string; text: string }>(r)),
  saveDoc: (path: string, text: string) => send("PUT", `/api/doc?path=${encodeURIComponent(path)}`, { text }).then((r) => json<{ path: string }>(r)),
  deleteDoc: (path: string) => send("POST", "/api/doc/delete", { path }).then((r) => json<{ path: string }>(r)),
  renameDoc: (path: string, title: string) => send("POST", "/api/doc/rename", { path, title }).then((r) => json<{ path: string }>(r)),
  deleteView: (id: string) => send("POST", `/api/views/${encodeURIComponent(id)}/delete`, {}).then((r) => json<{ ok: true }>(r)),

  storage: () => fetch("/api/storage").then((r) => json<StorageInfo>(r)),
  saveStorage: (body: { kind: StorageKind; url?: string }) => send("PUT", "/api/storage", body).then((r) => json<StorageInfo>(r)),
  settings: () => fetch("/api/settings").then((r) => json<Settings>(r)),
  saveSettings: (patch: Partial<Settings>) => send("PUT", "/api/settings", patch).then((r) => json<Settings>(r)),
  approvals: () => fetch("/api/approvals").then((r) => json<ApprovalSummary[]>(r)),
  approval: (id: string) => fetch(`/api/approvals/${encodeURIComponent(id)}`).then((r) => json<Approval>(r)),
  decide: (id: string, change: string, decision: Decision | null) =>
    send("POST", `/api/approvals/${encodeURIComponent(id)}/changes/${encodeURIComponent(change)}`, { decision }).then((r) =>
      json<Approval>(r),
    ),
  /** Approve the head the person saw (rev: its revision count); a newer head is refused with StaleApproval. */
  approve: async (id: string, rev?: number) => {
    const r = await send("POST", `/api/approvals/${encodeURIComponent(id)}/approve`, rev === undefined ? {} : { rev });
    if (r.status === 409) {
      const body = (await r.json().catch(() => ({}))) as { error?: string; stale?: boolean };
      if (body.stale) throw new StaleApproval(body.error ?? "Updated since you opened it: reload diff");
      throw new Error(body.error ?? r.statusText);
    }
    return json<Approval>(r);
  },
  deny: (id: string) => send("POST", `/api/approvals/${encodeURIComponent(id)}/deny`, {}).then((r) => json<Approval>(r)),
};
