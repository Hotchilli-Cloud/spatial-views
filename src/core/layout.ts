import { createRequire } from "node:module";
import type { ELK as ElkApi, ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api.js";
import { labelSize, routeAll, type Rect, type XY } from "./route.js";
import type { Module, View } from "./schema.js";

/**
 * Auto-layout: a layered layout with ELK, run on the server (Node) only.
 * elkjs (EPL-2.0) is a separate npm dependency loaded from node_modules; it is
 * never bundled into the MIT canvas (see vite.config.ts).
 *
 * It draws as an architect would: top down, one row per tier (a module type's
 * `tier`: users, frontend, gateway, API, services side by side, workers and
 * queues, data at the bottom), externals (`side: right`) in a column to the
 * right, even spacing, and connections that leave from the bottom and enter
 * from the top. A View with no typed modules is layered by its connections.
 *
 * The positions are the human's once they have moved anything: `auto_layout`
 * on a View says its positions are still the layout's. The AI re-lays out a
 * View like that freely; on any other View it only places the modules it adds,
 * and moves nothing a person placed. "Tidy layout" (a person asking) lays out
 * everything.
 */

export type Direction = "right" | "down";

export interface LayoutOptions {
  /** down (the default): tiers are rows, top to bottom. right: tiers are columns, left to right. */
  direction?: Direction;
  /** Measured module sizes from the canvas; others are estimated from the name. */
  sizes?: ReadonlyMap<string, { w: number; h: number }> | Record<string, { w: number; h: number }>;
  /** Each typed module's tier (0 top to 6 bottom), from its type. */
  tiers?: ReadonlyMap<string, number> | Record<string, number>;
  /** Modules drawn in the column to the right of the rest (externals). */
  aside?: ReadonlySet<string> | readonly string[];
}

/** The size a module is drawn at: its type's size, wider for a long name (14px text, padding, the icon). */
export function moduleSize(m: Pick<Module, "name">, type?: { size: { w: number; h: number } }): { w: number; h: number } {
  const text = Math.round(m.name.length * 8.4 + (type ? 72 : 44));
  return { w: Math.max(type?.size.w ?? 140, text), h: type?.size.h ?? 44 };
}

type TypeHint = { id: string; size: { w: number; h: number }; tier?: number | undefined; side?: "right" | undefined };

/** Each module's size from its type, for the layout. */
export function typeSizes(view: View, types: readonly TypeHint[]): Map<string, { w: number; h: number }> {
  const byId = new Map(types.map((t) => [t.id, t]));
  return new Map(view.modules.map((m) => [m.id, moduleSize(m, m.type ? byId.get(m.type) : undefined)]));
}

/** What the layout needs from the module types: sizes, tiers and the externals that go to the side. */
export function typeLayout(view: View, types: readonly TypeHint[]): Required<Pick<LayoutOptions, "sizes" | "tiers" | "aside">> {
  const byId = new Map(types.map((t) => [t.id, t]));
  const tiers = new Map<string, number>();
  const aside = new Set<string>();
  for (const m of view.modules) {
    const t = m.type ? byId.get(m.type) : undefined;
    if (t?.side === "right") aside.add(m.id);
    else if (t?.tier !== undefined) tiers.set(m.id, t.tier);
  }
  return { sizes: typeSizes(view, types), tiers, aside };
}

const get = <T>(m: ReadonlyMap<string, T> | Record<string, T> | undefined, id: string): T | undefined =>
  m instanceof Map ? m.get(id) : (m as Record<string, T> | undefined)?.[id];
const asideOf = (opts: LayoutOptions) => new Set(opts.aside ?? []);

/**
 * The row of each module (not the ones aside), top to bottom, or null when no
 * module has a tier. Untyped modules take a tier from what they connect to:
 * one below their lowest caller, else one above their highest callee, else a
 * service. Tiers no module uses take no row.
 */
export function rows(view: View, opts: LayoutOptions): Map<string, number> | null {
  const aside = asideOf(opts);
  const main = view.modules.filter((m) => !aside.has(m.id));
  const tier = new Map<string, number>();
  for (const m of main) {
    const t = get(opts.tiers, m.id);
    if (t !== undefined) tier.set(m.id, t);
  }
  if (!tier.size) return null;
  const ids = new Set(main.map((m) => m.id));
  const conns = view.connections.filter((c) => ids.has(c.from) && ids.has(c.to) && c.from !== c.to);
  for (let pass = 0; pass < main.length && tier.size < main.length; pass++) {
    let changed = false;
    for (const m of main) {
      if (tier.has(m.id)) continue;
      const callers = conns.filter((c) => c.to === m.id && tier.has(c.from)).map((c) => tier.get(c.from)!);
      const callees = conns.filter((c) => c.from === m.id && tier.has(c.to)).map((c) => tier.get(c.to)!);
      if (callers.length) tier.set(m.id, Math.min(6, Math.max(...callers) + 1));
      else if (callees.length) tier.set(m.id, Math.max(0, Math.min(...callees) - 1));
      else continue;
      changed = true;
    }
    if (!changed) break;
  }
  for (const m of main) if (!tier.has(m.id)) tier.set(m.id, 4);
  const used = [...new Set(tier.values())].sort((a, b) => a - b);
  return new Map([...tier].map(([id, t]) => [id, used.indexOf(t)]));
}

const sizeOf = (opts: LayoutOptions, m: Module) => {
  const s = opts.sizes instanceof Map ? opts.sizes.get(m.id) : (opts.sizes as Record<string, { w: number; h: number }> | undefined)?.[m.id];
  return s ?? moduleSize(m);
};

const GRID = 10;
/** The gap between two rows, top down. */
const ROW_GAP = 100;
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
  const down = opts.direction !== "right";
  const aside = asideOf(opts);
  const main = view.modules.filter((m) => !aside.has(m.id));
  const ids = new Set(main.map((m) => m.id));
  const row = rows(view, opts);
  const siblings = row ? new Set<string>() : siblingEdges(view);
  // Tiered: only connections down the rows shape the layering; one within a row, or back up, is routed after.
  const layered = (c: View["connections"][number]) =>
    ids.has(c.from) && ids.has(c.to) && c.from !== c.to && (row ? row.get(c.from)! < row.get(c.to)! : !siblings.has(c.id));
  const inRow = (c: View["connections"][number]) => ids.has(c.from) && ids.has(c.to) && !layered(c);
  const longest = Math.max(0, ...view.connections.filter((c) => layered(c) && c.label).map((c) => labelSize(c.label!).w));
  const between = down ? ROW_GAP : Math.min(220, Math.max(90, longest + 50));
  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": down ? "DOWN" : "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      // More room in a row when a labelled connection runs between two modules in it: room for its label.
      "elk.spacing.nodeNode": String(
        down
          ? Math.max(60, ...view.connections.filter((c) => inRow(c) && c.label).map((c) => labelSize(c.label!).w + 40))
          : view.connections.some((c) => inRow(c) && c.label)
            ? 80
            : 60,
      ),
      // Room between layers for the longest label, so a label never sits on a module.
      "elk.layered.spacing.nodeNodeBetweenLayers": String(between),
      "elk.spacing.edgeNode": "25",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.edgeNodeBetweenLayers": "25",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      // Tiers: each module's row comes from its position (below), and every row spans the whole drawing.
      ...(row ? { "elk.layered.layering.strategy": "INTERACTIVE", "elk.separateConnectedComponents": "false" } : { "elk.separateConnectedComponents": "true" }),
      "elk.spacing.componentComponent": "70",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
    },
    children: orderForRows(main, view, row).map((m) => {
      const s = sizeOf(opts, m);
      const r = row?.get(m.id);
      return { id: m.id, width: s.w, height: s.h, ...(r !== undefined ? (down ? { x: 0, y: r * 1000 } : { x: r * 1000, y: 0 }) : {}) };
    }),
    edges: view.connections.filter(layered).map((c) => ({ id: c.id, sources: [c.from], targets: [c.to] })),
  };
  const out = await elk.layout(graph);
  const pos = new Map<string, XY>();
  for (const n of out.children ?? []) pos.set(n.id, { x: snap(n.x ?? 0), y: snap(n.y ?? 0) });
  const mapY = row && down ? evenRows(pos, main, row, opts) : (y: number) => y;
  placeAside(view, opts, pos);
  const bends = new Map<string, XY[]>();
  for (const e of (out.edges ?? []) as ElkExtendedEdge[]) {
    const pts = (e.sections ?? []).flatMap((s) => s.bendPoints ?? []);
    if (pts.length) bends.set(e.id, pts.map((p) => ({ x: Math.round(p.x), y: Math.round(mapY(p.y)) })));
  }
  return { pos, bends };
}

