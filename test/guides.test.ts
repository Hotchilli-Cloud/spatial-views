import type { Node, NodeChange } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { alignDrag, alignModules } from "../src/app/guides.js";
import type { View } from "../src/core/schema.js";

const node = (id: string, x: number, y: number, selected = false): Node =>
  ({ id, type: "module", position: { x, y }, measured: { width: 160, height: 40 }, data: {}, selected }) as Node;
const drag = (id: string, x: number, y: number): NodeChange => ({ type: "position", id, position: { x, y }, dragging: true }) as NodeChange;
const posOf = (c: NodeChange) => (c as { position: { x: number; y: number } }).position;

describe("alignment guides", () => {
  const nodes = [node("a", 0, 0), node("b", 300, 200)];

  it("snaps a dragged module's top edge level with another's, and draws the guide", () => {
    const r = alignDrag([drag("b", 303, 4)], nodes, 10, 6);
    expect(posOf(r.changes[0]!)).toEqual({ x: 300, y: 0 });
    expect(r.guides).toEqual([expect.objectContaining({ y: 0 })]);
  });

  it("lines up centres, and left edge to left edge", () => {
    const centre = alignDrag([drag("b", 3, 120)], nodes, 10, 6);
    expect(posOf(centre.changes[0]!).x).toBe(0);
    expect(centre.guides[0]).toMatchObject({ x: 0 });
  });

  it("with nothing near, snaps to the grid and draws no guide", () => {
    const r = alignDrag([drag("b", 333, 247)], nodes, 10, 6);
    expect(posOf(r.changes[0]!)).toEqual({ x: 330, y: 250 });
    expect(r.guides).toEqual([]);
  });

  it("several modules dragged together snap to the grid only", () => {
    const r = alignDrag([drag("a", 3, 4), drag("b", 303, 204)], nodes, 10, 6);
    expect(r.changes.map(posOf)).toEqual([{ x: 0, y: 0 }, { x: 300, y: 200 }]);
    expect(r.guides).toEqual([]);
  });

  it("aligns a selection on one edge or centre", () => {
    const v: View = {
      id: "v",
      name: "V",
      type: "sub-view",
      modules: [
        { id: "a", name: "A", x: 0, y: 0 },
        { id: "b", name: "B", x: 100, y: 50 },
      ],
      connections: [],
    };
    const size = () => ({ w: 100, h: 40 });
    expect(alignModules(v, ["a", "b"], "left", size).modules.map((m) => m.x)).toEqual([0, 0]);
    expect(alignModules(v, ["a", "b"], "middle", size).modules.map((m) => m.y)).toEqual([25, 25]);
    expect(alignModules(v, ["a"], "left", size)).toBe(v);
  });
});
