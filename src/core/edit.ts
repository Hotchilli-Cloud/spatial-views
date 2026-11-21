import { UserError } from "./errors.js";
import { slugId } from "./links.js";
import type { Connection, Feature, Module, View } from "./schema.js";

/**
 * Drawing a View: pure functions shared by the MCP tools and the canvas.
 * Every change returns a new View; nothing is mutated.
 */

/** A module on this View, by id or else by name (case-insensitive). */
export function findModule(view: View, ref: string): Module {
  const byId = view.modules.find((m) => m.id === ref);
  if (byId) return byId;
  const byName = view.modules.filter((m) => m.name.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new UserError(`more than one module on ${view.id} is named "${ref}"; use the id`);
  throw new UserError(`no module "${ref}" on View ${view.id}`);
}

/** The next free grid slot, so modules added without a position don't stack. */
function nextSlot(view: View): { x: number; y: number } {
  const n = view.modules.length;
  return { x: (n % 4) * 240, y: Math.floor(n / 4) * 140 };
}

export function addModule(
  view: View,
  input: { name: string; id?: string; x?: number; y?: number; description?: string },
): { view: View; module: Module } {
  const name = input.name.trim();
  if (!name) throw new UserError("a module needs a name");
  const taken = view.modules.map((m) => m.id);
  if (input.id && taken.includes(input.id)) throw new UserError(`module id ${input.id} is taken on ${view.id}`);
  const slot = nextSlot(view);
  const module: Module = {
    id: input.id ?? slugId(name, taken),
    name,
    x: input.x ?? slot.x,
    y: input.y ?? slot.y,
    ...(input.description ? { description: input.description } : {}),
  };
  return { view: { ...view, modules: [...view.modules, module] }, module };
}

export function connect(
  view: View,
  fromRef: string,
  toRef: string,
  label?: string,
): { view: View; connection: Connection } {
  const from = findModule(view, fromRef);
  const to = findModule(view, toRef);
  const ids = new Set(view.connections.map((c) => c.id));
  let n = view.connections.length + 1;
  while (ids.has(`c${n}`)) n++;
  const connection: Connection = { id: `c${n}`, from: from.id, to: to.id, ...(label ? { label } : {}) };
  return { view: { ...view, connections: [...view.connections, connection] }, connection };
}

function withModule(view: View, ref: string, change: (m: Module) => Module): View {
  const target = findModule(view, ref);
  return { ...view, modules: view.modules.map((m) => (m.id === target.id ? change(m) : m)) };
}

export function moveModule(view: View, ref: string, x: number, y: number): View {
  return withModule(view, ref, (m) => ({ ...m, x: Math.round(x), y: Math.round(y) }));
}

export function updateModule(view: View, ref: string, patch: { name?: string; description?: string }): View {
  return withModule(view, ref, (m) => {
    const next = { ...m };
    if (patch.name !== undefined) {
      if (!patch.name.trim()) throw new UserError("a module needs a name");
      next.name = patch.name.trim();
    }
    if (patch.description !== undefined) {
      if (patch.description) next.description = patch.description;
      else delete next.description;
    }
    return next;
  });
}

/** Remove a module, its connections, and its place in any Feature. */
export function removeModule(view: View, ref: string): View {
  const target = findModule(view, ref);
  const features = view.features?.map((f) => ({ ...f, module_ids: f.module_ids.filter((id) => id !== target.id) }));
  return {
    ...view,
    modules: view.modules.filter((m) => m.id !== target.id),
    connections: view.connections.filter((c) => c.from !== target.id && c.to !== target.id),
    ...(features ? { features } : {}),
    ...(view.messages ? { messages: view.messages.filter((m) => m.from !== target.id && m.to !== target.id) } : {}),
  };
}

export function removeConnection(view: View, id: string): View {
  if (!view.connections.some((c) => c.id === id)) throw new UserError(`no connection ${id} on View ${view.id}`);
  return { ...view, connections: view.connections.filter((c) => c.id !== id) };
}

/** Add a source file to a module (repo-relative); adding it again is a no-op. */
export function addFilePointer(view: View, ref: string, path: string): View {
  return withModule(view, ref, (m) => (m.files?.includes(path) ? m : { ...m, files: [...(m.files ?? []), path] }));
}

/** A Feature from selected modules (the lasso). */
export function addFeature(view: View, name: string, moduleRefs: readonly string[]): { view: View; feature: Feature } {
  if (!name.trim()) throw new UserError("a Feature needs a name");
  if (moduleRefs.length === 0) throw new UserError("select at least one module");
  const module_ids = [...new Set(moduleRefs.map((r) => findModule(view, r).id))];
  const taken = (view.features ?? []).map((f) => f.id);
  const feature: Feature = { id: slugId(name, taken), name: name.trim(), module_ids };
  return { view: { ...view, features: [...(view.features ?? []), feature] }, feature };
}
