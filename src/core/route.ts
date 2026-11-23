/**
 * Orthogonal edge routing: straight segments with right-angle bends.
 *
 * Pure (no React), so the canvas, the Approvals picture and the tests share it.
 * Each connection leaves its module on the side that faces the other end (all
 * four sides), and several connections on one side are spread along it. A
 * connection's `bends` are corner points the route passes through: people add
 * them (double-click), drag them and delete them; with none, the route is a
 * clean step between the two facing sides.
 */

export interface XY {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Side = "top" | "right" | "bottom" | "left";
type Axis = "h" | "v";

export interface EdgeInput {
  id: string;
  from: string;
  to: string;
  bends?: readonly XY[];
  label?: string;
}

export interface Route {
  id: string;
  /** The whole path, port to port: every segment is horizontal or vertical. */
  points: XY[];
  sourceSide: Side;
  targetSide: Side;
  /** Where the one label goes: clear of every module and every other label (see placeLabels). */
  label?: XY;
  /** The label as drawn, when it had to be cut short (with an ellipsis); the full text is its tooltip. */
  labelText?: string;
}

/** How far a route runs straight out of a side before it may turn. */
export const STUB = 18;
/** The size assumed for a module that has not been measured yet. */
export const DEFAULT_SIZE = { w: 160, h: 44 };

const NORMAL: Record<Side, XY> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const axisOf = (s: Side): Axis => (s === "left" || s === "right" ? "h" : "v");
const centre = (r: Rect): XY => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const same = (a: XY, b: XY) => near(a.x, b.x) && near(a.y, b.y);

/**
 * The side of `a` that faces `b` (a module or a point): the axis with the
 * wider gap wins, except that two modules in different rows (room to turn
 * between them, and not far off to one side) join bottom to top, as
 * architects draw a top-down picture.
 */
export function facingSide(a: Rect, b: Rect | XY): Side {
  const br: Rect = "w" in b ? b : { x: b.x, y: b.y, w: 0, h: 0 };
  const ca = centre(a);
  const cb = centre(br);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const gapX = Math.abs(dx) - (a.w + br.w) / 2;
  const gapY = Math.abs(dy) - (a.h + br.h) / 2;
  if ("w" in b && gapY >= 2 * STUB && gapY * 3 >= gapX) return dy >= 0 ? "bottom" : "top";
  if (gapX >= gapY) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

/** The point on a side, at t (0..1) along it (left to right, top to bottom). */
function portAt(r: Rect, side: Side, t: number): XY {
  switch (side) {
    case "top":
      return { x: r.x + r.w * t, y: r.y };
    case "bottom":
      return { x: r.x + r.w * t, y: r.y + r.h };
    case "left":
      return { x: r.x, y: r.y + r.h * t };
    case "right":
      return { x: r.x + r.w, y: r.y + r.h * t };
  }
}

/** Drop repeated points and the middle of any three in a line. */
export function simplify(points: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of points) {
    const q = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    if (out.length && same(out[out.length - 1]!, q)) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      if ((near(a.x, b.x) && near(b.x, q.x)) || (near(a.y, b.y) && near(b.y, q.y))) out.pop();
    }
    out.push(q);
  }
  return out;
}

/**
 * An orthogonal path from `s` (leaving along `sAxis`) through each bend to `e`
 * (arriving along `eAxis`). A bend is a corner the path passes through.
 */
export function orthogonal(s: XY, sAxis: Axis, bends: readonly XY[], e: XY, eAxis: Axis, mid = 0.5): XY[] {
  const out: XY[] = [s];
  let axis = sAxis; // the axis the path leaves the current point along
  const seq = [...bends, e];
  for (let i = 0; i < seq.length; i++) {
    const a = out[out.length - 1]!;
    const b = seq[i]!;
    const alongH = near(a.y, b.y);
    const alongV = near(a.x, b.x);
    if (i === seq.length - 1) {
      if ((eAxis === "h" && alongH) || (eAxis === "v" && alongV)) out.push(b);
      else if (axis !== eAxis) out.push(axis === "h" ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b);
      else if (axis === "h") {
        const mx = a.x + (b.x - a.x) * mid;
        out.push({ x: mx, y: a.y }, { x: mx, y: b.y }, b);
      } else {
        const my = a.y + (b.y - a.y) * mid;
        out.push({ x: a.x, y: my }, { x: b.x, y: my }, b);
      }
      break;
    }
    if (alongH || alongV) {
      out.push(b);
      axis = alongH ? "v" : "h";
      continue;
    }
    out.push(axis === "h" ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, b);
  }
  return out;
}

