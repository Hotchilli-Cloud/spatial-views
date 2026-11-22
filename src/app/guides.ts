import type { Node, NodeChange } from "@xyflow/react";
import type { View } from "../core/schema.js";

/**
 * Alignment guides and the grid: while one module is dragged, its left edge,
 * centre or right edge (and top, middle or bottom) snaps to another module's
 * within a few pixels, and a guide line shows the match; on an axis with no
 * match it snaps to the grid. Several modules dragged together snap to the grid.
 */
export interface Guide {
  /** A vertical line at x, from y1 to y2; or a horizontal one at y, from x1 to x2. */
  x?: number;
  y?: number;
  from: number;
  to: number;
}

export const SNAP_PX = 6;

type Box = { x: number; y: number; w: number; h: number };
const boxOf = (n: Node): Box => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 160, h: n.measured?.height ?? n.height ?? 44 });

/** Adjust one dragged module's position change to line up with another module; returns the guides to draw. */
export function alignDrag(changes: NodeChange[], nodes: readonly Node[], grid = 10, within = SNAP_PX): { changes: NodeChange[]; guides: Guide[] } {
  const snap = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
  // The drop (dragging: false) lands where the drag showed it.
  const moving = changes.filter((c) => c.type === "position" && c.position);
  if (moving.length > 1)
    return {
      changes: changes.map((c) => (moving.includes(c) && c.type === "position" ? { ...c, position: { x: snap(c.position!.x), y: snap(c.position!.y) } } : c)),
      guides: [],
    };
  if (moving.length !== 1) return { changes, guides: [] };
  const c = moving[0] as Extract<NodeChange, { type: "position" }>;
  const me = nodes.find((n) => n.id === c.id);
  if (!me || me.type !== "module") return { changes, guides: [] };
  const others = nodes.filter((n) => n.type === "module" && n.id !== c.id && !n.selected).map(boxOf);
  const b = { ...boxOf(me), x: c.position!.x, y: c.position!.y };

  const xs = (o: Box) => [o.x, o.x + o.w / 2, o.x + o.w];
  const ys = (o: Box) => [o.y, o.y + o.h / 2, o.y + o.h];
  let best: { d: number; shift: number; at: number; o: Box } | null = null;
  let bestY: { d: number; shift: number; at: number; o: Box } | null = null;
  for (const o of others) {
    for (const [i, mine] of xs(b).entries()) {
      const theirs = xs(o)[i === 1 ? 1 : i]!; // edge to same edge, centre to centre
      for (const t of i === 1 ? [theirs] : [xs(o)[0]!, xs(o)[2]!]) {
        const d = Math.abs(t - mine);
        if (d <= within && (!best || d < best.d)) best = { d, shift: t - mine, at: t, o };
      }
    }
    for (const [i, mine] of ys(b).entries()) {
      for (const t of i === 1 ? [ys(o)[1]!] : [ys(o)[0]!, ys(o)[2]!]) {
        const d = Math.abs(t - mine);
        if (d <= within && (!bestY || d < bestY.d)) bestY = { d, shift: t - mine, at: t, o };
      }
    }
  }
  const guides: Guide[] = [];
  const pos = { ...c.position! };
  if (best) {
    pos.x += best.shift;
    guides.push({ x: best.at, from: Math.min(b.y, best.o.y) - 12, to: Math.max(b.y + b.h, best.o.y + best.o.h) + 12 });
  } else pos.x = snap(pos.x);
  if (bestY) {
    pos.y += bestY.shift;
    guides.push({ y: bestY.at, from: Math.min(pos.x, bestY.o.x) - 12, to: Math.max(pos.x + b.w, bestY.o.x + bestY.o.w) + 12 });
  } else pos.y = snap(pos.y);
  return { changes: changes.map((x) => (x === c ? { ...c, position: pos } : x)), guides };
}

export type Align = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Line the modules up on one edge or centre (sizes are the drawn ones). */
export function alignModules(view: View, ids: readonly string[], how: Align, size: (id: string) => { w: number; h: number }): View {
  const sel = view.modules.filter((m) => ids.includes(m.id));
  if (sel.length < 2) return view;
  const xs = sel.map((m) => ({ m, ...size(m.id) }));
  const left = Math.min(...xs.map((a) => a.m.x));
  const right = Math.max(...xs.map((a) => a.m.x + a.w));
  const top = Math.min(...xs.map((a) => a.m.y));
  const bottom = Math.max(...xs.map((a) => a.m.y + a.h));
  const to = new Map(
    xs.map(({ m, w, h }) => {
      const p = { x: m.x, y: m.y };
      if (how === "left") p.x = left;
      if (how === "right") p.x = right - w;
      if (how === "center") p.x = (left + right) / 2 - w / 2;
      if (how === "top") p.y = top;
      if (how === "bottom") p.y = bottom - h;
      if (how === "middle") p.y = (top + bottom) / 2 - h / 2;
      return [m.id, { x: Math.round(p.x), y: Math.round(p.y) }] as const;
    }),
  );
  return { ...view, modules: view.modules.map((m) => (to.has(m.id) ? { ...m, ...to.get(m.id)! } : m)) };
}

