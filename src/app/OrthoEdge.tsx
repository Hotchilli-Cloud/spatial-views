import { BaseEdge, EdgeLabelRenderer, useReactFlow, type Edge, type EdgeProps } from "@xyflow/react";
import type { DiffStatus } from "../core/diff.js";
import { draggableSegments, moveBend, moveSegment, removeBend, type Route, type XY } from "../core/route.js";

/**
 * A connection drawn orthogonally: straight segments, right-angle bends, one
 * label on its longest clear segment and an arrow at the target. Selected, it
 * shows its bends (drag to move, double-click to delete) and a grip on each
 * inner segment (drag it sideways). Double-clicking the line adds a bend (App).
 */
export type OrthoData = {
  route: Route;
  label?: string;
  /** The bends as saved on the connection (none: routed automatically). */
  bends: XY[];
  editable?: boolean;
  /** In an approval's picture: new, amended or deleted. */
  diff?: DiffStatus;
  /** While a bend or segment is dragged: the bends so far (null: the drag ended). */
  onDraft?: (id: string, bends: XY[] | null) => void;
  /** Save new bends. */
  onCommit?: (id: string, bends: XY[]) => void;
};
export type OrthoEdgeType = Edge<OrthoData, "ortho">;

export const GRID = 10;

export const pathOf = (pts: readonly XY[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");

const at = (p: XY) => ({ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` });

export function OrthoEdge({ id, data, selected, markerEnd, style, interactionWidth }: EdgeProps<OrthoEdgeType>) {
  const rf = useReactFlow();
  if (!data) return null;
  const { route, bends, label } = data;
  const editable = data.editable === true && !!data.onCommit;

  /** Follow the pointer; `make` turns a flow point into the new bends. Saves on release if it moved. */
  const start = (e: React.PointerEvent, make: (p: XY) => XY[]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let latest: XY[] | null = null;
    const move = (ev: PointerEvent) => {
      if (!latest && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 3) return;
      latest = make(rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY }));
      data.onDraft?.(id, latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      data.onDraft?.(id, null);
      if (latest) data.onCommit?.(id, latest);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const pts = route.points;
  // A grip on each inner segment long enough to take one.
  const segs = editable && selected ? draggableSegments(pts).filter((i) => Math.abs(pts[i]!.x - pts[i + 1]!.x) + Math.abs(pts[i]!.y - pts[i + 1]!.y) >= 24) : [];
  return (
    <>
      <BaseEdge id={id} path={pathOf(pts)} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth ?? 14} />
      <EdgeLabelRenderer>
        {label && route.label && (
          <div
            className={`sv-edge-label${data.diff && data.diff !== "same" ? ` sv-edge-label-${data.diff}` : ""}${selected ? " is-selected" : ""}`}
            data-testid="sv-edge-label"
            data-edge={id}
            style={at(route.label)}
            title={route.labelText ? label : undefined}
          >
            {route.labelText ?? label}
          </div>
        )}
        {segs.map((i) => {
          const a = pts[i]!;
          const b = pts[i + 1]!;
          const horizontal = Math.abs(a.y - b.y) < 0.5;
          return (
            <div
              key={`seg-${i}`}
              className={`sv-seg-grip nodrag nopan ${horizontal ? "is-h" : "is-v"}`}
              data-testid="sv-seg-grip"
              title="Drag to move this segment"
              style={at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })}
              onPointerDown={(e) => start(e, (p) => moveSegment(route, i, p, GRID))}
            />
          );
        })}
        {editable &&
          selected &&
          bends.map((b, k) => (
            <div
              key={`bend-${k}`}
              className="sv-bend nodrag nopan"
              data-testid="sv-bend"
              title="Drag to move; double-click to remove"
              style={at(b)}
              onPointerDown={(e) => start(e, (p) => moveBend(bends, k, p, GRID))}
              onDoubleClick={(e) => (e.stopPropagation(), data.onCommit?.(id, removeBend(bends, k)))}
            />
          ))}
      </EdgeLabelRenderer>
    </>
  );
}

export const edgeTypes = { ortho: OrthoEdge };
