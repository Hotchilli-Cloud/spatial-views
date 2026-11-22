/**
 * Where the app is, as a hash route: #/view/<id> for a View, #/view/<id>/doc/<path> for a Doc open over it.
 * Every View and Doc open pushes one, so browser back and forward walk them. The full place
 * (the breadcrumb trail, the Doc) rides in history.state; the hash is what survives a copy and paste.
 */
export type OpenDoc = { path: string; name: string };

export interface NavState {
  sv: 1;
  /** Position in this tab's history (0 is where the app was opened). */
  idx: number;
  trail: string[];
  doc: OpenDoc | null;
  /** The entry before this one is the same View without the Doc, so "Back to the View" is a history step. */
  overView?: boolean;
}

export type Parsed = { view: string; doc?: string } | { doc: string } | { trail: string[] } | null;

const enc = encodeURIComponent;

export function parseHash(hash: string): Parsed {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return null;
  if (parts.length === 2 && parts[0] === "view") return { view: parts[1]! };
  if (parts.length >= 4 && parts[0] === "view" && parts[2] === "doc") return { view: parts[1]!, doc: parts.slice(3).join("/") };
  // The old Doc form, without its View.
  if (parts.length >= 2 && parts[0] === "doc") return { doc: parts.slice(1).join("/") };
  // The old form: the whole trail (#/high-level/auth-service).
  return { trail: parts };
}

export function routeHash(trail: string[], doc: OpenDoc | null): string {
  const id = trail[trail.length - 1];
  if (doc) return id ? `#/view/${enc(id)}/doc/${enc(doc.path)}` : `#/doc/${enc(doc.path)}`;
  return id ? `#/view/${enc(id)}` : "#/";
}

export const isNavState = (s: unknown): s is NavState => !!s && typeof s === "object" && (s as NavState).sv === 1;

/** A Doc's name from its path, when nothing better is known (a pasted #/doc/ link). */
export const docName = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");

/**
 * The View a project opens on: the server's root View (project.json root_view_id, else its System
 * Overview), else system-overview, else a high-level View, else the first. Never the newest View.
 */
export function homeOf<T extends { id: string; type?: string }>(views: T[], rootId?: string | null): T | undefined {
  return (rootId ? views.find((v) => v.id === rootId) : undefined) ?? views.find((v) => v.id === "system-overview") ?? views.find((v) => v.type === "high-level") ?? views[0];
}

/** The server's root View id for the active project (null if it cannot say). */
export const fetchHome = (get: () => Promise<{ view_id: string | null }>) => get().then((h) => h.view_id, () => null);

/** Back and forward keys: Alt+Left / Alt+Right, and Backspace outside a text field. */
export function navKey(e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): "back" | "forward" | null {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (e.altKey && e.key === "ArrowLeft") return "back";
  if (e.altKey && e.key === "ArrowRight") return "forward";
  if (!e.altKey && e.key === "Backspace") return "back";
  return null;
}
