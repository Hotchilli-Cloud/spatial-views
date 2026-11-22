import { createRequire } from "node:module";
import type { ELK as ElkApi, ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api.js";
import { labelSize, routeAll, type Rect, type XY } from "./route.js";
import type { Module, View } from "./schema.js";

/**
 * Auto-layout: a layered layout (left to right, or top down) with ELK, run on
 * the server (Node) only. elkjs (EPL-2.0) is a separate npm dependency loaded
 * from node_modules; it is never bundled into the MIT canvas (see vite.config.ts).
 *
 * The positions are the human's once they have moved anything: `auto_layout`
 * on a View says its positions are still the layout's. The AI re-lays out a
 * View like that freely; on any other View it only places the modules it adds,
 * and moves nothing a person placed. "Tidy layout" (a person asking) lays out
 * everything.
 */

export type Direction = "right" | "down";

export interface LayoutOptions {
  direction?: Direction;
  /** Measured module sizes from the canvas; others are estimated from the name. */
  sizes?: ReadonlyMap<string, { w: number; h: number }> | Record<string, { w: number; h: number }>;
}

/** The size a module is drawn at: its type's size, wider for a long name (14px text, padding, the icon). */
export function moduleSize(m: Pick<Module, "name">, type?: { size: { w: number; h: number } }): { w: number; h: number } {
  const text = Math.round(m.name.length * 8.4 + (type ? 72 : 44));
  return { w: Math.max(type?.size.w ?? 140, text), h: type?.size.h ?? 44 };
}

/** Each module's size from its type, for the layout. */
export function typeSizes(view: View, types: readonly { id: string; size: { w: number; h: number } }[]): Map<string, { w: number; h: number }> {
  const byId = new Map(types.map((t) => [t.id, t]));
  return new Map(view.modules.map((m) => [m.id, moduleSize(m, m.type ? byId.get(m.type) : undefined)]));
}

const sizeOf = (opts: LayoutOptions, m: Module) => {
  const s = opts.sizes instanceof Map ? opts.sizes.get(m.id) : (opts.sizes as Record<string, { w: number; h: number }> | undefined)?.[m.id];
  return s ?? moduleSize(m);
};

const GRID = 10;
const snap = (v: number) => Math.round(v / GRID) * GRID;

// elkjs is CommonJS; load it from node_modules as it ships (never bundled).
const require = createRequire(import.meta.url);
let elk: ElkApi | null = null;
const newElk = (): ElkApi => {
  const Ctor = require("elkjs/lib/elk.bundled.js") as new () => ElkApi;
  return new Ctor();
};

/** ELK's layered layout of the modules and connections: top-left positions, and bend points per connection. */
async function elkLayout(view: View, opts: LayoutOptions): Promise<{ pos: Map<string, XY>; bends: Map<string, XY[]> }> {
  elk ??= newElk();
  const ids = new Set(view.modules.map((m) => m.id));
  const siblings = siblingEdges(view);
  const longest = Math.max(0, ...view.connections.filter((c) => !siblings.has(c.id) && c.label).map((c) => labelSize(c.label!).w));
  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": opts.direction === "down" ? "DOWN" : "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      // More room in a column when a labelled connection runs between two modules in it.
      "elk.spacing.nodeNode": view.connections.some((c) => siblings.has(c.id) && c.label) ? "80" : "60",
      // Room between layers for the longest label, so a label never sits on a module.
      "elk.layered.spacing.nodeNodeBetweenLayers": String(Math.min(220, Math.max(90, longest + 50))),
      "elk.spacing.edgeNode": "25",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.edgeNodeBetweenLayers": "25",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.separateConnectedComponents": "true",
      "elk.spacing.componentComponent": "70",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
    },
    children: view.modules.map((m) => {
      const s = sizeOf(opts, m);
      return { id: m.id, width: s.w, height: s.h };
    }),
    edges: view.connections
      .filter((c) => ids.has(c.from) && ids.has(c.to) && c.from !== c.to)
      .filter((c) => !siblings.has(c.id))
      .map((c) => ({ id: c.id, sources: [c.from], targets: [c.to] })),
  };
  const out = await elk.layout(graph);
  const pos = new Map<string, XY>();
  for (const n of out.children ?? []) pos.set(n.id, { x: snap(n.x ?? 0), y: snap(n.y ?? 0) });
  const bends = new Map<string, XY[]>();
  for (const e of (out.edges ?? []) as ElkExtendedEdge[]) {
    const pts = (e.sections ?? []).flatMap((s) => s.bendPoints ?? []);
    if (pts.length) bends.set(e.id, pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
  }
  return { pos, bends };
}

/**
 * Connections between two modules that share a caller (API calls both
 * Products and Pricing, and Products tells Pricing): the layout keeps the two
 * side by side in one column, as people draw it, rather than pushing one a
 * layer further. These connections are left out of the layering and routed
 * between the two.
 */
export function siblingEdges(view: View): Set<string> {
  const into = new Map<string, Set<string>>();
  for (const c of view.connections) {
    if (c.from === c.to) continue;
    into.set(c.to, (into.get(c.to) ?? new Set()).add(c.from));
  }
  const out = new Set<string>();
  for (const c of view.connections) {
    const a = into.get(c.from);
    const b = into.get(c.to);
    if (!a || !b || c.from === c.to) continue;
    if ([...a].some((p) => p !== c.to && b.has(p))) out.add(c.id);
  }
  return out;
}

