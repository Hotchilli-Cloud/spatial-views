import type { Pin, View, ViewSummary } from "../core/schema.js";

/**
 * A View's summary, as the server lists it (core/schema's summarize). Here so the canvas bundle does not
 * pull in core/schema, which reads the toolboxes from disk.
 */
export function summaryOf(view: View): ViewSummary {
  const s: ViewSummary = { id: view.id, name: view.name, type: view.type, modules: view.modules.length };
  if (view.draft) s.draft = true;
  if (view.kind === "sequence") s.kind = "sequence";
  return s;
}

/** A pin a person added or removed, kept with the draft until Save. */
export interface PinOp {
  pin: Pin;
  add: boolean;
}

/**
 * The save model for human edits: what a person does on the canvas or in Properties stays here, a local draft,
 * until they click Save. AI changes (MCP) save at once; one landing on a View with a draft open is held as
 * `remote`, never merged.
 */
export interface Draft {
  /** The View as the store has it. */
  saved: View;
  /** The View on screen: `saved` plus the person's edits. */
  view: View;
  /** Sub Views made from this View's modules, saved with it. */
  children: View[];
  /** Pins added or removed in Properties, saved with it. */
  pins: PinOp[];
  /** The View as the AI changed it while the draft was open: reload it or save over it. */
  remote: View | null;
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const openDraft = (saved: View): Draft => ({ saved, view: saved, children: [], pins: [], remote: null });

export const isDirty = (d: Draft | null): boolean =>
  !!d && (!same(d.view, d.saved) || d.children.length > 0 || d.pins.length > 0);

export const edit = (d: Draft, view: View): Draft => ({ ...d, view });

export const addChild = (d: Draft, child: View): Draft => ({ ...d, children: [...d.children.filter((c) => c.id !== child.id), child] });

/** One pin, whatever its kind: the same path on the same thing. */
const key = (p: Pin) => JSON.stringify(Object.entries(p).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Add or remove a pin in the draft. Undoing an op that is still unsaved just drops it. */
export function pinOp(d: Draft, op: PinOp): Draft {
  const i = d.pins.findIndex((x) => key(x.pin) === key(op.pin) && x.add !== op.add);
  if (i >= 0) return { ...d, pins: d.pins.filter((_, j) => j !== i) };
  return { ...d, pins: [...d.pins, op] };
}

/** The pins to show: the store's, with the draft's ops on top. */
export function pinsWith(stored: Pin[], ops: PinOp[]): Pin[] {
  let out = stored;
  for (const op of ops) {
    out = op.add ? (out.some((p) => key(p) === key(op.pin)) ? out : [...out, op.pin]) : out.filter((p) => key(p) !== key(op.pin));
  }
  return out;
}

/**
 * The store has a new copy of the open View (the AI, another tab, our own save coming back).
 * No draft: show it. With a draft: hold it as `remote`, unless it is what we have already.
 */
export function arrived(d: Draft, fresh: View): Draft {
  if (fresh.id !== d.saved.id) return d;
  if (same(fresh, d.saved)) return d.remote ? { ...d, remote: null } : d;
  if (!isDirty(d)) return openDraft(fresh);
  if (same(fresh, d.view)) return { ...d, saved: fresh, remote: null };
  return { ...d, remote: fresh };
}

/** Don't save / Discard: the draft goes, nothing reaches the store. With an AI change waiting, show that. */
export const discard = (d: Draft): Draft => openDraft(d.remote ?? d.saved);
