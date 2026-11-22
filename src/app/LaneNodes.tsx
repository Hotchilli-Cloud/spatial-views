import { Handle, MarkerType, Position, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { isCrossLane, laneBands, sequenceLayout, SEQ } from "../core/lanes.js";
import type { View } from "../core/schema.js";

/**
 * The canvas pieces for M1: swim lanes drawn as horizontal bands behind the
 * modules, and sequence Views (participants, lifelines and ordered messages)
 * drawn with React Flow nodes and edges. None of these nodes is a module: they
 * can't be dragged or selected, and their ids start with "__".
 */

export type LaneNodeType = Node<{ label: string; index: number }, "lane">;
export type LifelineNodeType = Node<Record<string, never>, "lifeline">;
export type AnchorNodeType = Node<Record<string, never>, "anchor">;
export type ExtraNode = LaneNodeType | LifelineNodeType | AnchorNodeType;

export function LaneNode({ data }: NodeProps<LaneNodeType>) {
  return (
    <div className={`sv-lane${data.index % 2 ? " is-odd" : ""}`} data-testid="sv-lane">
      <span className="sv-lane-label">{data.label}</span>
    </div>
  );
}

export function LifelineNode() {
  return <div className="sv-lifeline" data-testid="sv-lifeline" />;
}

export function AnchorNode() {
  return (
    <div className="sv-anchor">
      <Handle id="l" type="source" position={Position.Left} />
      <Handle id="r" type="source" position={Position.Right} />
      <Handle id="lt" type="target" position={Position.Left} />
      <Handle id="rt" type="target" position={Position.Right} />
    </div>
  );
}

export const extraNodeTypes = { lane: LaneNode, lifeline: LifelineNode, anchor: AnchorNode };

/** A participant's width on a sequence View (its lifeline runs down the middle). */
export const PARTICIPANT_WIDTH = 160;
const MODULE_W = 180;

const fixed = { draggable: false, selectable: false, connectable: false, focusable: false } as const;

/** The lane bands behind a flow View's modules: as wide as the modules, one band per lane. */
export function laneNodes(view: View): LaneNodeType[] {
  const bands = laneBands(view);
  if (!bands.length || view.kind === "sequence") return [];
  const xs = view.modules.map((m) => m.x);
  const left = (xs.length ? Math.min(...xs) : 0) - 140;
  const right = (xs.length ? Math.max(...xs) : 0) + MODULE_W + 80;
  return bands.map((b, index) => ({
    id: `__lane-${b.lane.id}`,
    type: "lane",
    position: { x: left, y: b.y },
    data: { label: b.lane.label, index },
    style: { width: right - left, height: b.height },
    zIndex: -1,
    ...fixed,
  }));
}

/** Flow edges, with connections across lanes styled as dependencies (when lanes are shown). */
export function flowEdges(view: View, lanes = true): Edge[] {
  return view.connections.map((c) => {
    const dep = lanes && isCrossLane(view, c);
    return {
      id: c.id,
      source: c.from,
      target: c.to,
      label: c.label,
      ...(dep
        ? { className: "sv-edge-dep", markerEnd: { type: MarkerType.ArrowClosed, color: "var(--sv-dep)" }, data: { dependency: true } }
        : {}),
    };
  });
}

/** A sequence View: participant x positions, lifelines, and one anchor pair and edge per message. */
export function sequenceParts(view: View): { positions: Map<string, { x: number; y: number }>; nodes: ExtraNode[]; edges: Edge[] } {
  const lay = sequenceLayout(view);
  const positions = new Map(lay.participants.map((p) => [p.id, { x: p.x, y: SEQ.headY }]));
  const mid = (x: number) => x + PARTICIPANT_WIDTH / 2;
  const nodes: ExtraNode[] = lay.participants.map((p) => ({
    id: `__life-${p.id}`,
    type: "lifeline",
    position: { x: mid(p.x) - 1, y: SEQ.headY + 44 },
    data: {},
    style: { width: 2, height: lay.height - 44 },
    zIndex: -1,
    ...fixed,
  }));
  const edges: Edge[] = [];
  for (const r of lay.rows) {
    const self = r.message.from === r.message.to;
    const right = self || r.toX >= r.fromX;
    const a = `__a-${r.message.id}-from`;
    const b = `__a-${r.message.id}-to`;
    nodes.push(
      { id: a, type: "anchor", position: { x: mid(r.fromX), y: r.y }, data: {}, ...fixed },
      { id: b, type: "anchor", position: { x: mid(r.toX), y: r.y + (self ? 24 : 0) }, data: {}, ...fixed },
    );
    const kind = r.message.kind ?? "sync";
    edges.push({
      id: `__msg-${r.message.id}`,
      source: a,
      target: b,
      sourceHandle: right ? "r" : "l",
      targetHandle: self ? "rt" : right ? "lt" : "rt",
      type: self ? "smoothstep" : "straight",
      label: `${r.index + 1}. ${r.message.text}`,
      className: `sv-msg sv-msg-${kind}`,
      markerEnd: { type: kind === "sync" ? MarkerType.ArrowClosed : MarkerType.Arrow },
      data: { message: r.message.id },
    });
  }
  return { positions, nodes, edges };
}
