import type { Gap, GapState, Pin, PinsFile, Project, View, ViewSummary } from "../core/schema.js";

export interface ProjectListing {
  slug: string;
  name: string;
  kind: "home" | "repo";
  active: boolean;
}

export type ProjectInfo = Project & { slug: string; kind: "home" | "repo"; dir: string };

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

export const api = {
  /** Server-Sent Events: `view`, `gap`, `pins` and `open_view` when the project's data changes; `project` on a switch. */
  eventsUrl: "/api/events",
  projects: () => fetch("/api/projects").then((r) => json<{ projects: ProjectListing[]; active: string | null }>(r)),
  createProject: (name: string) => send("POST", "/api/projects", { name }).then((r) => json<ProjectInfo>(r)),
  useProject: (project: string) => send("POST", "/api/projects/use", { project }).then((r) => json<ProjectInfo>(r)),
  project: () => fetch("/api/project").then((r) => json<ProjectInfo>(r)),
  list: () => fetch("/api/views").then((r) => json<ViewSummary[]>(r)),
  /** The View open_view asked for, with the breadcrumb trail down to it. */
  open: () => fetch("/api/open").then((r) => json<{ view_id: string; trail: string[] }>(r)),
  trail: (viewId: string) => fetch(`/api/trail?view=${encodeURIComponent(viewId)}`).then((r) => json<string[]>(r)),
  get: (id: string) => fetch(`/api/views/${encodeURIComponent(id)}`).then((r) => json<View>(r)),
  save: (view: View) => send("PUT", `/api/views/${encodeURIComponent(view.id)}`, view).then((r) => json<View>(r)),

  gaps: () => fetch("/api/gaps").then((r) => json<Gap[]>(r)),
  createGap: (body: { title: string; intent?: string; milestone?: string; view: string; modules: string[] }) =>
    send("POST", "/api/gaps", body).then((r) => json<Gap>(r)),
  updateGap: (id: string, patch: { state?: GapState }) =>
    send("PATCH", `/api/gaps/${encodeURIComponent(id)}`, patch).then((r) => json<Gap>(r)),

  pins: () => fetch("/api/pins").then((r) => json<PinsFile>(r)),
  addPin: (pin: Pin) => send("POST", "/api/pins", pin).then((r) => json<{ added: boolean }>(r)),

  docs: () => fetch("/api/docs").then((r) => json<DocsIndex>(r)),
  doc: (path: string) => fetch(`/api/doc?path=${encodeURIComponent(path)}`).then((r) => json<DocFile>(r)),
  change: (id: string) => fetch(`/api/openspec/changes/${encodeURIComponent(id)}`).then((r) => json<ChangeDoc>(r)),
  importDocs: (path: string) =>
    send("POST", "/api/import", { path }).then((r) => json<{ source: string; docs: string[]; flowcharts: unknown[] }>(r)),
  draftView: (path: string, index: number) => send("POST", "/api/draft-view", { path, index }).then((r) => json<View>(r)),
};
