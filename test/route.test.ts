import { describe, expect, it } from "vitest";
import {
  addBend,
  facingSide,
  labelPoint,
  moveBend,
  moveSegment,
  removeBend,
  routeAll,
  simplify,
  type Rect,
  type XY,
} from "../src/core/route.js";
import { ViewSchema } from "../src/core/schema.js";

const box = (x: number, y: number, w = 160, h = 40): Rect => ({ x, y, w, h });
const orthogonalPath = (pts: XY[]) => pts.slice(1).every((b, i) => pts[i]!.x === b.x || pts[i]!.y === b.y);

describe("orthogonal routing", () => {
  it("picks the sides that face each other, on all four sides", () => {
    const a = box(0, 0);
    expect(facingSide(a, box(400, 0))).toBe("right");
    expect(facingSide(a, box(-400, 10))).toBe("left");
    expect(facingSide(a, box(0, 300))).toBe("bottom");
    expect(facingSide(a, box(20, -300))).toBe("top");
  });

  it("level modules get one straight line, side to side", () => {
    const r = routeAll(new Map([["a", box(0, 0)], ["b", box(400, 0)]]), [{ id: "c1", from: "a", to: "b" }]).get("c1")!;
    expect(r.points).toEqual([{ x: 160, y: 20 }, { x: 400, y: 20 }]);
    expect([r.sourceSide, r.targetSide]).toEqual(["right", "left"]);
  });

  it("offset modules in one row get a clean step: only horizontal and vertical segments, two bends", () => {
    const r = routeAll(new Map([["a", box(0, 0)], ["b", box(400, 60)]]), [{ id: "c1", from: "a", to: "b" }]).get("c1")!;
    expect(orthogonalPath(r.points)).toBe(true);
    expect(r.points).toHaveLength(4);
    expect(r.points[0]).toEqual({ x: 160, y: 20 });
    expect(r.points[3]).toEqual({ x: 400, y: 80 });
    // The vertical run sits half way between the two modules.
    expect(r.points[1]!.x).toBe(280);
  });

  it("stacked modules connect bottom to top", () => {
    const r = routeAll(new Map([["a", box(0, 0)], ["b", box(40, 300)]]), [{ id: "c1", from: "a", to: "b" }]).get("c1")!;
    expect([r.sourceSide, r.targetSide]).toEqual(["bottom", "top"]);
    expect(orthogonalPath(r.points)).toBe(true);
  });

  it("modules in different rows join bottom to top, even well off to the side (a top-down picture)", () => {
    const api = box(400, 0);
    for (const x of [0, 160, 640, 800]) {
      const r = routeAll(new Map([["api", api], ["s", box(x, 150)]]), [{ id: "c1", from: "api", to: "s" }]).get("c1")!;
      expect([r.sourceSide, r.targetSide], `service at x ${x}`).toEqual(["bottom", "top"]);
      expect(orthogonalPath(r.points)).toBe(true);
    }
    // Too close to turn between them, or far off to one side: side to side.
    expect(facingSide(api, box(800, 70))).toBe("right");
    expect(facingSide(api, box(1400, 150))).toBe("right");
  });

  it("spreads several connections on one side, in the order of where they go, so they don't cross", () => {
    const rects = new Map([["api", box(0, 200)], ["a", box(800, 0)], ["b", box(800, 200)], ["c", box(800, 400)]]);
    const routes = routeAll(rects, [
      { id: "c3", from: "api", to: "c" },
      { id: "c1", from: "api", to: "a" },
      { id: "c2", from: "api", to: "b" },
    ]);
    const ys = ["c1", "c2", "c3"].map((id) => routes.get(id)!.points[0]!.y);
    expect(ys).toEqual([210, 220, 230]);
    for (const r of routes.values()) expect(orthogonalPath(r.points)).toBe(true);
  });

  it("passes through the bends a person placed, still orthogonal", () => {
    const rects = new Map([["a", box(0, 0)], ["b", box(400, 0)]]);
    const r = routeAll(rects, [{ id: "c1", from: "a", to: "b", bends: [{ x: 200, y: 20 }, { x: 200, y: 150 }, { x: 300, y: 150 }] }]).get("c1")!;
    expect(orthogonalPath(r.points)).toBe(true);
    for (const b of [{ x: 200, y: 150 }, { x: 300, y: 150 }]) expect(r.points).toContainEqual(b);
  });

  it("puts one label on the longest segment, clear of the modules", () => {
    const rects = new Map([["a", box(0, 0)], ["b", box(400, 300)]]);
    const r = routeAll(rects, [{ id: "c1", from: "a", to: "b", label: "https" }]).get("c1")!;
    expect(r.label).toBeDefined();
    // The label sits half way along the longest segment.
    const segs = r.points.slice(1).map((b, i) => ({ a: r.points[i]!, b, len: Math.abs(b.x - r.points[i]!.x) + Math.abs(b.y - r.points[i]!.y) }));
    const longest = segs.sort((p, q) => q.len - p.len)[0]!;
    expect(r.label).toEqual({ x: (longest.a.x + longest.b.x) / 2, y: (longest.a.y + longest.b.y) / 2 });
    expect(labelPoint([{ x: 0, y: 0 }], "x", [])).toBeUndefined();
  });

  it("a label never sits on a module when another segment is clear", () => {
    const pts = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }];
    const blocker = box(100, -20, 100, 40); // on the long segment's middle
    const at = labelPoint(pts, "reads", [blocker])!;
    expect(at).toEqual({ x: 300, y: 50 });
  });

  it("simplify drops repeats and points in the middle of a straight run", () => {
    expect(simplify([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]);
  });

  it("goes round a module in the way rather than through it", () => {
    // b sits right where the step's middle run would go.
    const rects = new Map([["a", box(0, 0)], ["b", box(220, 60, 120, 120)], ["c", box(480, 200)]]);
    const r = routeAll(rects, [{ id: "c1", from: "a", to: "c" }]).get("c1")!;
    expect(orthogonalPath(r.points)).toBe(true);
    const bx = rects.get("b")!;
    const through = r.points.slice(1).some((q, i) => {
      const p = r.points[i]!;
      return Math.max(p.x, q.x) > bx.x && Math.min(p.x, q.x) < bx.x + bx.w && Math.max(p.y, q.y) > bx.y && Math.min(p.y, q.y) < bx.y + bx.h;
    });
    expect(through, JSON.stringify(r.points)).toBe(false);
  });

  it("routes a connection to itself round a corner", () => {
    const r = routeAll(new Map([["a", box(0, 0)]]), [{ id: "c1", from: "a", to: "a" }]).get("c1")!;
    expect(orthogonalPath(r.points)).toBe(true);
    expect(r.points.length).toBeGreaterThan(3);
  });
});

