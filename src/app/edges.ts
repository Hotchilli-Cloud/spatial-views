import { MarkerType, type Node } from "@xyflow/react";
import type { DiffStatus } from "../core/diff.js";
import { isCrossLane } from "../core/lanes.js";
import { DEFAULT_SIZE, routeAll, type Rect, type XY } from "../core/route.js";
import type { View } from "../core/schema.js";
import type { OrthoEdgeType } from "./OrthoEdge.js";

export const EDGE_COLOR = "#64748b";
const DEP_COLOR = "#b45309";

/** Each module's box on the canvas: where it is and, once drawn, its measured size. */
export function moduleRects(nodes: readonly Node[]): Map<string, Rect> {
  const out = new Map<string, Rect>();
  for (const n of nodes) {
    if (n.type !== "module") continue;
    out.set(n.id, {
      x: n.position.x,
      y: n.position.y,
      w: n.measured?.width ?? n.width ?? DEFAULT_SIZE.w,
      h: n.measured?.height ?? n.height ?? DEFAULT_SIZE.h,
    });
  }
  return out;
}

export interface EdgeOptions {
  /** A bend or segment being dragged: route it live from these bends. */
  draft?: { id: string; bends: XY[] } | null;
  editable?: boolean;
  /** Swim lanes are shown (experimental): a connection across lanes is drawn as a dependency. */
  lanes?: boolean;
  diff?: Record<string, { status: DiffStatus }>;
  onDraft?: (id: string, bends: XY[] | null) => void;
  onCommit?: (id: string, bends: XY[]) => void;
}

/** A flow View's connections as orthogonal edges, routed round the modules where they are now. */
export function orthoEdges(view: View, nodes: readonly Node[], opts: EdgeOptions = {}): OrthoEdgeType[] {
  const bendsOf = (id: string, saved: XY[] | undefined) => (opts.draft?.id === id ? opts.draft.bends : (saved ?? []));
  const routes = routeAll(
    moduleRects(nodes),
    view.connections.map((c) => ({ id: c.id, from: c.from, to: c.to, bends: bendsOf(c.id, c.bends), ...(c.label ? { label: c.label } : {}) })),
  );
  const out: OrthoEdgeType[] = [];
  for (const c of view.connections) {
    const route = routes.get(c.id);
    if (!route) continue;
    const dep = opts.lanes === true && isCrossLane(view, c);
    const st = opts.diff?.[c.id]?.status;
    const color = st && st !== "same" ? `var(--sv-${st}-border)` : dep ? DEP_COLOR : EDGE_COLOR;
    const classes = [dep ? "sv-edge-dep" : "", st && st !== "same" ? `sv-edge-${st}` : ""].filter(Boolean).join(" ");
    out.push({
      id: c.id,
      source: c.from,
      target: c.to,
      type: "ortho",
      sourceHandle: `s-${route.sourceSide}`,
      targetHandle: `t-${route.targetSide}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color },
      ...(classes ? { className: classes } : {}),
      data: {
        route,
        bends: bendsOf(c.id, c.bends),
        ...(c.label ? { label: c.label } : {}),
        ...(opts.editable ? { editable: true } : {}),
        ...(st ? { diff: st } : {}),
        ...(dep ? { dependency: true } : {}),
        ...(opts.onDraft ? { onDraft: opts.onDraft } : {}),
        ...(opts.onCommit ? { onCommit: opts.onCommit } : {}),
      } as OrthoEdgeType["data"],
    });
  }
  return out;
}