const segLen = (a: XY, b: XY) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Does a box centred on p, w by h, touch the rect? */
const hits = (p: XY, w: number, h: number, r: Rect) =>
  p.x + w / 2 > r.x && p.x - w / 2 < r.x + r.w && p.y + h / 2 > r.y && p.y - h / 2 < r.y + r.h;

/** A label's box, roughly: 7px a character at 12px, plus padding. */
export const labelSize = (label: string) => ({ w: label.length * 7 + 14, h: 20 });

/** The longest label drawn in full; a longer one is cut with an ellipsis (the whole text is its tooltip). */
export const LABEL_MAX = 24;

/** A label cut to `max` characters, ending in an ellipsis. */
export function fitLabel(label: string, max = LABEL_MAX): string {
  return label.length <= max ? label : `${label.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** Room kept clear round a label: from modules, and from other labels. */
const LABEL_GAP = 4;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const boxAt = (p: XY, w: number, h: number): Box => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });
const overlaps = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/** Does the segment a–b (horizontal or vertical) run through the box? */
const crosses = (a: XY, b: XY, r: Box) =>
  Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.w && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.h;

interface Candidate {
  at: XY;
  score: number;
}

/**
 * Every place a label could go on a path, best first by its own merits: on a
 * segment (the longer the better, the nearer its middle the better, wholly on
 * the segment rather than past its ends), then beside a segment (nudged off
 * the line) when nothing on it is free.
 */
function labelCandidates(points: readonly XY[], w: number, h: number): Candidate[] {
  const segs = points.slice(1).map((b, i) => ({ a: points[i]!, b, len: segLen(points[i]!, b) }));
  const longest = Math.max(0, ...segs.map((s) => s.len));
  const out: Candidate[] = [];
  for (const { a, b, len } of segs) {
    if (len < 1) continue;
    const horizontal = near(a.y, b.y);
    const along = horizontal ? w : h; // the label's extent along the segment
    const dir = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // Along the segment, out from its middle in 10px steps (both ways).
    const offsets = [0];
    for (let d = 10; d <= len / 2; d += 10) offsets.push(d, -d);
    for (const d of offsets) {
      const p = { x: mid.x + dir.x * d, y: mid.y + dir.y * d };
      const room = len / 2 - Math.abs(d); // from p to the nearer end
      const onLine = room >= along / 2 + 2;
      const base = (longest - len) * 0.05 + Math.abs(d) * 0.2 + (onLine ? 0 : 40);
      out.push({ at: p, score: base });
      // Beside the line: nudged off it, either side.
      for (const side of [1, -1]) {
        const q = horizontal ? { x: p.x, y: p.y + side * (h / 2 + 4) } : { x: p.x + side * (w / 2 + 4), y: p.y };
        out.push({ at: q, score: base + 25 });
      }
    }
  }
  return out.sort((p, q) => p.score - q.score);
}

/** The middle of the longest segment whose label box clears every module (else the longest). */
export function labelPoint(points: readonly XY[], label: string, rects: readonly Rect[]): XY | undefined {
  if (points.length < 2) return undefined;
  const { w, h } = labelSize(label);
  const cands = labelCandidates(points, w, h);
  const free = cands.find((c) => !rects.some((r) => overlaps(boxAt(c.at, w, h), r, LABEL_GAP)));
  // No segment to sit on (both ends at one point): the first point.
  return (free ?? cands[0])?.at ?? { ...points[0]! };
}

/**
 * Place every label on a View at once, so none overlaps a module or another
 * label. Each takes the best free place on its own path (see labelCandidates),
 * crossing as few other lines as it can; one with no free place in full is
 * cut shorter (with an ellipsis) and tried again. Sets `label` (where) and
 * `labelText` (what is drawn) on each route.
 */
export function placeLabels(routes: ReadonlyMap<string, Route>, edges: readonly EdgeInput[], rects: readonly Rect[]): void {
  const placed: Box[] = [];
  // The modules' extent: the canvas fits it to the screen, so a label past it may be cut off at the edge.
  const ext = rects.length
    ? {
        x0: Math.min(...rects.map((r) => r.x)),
        y0: Math.min(...rects.map((r) => r.y)),
        x1: Math.max(...rects.map((r) => r.x + r.w)),
        y1: Math.max(...rects.map((r) => r.y + r.h)),
      }
    : null;
  const outside = (b: Box) => (ext ? b.x < ext.x0 || b.y < ext.y0 || b.x + b.w > ext.x1 || b.y + b.h > ext.y1 : false);
  const lines = [...routes.values()].map((r) => ({ id: r.id, pts: r.points }));
  const lineHits = (id: string, b: Box) =>
    lines.reduce((n, l) => (l.id === id ? n : n + (l.pts.slice(1).some((q, i) => crosses(l.pts[i]!, q, b)) ? 1 : 0)), 0);
  // Long labels first (they have the fewest places), then in View order.
  const order = edges.filter((e) => e.label && routes.has(e.id)).sort((p, q) => q.label!.length - p.label!.length);
  for (const e of order) {
    const route = routes.get(e.id)!;
    if (route.points.length < 2) continue;
    let best: { at: XY; text: string; box: Box; score: number } | undefined;
    for (const max of [LABEL_MAX, 16, 10]) {
      const text = fitLabel(e.label!, max);
      const { w, h } = labelSize(text);
      for (const c of labelCandidates(route.points, w, h)) {
        if (best && c.score >= best.score) break; // sorted: nothing later beats it
        const b = boxAt(c.at, w, h);
        if (rects.some((r) => overlaps(b, r, LABEL_GAP)) || placed.some((p) => overlaps(b, p, LABEL_GAP))) continue;
        const score = c.score + lineHits(e.id, b) * 40 + (outside(b) ? 50 : 0) + (text === e.label ? 0 : 60);
        if (!best || score < best.score) best = { at: c.at, text, box: b, score };
      }
      if (best) break;
    }
    if (!best) {
      // Nowhere free even cut short: the middle of the longest segment, cut short.
      const text = fitLabel(e.label!, 10);
      const { w, h } = labelSize(text);
      const at = labelPoint(route.points, text, rects)!;
      best = { at, text, box: boxAt(at, w, h), score: Infinity };
    }
    placed.push(best.box);
    route.label = best.at;
    if (best.text !== e.label) route.labelText = best.text;
  }
}

/** A connection from a module to itself: out of the right side, round the corner, into the top. */
function selfLoop(r: Rect): XY[] {
  const out = { x: r.x + r.w, y: r.y + r.h / 2 };
  const into = { x: r.x + r.w * 0.75, y: r.y };
  return [out, { x: out.x + 2 * STUB, y: out.y }, { x: out.x + 2 * STUB, y: r.y - 2 * STUB }, { x: into.x, y: r.y - 2 * STUB }, into];
}

const stubOf = (p: XY, side: Side): XY => ({ x: p.x + NORMAL[side].x * STUB, y: p.y + NORMAL[side].y * STUB });

/** How many modules a path runs through (its own two only between their stubs). */
function crossCount(points: readonly XY[], rects: ReadonlyMap<string, Rect>): number {
  let n = 0;
  for (const r of rects.values()) {
    const hit = points.slice(1).some((b, i) => {
      const a = points[i]!;
      return Math.max(a.x, b.x) > r.x + 1 && Math.min(a.x, b.x) < r.x + r.w - 1 && Math.max(a.y, b.y) > r.y + 1 && Math.min(a.y, b.y) < r.y + r.h - 1;
    });
    if (hit) n++;
  }
  return n;
}

/**
 * The sides (and where the middle run goes) for a connection with no bends:
 * the facing sides unless that runs through a module, then an L, the other
 * axis, or the middle run moved along: the first with the fewest modules crossed.
 */
function bestShape(rects: ReadonlyMap<string, Rect>, from: string, to: string): { source: Side; target: Side; mid: number } {
  const a = rects.get(from)!;
  const b = rects.get(to)!;
  const ca = centre(a);
  const cb = centre(b);
  const h: Side = cb.x >= ca.x ? "right" : "left";
  const v: Side = cb.y >= ca.y ? "bottom" : "top";
  const facing = { source: facingSide(a, b), target: facingSide(b, a) };
  const shapes: { source: Side; target: Side; mid: number }[] = [
    { ...facing, mid: 0.5 },
    { source: h, target: OPPOSITE[v], mid: 0.5 },
    { source: v, target: OPPOSITE[h], mid: 0.5 },
    { source: axisOf(facing.source) === "h" ? v : h, target: axisOf(facing.source) === "h" ? OPPOSITE[v] : OPPOSITE[h], mid: 0.5 },
    ...[0.2, 0.35, 0.65, 0.8].map((mid) => ({ ...facing, mid })),
  ];
  let best = shapes[0]!;
  let bestScore = Infinity;
  for (const sh of shapes) {
    const sp = portAt(a, sh.source, 0.5);
    const tp = portAt(b, sh.target, 0.5);
    const inner = orthogonal(stubOf(sp, sh.source), axisOf(sh.source), [], stubOf(tp, sh.target), axisOf(sh.target), sh.mid);
    const pts = simplify(inner);
    // A stub that has to turn back into its own module is no good.
    const back = crossCount(pts, new Map([["a", a], ["b", b]]));
    const others = new Map([...rects].filter(([id]) => id !== from && id !== to));
    // Fewest modules crossed wins; on a tie, the earlier shape (the facing sides first).
    const score = crossCount(pts, others) + back;
    if (score < bestScore) (best = sh), (bestScore = score);
    if (score === 0) break;
  }
  return best;
}

/**
 * Route every connection on a View. `rects` holds each module's box (top-left,
 * width, height). A connection whose module is missing is left out.
 */
export function routeAll(rects: ReadonlyMap<string, Rect>, edges: readonly EdgeInput[]): Map<string, Route> {
  type End = { edge: EdgeInput; node: string; side: Side; toward: XY; end: "source" | "target" };
  const ends: End[] = [];
  const sides = new Map<string, { source: Side; target: Side; mid: number }>();
  for (const e of edges) {
    const a = rects.get(e.from);
    const b = rects.get(e.to);
    if (!a || !b || e.from === e.to) continue;
    const bends = e.bends ?? [];
    const first = bends[0];
    const last = bends[bends.length - 1];
    const pick = bends.length ? { source: facingSide(a, first!), target: facingSide(b, last!), mid: 0.5 } : bestShape(rects, e.from, e.to);
    const { source, target } = pick;
    sides.set(e.id, pick);
    ends.push({ edge: e, node: e.from, side: source, toward: first ?? centre(b), end: "source" });
    ends.push({ edge: e, node: e.to, side: target, toward: last ?? centre(a), end: "target" });
  }

  // Spread the connections on one side along it, in the order of where they go, so they don't cross.
  const ports = new Map<string, XY>();
  const groups = new Map<string, End[]>();
  for (const x of ends) {
    const k = `${x.node}|${x.side}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  for (const group of groups.values()) {
    const { node, side } = group[0]!;
    const r = rects.get(node)!;
    const along = axisOf(side) === "h" ? "y" : "x";
    group.sort((p, q) => p.toward[along] - q.toward[along] || (p.edge.id < q.edge.id ? -1 : 1));
    group.forEach((x, i) => ports.set(`${x.edge.id}|${x.end}`, portAt(r, side, (i + 1) / (group.length + 1))));
  }

  const all = [...rects.values()];
  const out = new Map<string, Route>();
  for (const e of edges) {
    const a = rects.get(e.from);
    if (!a || !rects.has(e.to)) continue;
    let points: XY[];
    let sourceSide: Side = "right";
    let targetSide: Side = "top";
    if (e.from === e.to) points = selfLoop(a);
    else {
      const s = sides.get(e.id)!;
      sourceSide = s.source;
      targetSide = s.target;
      const sp = ports.get(`${e.id}|source`)!;
      const tp = ports.get(`${e.id}|target`)!;
      const sn = NORMAL[sourceSide];
      const tn = NORMAL[targetSide];
      const s1 = { x: sp.x + sn.x * STUB, y: sp.y + sn.y * STUB };
      const t1 = { x: tp.x + tn.x * STUB, y: tp.y + tn.y * STUB };
      const bends = e.bends ?? [];
      // Facing sides almost level: one straight line, no wiggle.
      if (!bends.length && OPPOSITE[sourceSide] === targetSide && near(axisOf(sourceSide) === "h" ? sp.y : sp.x, axisOf(sourceSide) === "h" ? tp.y : tp.x))
        points = [sp, tp];
      else points = [sp, ...orthogonal(s1, axisOf(sourceSide), bends, t1, axisOf(targetSide), s.mid), tp];
    }
    points = simplify(points);
    out.set(e.id, { id: e.id, points, sourceSide, targetSide });
  }
  placeLabels(out, edges, all);
  return out;
}

