import { findModule } from "./edit.js";
import { UserError } from "./errors.js";
import { slugId } from "./links.js";
import type { Connection, Lane, Message, MessageKind, View } from "./schema.js";

/**
 * Swim lanes and sequence Views (PRD §9.3): pure functions shared by the MCP
 * tools and the canvas. Every change returns a new View.
 */

/** Each lane is a fixed-height horizontal band, top to bottom in `lanes` order. */
export const LANE_HEIGHT = 200;
/** Where a module dropped into a lane sits, from the band's top. */
export const LANE_INSET = 70;

export interface Band {
  lane: Lane;
  y: number;
  height: number;
}

export function laneBands(view: View): Band[] {
  return (view.lanes ?? []).map((lane, i) => ({ lane, y: i * LANE_HEIGHT, height: LANE_HEIGHT }));
}

/** The lane whose band holds y, if any. */
export function laneAt(view: View, y: number): Lane | undefined {
  return laneBands(view).find((b) => y >= b.y && y < b.y + b.height)?.lane;
}

/** A lane on this View by id or label (case-insensitive). */
export function findLane(view: View, ref: string): Lane {
  const lanes = view.lanes ?? [];
  const hit = lanes.find((l) => l.id === ref) ?? lanes.find((l) => l.label.toLowerCase() === ref.toLowerCase());
  if (!hit) throw new UserError(`no lane "${ref}" on View ${view.id} (lanes: ${lanes.map((l) => l.label).join(", ") || "none"})`);
  return hit;
}

/**
 * Set a View's lanes (top to bottom). Lanes may be given as labels or
 * {id, label}. A module whose lane is gone loses its lane; an empty list
 * removes lanes from the View.
 */
export function setLanes(view: View, input: readonly (string | { id?: string; label: string })[]): View {
  const lanes: Lane[] = [];
  for (const l of input) {
    const label = (typeof l === "string" ? l : l.label).trim();
    if (!label) throw new UserError("a lane needs a label");
    const id = (typeof l === "string" ? undefined : l.id) ?? slugId(label, lanes.map((x) => x.id));
    if (lanes.some((x) => x.id === id)) throw new UserError(`lane id ${id} is used twice`);
    lanes.push({ id, label });
  }
  const ids = new Set(lanes.map((l) => l.id));
  const modules = view.modules.map((m) => {
    if (!m.lane || ids.has(m.lane)) return m;
    const { lane: _gone, ...rest } = m;
    return rest;
  });
  const next: View = { ...view, modules };
  if (lanes.length) next.lanes = lanes;
  else delete next.lanes;
  return next;
}

/**
 * Put a module in a lane (or take it out with `null`). On a flow View the
 * module moves into the lane's band if it is outside it, so the picture matches.
 */
export function assignLane(view: View, moduleRef: string, laneRef: string | null): View {
  const m = findModule(view, moduleRef);
  const lane = laneRef === null ? null : findLane(view, laneRef);
  const band = lane ? laneBands(view).find((b) => b.lane.id === lane.id) : undefined;
  return {
    ...view,
    modules: view.modules.map((x) => {
      if (x.id !== m.id) return x;
      if (!lane) {
        const { lane: _gone, ...rest } = x;
        return rest;
      }
      const inside = band && x.y >= band.y && x.y < band.y + band.height - 40;
      return { ...x, lane: lane.id, ...(band && !inside && view.kind !== "sequence" ? { y: band.y + LANE_INSET } : {}) };
    }),
  };
}

/** A connection between modules in two different lanes: a dependency of one lane on another. */
export function isCrossLane(view: View, c: Pick<Connection, "from" | "to">): boolean {
  const lane = (id: string) => view.modules.find((m) => m.id === id)?.lane;
  const a = lane(c.from);
  const b = lane(c.to);
  return !!a && !!b && a !== b;
}

// ---- Sequence Views ---------------------------------------------------------

export function isSequence(view: View): boolean {
  return view.kind === "sequence";
}

/** Add a message to a sequence View, at the end or at a 1-based position. */
export function addMessage(
  view: View,
  input: { from: string; to: string; text: string; kind?: MessageKind; at?: number },
): { view: View; message: Message } {
  if (!isSequence(view)) throw new UserError(`View ${view.id} is not a sequence View (create it with kind: sequence)`);
  const from = findModule(view, input.from);
  const to = findModule(view, input.to);
  const list = view.messages ?? [];
  const ids = new Set(list.map((x) => x.id));
  let n = list.length + 1;
  while (ids.has(`m${n}`)) n++;
  const message: Message = { id: `m${n}`, from: from.id, to: to.id, text: input.text.trim(), ...(input.kind ? { kind: input.kind } : {}) };
  const at = input.at === undefined ? list.length : Math.min(Math.max(1, Math.round(input.at)), list.length + 1) - 1;
  return { view: { ...view, messages: [...list.slice(0, at), message, ...list.slice(at)] }, message };
}

export function removeMessage(view: View, id: string): View {
  if (!(view.messages ?? []).some((m) => m.id === id)) throw new UserError(`no message ${id} on View ${view.id}`);
  return { ...view, messages: view.messages!.filter((m) => m.id !== id) };
}

/** Removing a participant takes its messages too. */
export function dropMessagesOf(view: View, moduleId: string): View {
  if (!view.messages) return view;
  return { ...view, messages: view.messages.filter((m) => m.from !== moduleId && m.to !== moduleId) };
}

/** Where things go on the canvas for a sequence View. */
export const SEQ = { colWidth: 220, headY: 0, firstRow: 110, rowHeight: 56 } as const;

export interface SequenceLayout {
  participants: { id: string; x: number }[];
  rows: { message: Message; index: number; y: number; fromX: number; toX: number }[];
  /** The bottom of the lifelines. */
  height: number;
}

export function sequenceLayout(view: View): SequenceLayout {
  const xs = new Map(view.modules.map((m, i) => [m.id, i * SEQ.colWidth]));
  const rows = (view.messages ?? [])
    .filter((m) => xs.has(m.from) && xs.has(m.to))
    .map((message, index) => ({
      message,
      index,
      y: SEQ.firstRow + index * SEQ.rowHeight,
      fromX: xs.get(message.from)!,
      toX: xs.get(message.to)!,
    }));
  return {
    participants: view.modules.map((m) => ({ id: m.id, x: xs.get(m.id)! })),
    rows,
    height: SEQ.firstRow + Math.max(1, rows.length) * SEQ.rowHeight,
  };
}