/** Modules joined by a connection within one row go next to each other in the model order ELK keeps. */
function orderForRows(main: readonly Module[], view: View, row: Map<string, number> | null): Module[] {
  if (!row) return [...main];
  const out: Module[] = [];
  const seen = new Set<string>();
  const add = (m: Module) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    out.push(m);
    for (const c of view.connections) {
      const other = c.from === m.id ? c.to : c.to === m.id ? c.from : null;
      const o = other ? main.find((x) => x.id === other) : undefined;
      if (o && row.get(o.id) === row.get(m.id)) add(o);
    }
  };
  for (const m of main) add(m);
  return out;
}

/**
 * Even rows: every module in a row sits on the same line, centred on the
 * row's tallest module, and the rows are the same distance apart. Returns
 * the map from ELK's y to the new one (for the bends ELK routed).
 */
function evenRows(pos: Map<string, XY>, main: readonly Module[], row: ReadonlyMap<string, number>, opts: LayoutOptions): (y: number) => number {
  const byRow = new Map<number, Module[]>();
  for (const m of main) if (pos.has(m.id)) byRow.set(row.get(m.id)!, [...(byRow.get(row.get(m.id)!) ?? []), m]);
  // Each row's band, before and after: [old top, old bottom, new top, new bottom].
  const bands: [number, number, number, number][] = [];
  let y = 0;
  for (const k of [...byRow.keys()].sort((p, q) => p - q)) {
    const ms = byRow.get(k)!;
    const h = Math.max(...ms.map((m) => sizeOf(opts, m).h));
    const top = Math.min(...ms.map((m) => pos.get(m.id)!.y));
    const bottom = Math.max(...ms.map((m) => pos.get(m.id)!.y + sizeOf(opts, m).h));
    for (const m of ms) pos.set(m.id, { x: pos.get(m.id)!.x, y: snap(y + (h - sizeOf(opts, m).h) / 2) });
    bands.push([top, bottom, y, y + h]);
    y += h + ROW_GAP;
  }
  return (v: number) => {
    for (let i = 0; i < bands.length; i++) {
      const [ot, ob, nt, nb] = bands[i]!;
      if (v <= ob) return v < ot && i > 0 ? lerp(v, bands[i - 1]![1], ot, bands[i - 1]![3], nt) : nt + Math.max(0, v - ot) * ((nb - nt) / Math.max(1, ob - ot));
      const next = bands[i + 1];
      if (next && v < next[0]) return lerp(v, ob, next[0], nb, next[2]);
    }
    const last = bands[bands.length - 1]!;
    return last[3] + (v - last[1]);
  };
}