// ---- Editing bends -------------------------------------------------------------

const onSegment = (p: XY, a: XY, b: XY) => {
  const dist = near(a.x, b.x)
    ? Math.abs(p.x - a.x) + Math.max(0, Math.min(a.y, b.y) - p.y, p.y - Math.max(a.y, b.y))
    : Math.abs(p.y - a.y) + Math.max(0, Math.min(a.x, b.x) - p.x, p.x - Math.max(a.x, b.x));
  return dist;
};

/** The segment of a path nearest to p. */
export function nearestSegment(points: readonly XY[], p: XY): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const d = onSegment(p, points[i]!, points[i + 1]!);
    if (d < bestD) (best = i), (bestD = d);
  }
  return best;
}

const snap = (v: number, grid: number) => (grid > 0 ? Math.round(v / grid) * grid : Math.round(v));

/**
 * Add a bend where a person double-clicked the path. The path's corners
 * become bends first, so the line keeps its shape and the new bend sits on it.
 */
export function addBend(route: Route, at: XY): XY[] {
  const pts = route.points;
  const i = nearestSegment(pts, at);
  const a = pts[i]!;
  const b = pts[i + 1]!;
  // Put the new point on the segment itself.
  const p = near(a.x, b.x) ? { x: a.x, y: at.y } : { x: at.x, y: a.y };
  const corners = pts.slice(1, -1);
  return [...corners.slice(0, i), { x: Math.round(p.x), y: Math.round(p.y) }, ...corners.slice(i)];
}

