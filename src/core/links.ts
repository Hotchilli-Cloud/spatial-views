import { UserError } from "./errors.js";
import type { Module, View, ViewSummary } from "./schema.js";

/**
 * Module to sub-view links: pure functions shared by the canvas, the HTTP API
 * and the MCP tools. Every change returns a new View; nothing is mutated, so
 * the canvas can keep the previous View for undo.
 */

export class LinkError extends UserError {}

export type LinkState =
  | { kind: "none" }
  | { kind: "linked"; view: ViewSummary }
  | { kind: "missing"; view_id: string };

function findModule(view: View, moduleId: string): Module {
  const mod = view.modules.find((m) => m.id === moduleId);
  if (!mod) throw new LinkError(`module ${moduleId} is not in View ${view.id}`);
  return mod;
}

function withModule(view: View, moduleId: string, change: (m: Module) => Module): View {
  findModule(view, moduleId);
  return { ...view, modules: view.modules.map((m) => (m.id === moduleId ? change(m) : m)) };
}

/** Link a module to a View. Linking again changes the link. */
export function linkModule(view: View, moduleId: string, targetViewId: string): View {
  if (!targetViewId) throw new LinkError("a link needs a target View id");
  if (targetViewId === view.id) throw new LinkError("a module cannot link to its own View");
  return withModule(view, moduleId, (m) => ({ ...m, linked_view_id: targetViewId }));
}

/** Remove a module's link. Removing a link that isn't there is a no-op. */
export function unlinkModule(view: View, moduleId: string): View {
  return withModule(view, moduleId, ({ linked_view_id: _drop, ...rest }) => rest);
}

/** Is the module linked, and does its target still exist? */
export function linkState(mod: Module, views: readonly ViewSummary[]): LinkState {
  if (!mod.linked_view_id) return { kind: "none" };
  const target = views.find((v) => v.id === mod.linked_view_id);
  return target ? { kind: "linked", view: target } : { kind: "missing", view_id: mod.linked_view_id };
}

/** A file-safe id from a name, unique among `taken`. */
export function slugId(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "view";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** "+ New sub-view": an empty View named after the module, and the parent linked to it. */
export function newSubView(
  parent: View,
  moduleId: string,
  takenIds: readonly string[],
): { parent: View; child: View } {
  const mod = findModule(parent, moduleId);
  const child: View = {
    id: slugId(mod.name, [...takenIds, parent.id]),
    name: mod.name,
    type: "sub-view",
    modules: [],
    connections: [],
  };
  return { parent: linkModule(parent, moduleId, child.id), child };
}

/** Case-insensitive search for the View picker, current View left out. */
export function filterViews(
  views: readonly ViewSummary[],
  query: string,
  excludeId?: string,
): ViewSummary[] {
  const q = query.trim().toLowerCase();
  return views
    .filter((v) => v.id !== excludeId)
    .filter((v) => !q || v.name.toLowerCase().includes(q) || v.id.toLowerCase().includes(q));
}