/** Does any segment of a path cross a module other than its two ends? */
function crossesModule(points: readonly XY[], rects: ReadonlyMap<string, Rect>, from: string, to: string): boolean {
  for (const [id, r] of rects) {
    if (id === from || id === to) continue;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const x1 = Math.min(a.x, b.x);
      const x2 = Math.max(a.x, b.x);
      const y1 = Math.min(a.y, b.y);
      const y2 = Math.max(a.y, b.y);
      if (x2 > r.x + 1 && x1 < r.x + r.w - 1 && y2 > r.y + 1 && y1 < r.y + r.h - 1) return true;
    }
  }
  return false;
}

const rectsOf = (view: View, opts: LayoutOptions) =>
  new Map(view.modules.map((m) => [m.id, { x: m.x, y: m.y, ...sizeOf(opts, m) }] as const));

/**
 * The bends a laid-out connection keeps: none when the plain route is clean;
 * ELK's bends, lined up with the route's ports, when the plain route would cross a module.
 */
function keepBends(view: View, opts: LayoutOptions, elkBends: Map<string, XY[]>, direction: Direction): View {
  const rects = rectsOf(view, opts);
  const plain = routeAll(rects, view.connections.map((c) => ({ id: c.id, from: c.from, to: c.to })));
  const connections = view.connections.map((c) => {
    const { bends: _old, ...rest } = c;
    const route = plain.get(c.id);
    const eb = elkBends.get(c.id);
    if (!route || !eb?.length || !crossesModule(route.points, rects, c.from, c.to)) return rest;
    // Line ELK's first and last bends up with where the route leaves and arrives, so there is no jog.
    const routed = routeAll(rects, [{ id: c.id, from: c.from, to: c.to, bends: eb }]).get(c.id)!;
    const s = routed.points[0]!;
    const t = routed.points[routed.points.length - 1]!;
    const bends = eb.map((p) => ({ ...p }));
    if (direction === "right") (bends[0]!.y = s.y), (bends[bends.length - 1]!.y = t.y);
    else (bends[0]!.x = s.x), (bends[bends.length - 1]!.x = t.x);
    return { ...rest, bends };
  });
  return { ...view, connections };
}

/** Lay out every module ("Tidy layout", or a View whose positions are still the layout's). */
export async function layoutView(view: View, opts: LayoutOptions = {}): Promise<View> {
  if (view.kind === "sequence" || view.modules.length === 0) return view;
  const direction = opts.direction ?? "right";
  const { pos, bends } = await elkLayout(view, { ...opts, direction });
  const laid: View = { ...view, modules: view.modules.map((m) => ({ ...m, ...(pos.get(m.id) ?? { x: m.x, y: m.y }) })) };
  return keepBends(laid, opts, bends, direction);
}

const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

/**
 * Place only the modules in `fresh` (the AI added them without a position),
 * where the layout would put them relative to the modules already placed.
 * Nothing else moves. A placed module that would overlap another is nudged down.
 */
export async function placeNew(view: View, fresh: ReadonlySet<string>, opts: LayoutOptions = {}): Promise<View> {
  if (view.kind === "sequence" || !fresh.size) return view;
  const kept = view.modules.filter((m) => !fresh.has(m.id));
  if (!kept.length) return layoutView(view, opts);
  const { pos } = await elkLayout(view, opts);
  // Map the layout onto the canvas: the mean shift of the modules that stay.
  let dx = 0;
  let dy = 0;
  for (const m of kept) {
    const p = pos.get(m.id)!;
    dx += m.x - p.x;
    dy += m.y - p.y;
  }
  dx /= kept.length;
  dy /= kept.length;
  const placed: Rect[] = kept.map((m) => ({ x: m.x, y: m.y, ...sizeOf(opts, m) }));
  const modules = view.modules.map((m) => {
    if (!fresh.has(m.id)) return m;
    const p = pos.get(m.id)!;
    const r: Rect = { x: snap(p.x + dx), y: snap(p.y + dy), ...sizeOf(opts, m) };
    for (let i = 0; i < 200 && placed.some((o) => overlaps(r, o, 30)); i++) r.y += GRID * 2;
    placed.push(r);
    return { ...m, x: r.x, y: r.y };
  });
  return { ...view, modules };
}

/** What an AI write does to positions: layout: auto (the default) or keep. */
export type LayoutMode = "auto" | "keep";

/**
 * After an AI change to a View: with `auto`, a View whose positions are the
 * layout's is laid out again; on any other View only the modules in `fresh`
 * are placed. With `keep`, nothing moves.
 */
export async function afterAiChange(
  view: View,
  mode: LayoutMode | undefined,
  fresh: ReadonlySet<string> = new Set(),
  opts: LayoutOptions = {},
): Promise<View> {
  if (mode === "keep" || view.kind === "sequence") return view;
  if (view.auto_layout) return layoutView(view, opts);
  return placeNew(view, fresh, opts);
}