describe("editing bends", () => {
  const rects = new Map([["a", box(0, 0)], ["b", box(400, 60)]]);
  const route = () => routeAll(rects, [{ id: "c1", from: "a", to: "b" }]).get("c1")!;

  it("a double-click adds a bend on the line, and the line keeps its shape", () => {
    const r = route();
    const bends = addBend(r, { x: 283, y: 50 }); // near the vertical run at x 280
    expect(bends).toContainEqual({ x: 280, y: 50 });
    const again = routeAll(rects, [{ id: "c1", from: "a", to: "b", bends }]).get("c1")!;
    expect(again.points).toEqual(r.points);
  });

  it("a dragged bend moves, snapped to the grid; a double-clicked one goes", () => {
    const bends = [{ x: 280, y: 20 }, { x: 280, y: 220 }];
    expect(moveBend(bends, 1, { x: 333, y: 247 }, 10)).toEqual([{ x: 280, y: 20 }, { x: 330, y: 250 }]);
    expect(removeBend(bends, 0)).toEqual([{ x: 280, y: 220 }]);
  });

  it("dragging the middle segment sideways moves it and keeps every segment orthogonal", () => {
    const r = route();
    const bends = moveSegment(r, 1, { x: 341, y: 0 }, 10);
    expect(bends.map((b) => b.x)).toEqual([340, 340]);
    const moved = routeAll(rects, [{ id: "c1", from: "a", to: "b", bends }]).get("c1")!;
    expect(orthogonalPath(moved.points)).toBe(true);
    expect(moved.points[1]!.x).toBe(340);
  });

  it("bends are kept in the View JSON", () => {
    const v = ViewSchema.parse({
      id: "v",
      name: "V",
      modules: [],
      connections: [{ id: "c1", from: "a", to: "b", bends: [{ x: 1, y: 2 }] }],
    });
    expect(v.connections[0]!.bends).toEqual([{ x: 1, y: 2 }]);
  });
});