const lerp = (v: number, a: number, b: number, c: number, d: number) => (b === a ? c : c + ((v - a) * (d - c)) / (b - a));

/**
 * Externals: a column to the right of the rest, each level with what it
 * connects to (on average), none overlapping.
 */
function placeAside(view: View, opts: LayoutOptions, pos: Map<string, XY>): void {
  const aside = view.modules.filter((m) => asideOf(opts).has(m.id));
  if (!aside.length) return;
  const placed = view.modules.filter((m) => pos.has(m.id));
  const right = placed.length ? Math.max(...placed.map((m) => pos.get(m.id)!.x + sizeOf(opts, m).w)) : -120;
  const x = snap(right + 120);
  const want = aside.map((m) => {
    const ys = view.connections
      .map((c) => (c.from === m.id ? c.to : c.to === m.id ? c.from : null))
      .filter((o): o is string => !!o && pos.has(o))
      .map((o) => pos.get(o)!.y + sizeOf(opts, view.modules.find((v) => v.id === o)!).h / 2);
    const centre = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Infinity;
    return { m, centre };
  });
  // Unconnected ones go after the connected ones.
  want.sort((a, b) => a.centre - b.centre);
  let floor = -Infinity;
  for (const { m, centre } of want) {
    const h = sizeOf(opts, m).h;
    const y = snap(Math.max(Number.isFinite(centre) ? centre - h / 2 : floor === -Infinity ? 0 : floor, floor));
    pos.set(m.id, { x, y });
    floor = y + h + 40;
  }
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
  const direction = opts.direction ?? "down";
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
  const { pos } = await elkLayout(view, { ...opts, direction: opts.direction ?? "down" });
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