/** Remove one bend (double-click on it). */
export const removeBend = (bends: readonly XY[], index: number): XY[] => bends.filter((_, i) => i !== index);

/** Move one bend (dragged), snapped to the grid. */
export const moveBend = (bends: readonly XY[], index: number, to: XY, grid = 0): XY[] =>
  bends.map((b, i) => (i === index ? { x: snap(to.x, grid), y: snap(to.y, grid) } : b));

/** The segments of a path a person can drag: both ends are corners, not ports. */
export const draggableSegments = (points: readonly XY[]): number[] =>
  points.length < 4 ? [] : Array.from({ length: points.length - 3 }, (_, k) => k + 1);

/**
 * Drag segment i of a path sideways (a horizontal segment moves up and down, a
 * vertical one left and right): the corners become bends, and the two at its ends move.
 */
export function moveSegment(route: Route, i: number, to: XY, grid = 0): XY[] {
  const pts = route.points;
  if (i < 1 || i > pts.length - 3) return pts.slice(1, -1);
  const a = pts[i]!;
  const b = pts[i + 1]!;
  const horizontal = near(a.y, b.y);
  const corners = pts.slice(1, -1).map((p) => ({ ...p }));
  // Corner k of the path is bend k - 1.
  for (const k of [i - 1, i]) {
    if (horizontal) corners[k]!.y = snap(to.y, grid);
    else corners[k]!.x = snap(to.x, grid);
  }
  return corners;
}

/** Tidy bends before saving: whole numbers, no repeats. */
export function cleanBends(bends: readonly XY[]): XY[] {
  const rounded = bends.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y) }));
  return rounded.filter((b, i) => i === 0 || !same(b, rounded[i - 1]!));
}
