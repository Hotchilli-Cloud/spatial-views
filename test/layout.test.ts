import { afterEach, describe, expect, it } from "vitest";
import { layoutView, moduleSize, placeNew, siblingEdges } from "../src/core/layout.js";
import { routeAll, type Rect, type XY } from "../src/core/route.js";
import type { View } from "../src/core/schema.js";
import { harness, type Harness } from "./mcp-helpers.js";

const view = (modules: [string, number, number][], connections: [string, string][]): View => ({
  id: "v",
  name: "V",
  type: "sub-view",
  modules: modules.map(([id, x, y]) => ({ id, name: id.toUpperCase(), x, y })),
  connections: connections.map(([from, to], i) => ({ id: `c${i + 1}`, from, to })),
});

const rects = (v: View) => new Map(v.modules.map((m) => [m.id, { x: m.x, y: m.y, ...moduleSize(m) }] as const));
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const noOverlaps = (v: View) => {
  const rs = [...rects(v).values()];
  return rs.every((a, i) => rs.every((b, j) => i === j || !overlap(a, b)));
};
/** Does any route cross a module that is not one of its ends? */
function crossings(v: View): string[] {
  const rs = rects(v);
  const routes = routeAll(rs, v.connections.map((c) => ({ id: c.id, from: c.from, to: c.to, ...(c.bends ? { bends: c.bends } : {}) })));
  const bad: string[] = [];
  for (const c of v.connections) {
    const pts = routes.get(c.id)!.points;
    for (const [id, r] of rs) {
      if (id === c.from || id === c.to) continue;
      const hit = pts.slice(1).some((b: XY, i: number) => {
        const a = pts[i]!;
        return Math.max(a.x, b.x) > r.x + 1 && Math.min(a.x, b.x) < r.x + r.w - 1 && Math.max(a.y, b.y) > r.y + 1 && Math.min(a.y, b.y) < r.y + r.h - 1;
      });
      if (hit) bad.push(`${c.id} crosses ${id}`);
    }
  }
  return bad;
}

describe("auto-layout (ELK, layered)", () => {
  it("lays a chain out left to right, evenly, on the grid, with no overlaps", async () => {
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0], ["c", 0, 0]], [["a", "b"], ["b", "c"]]));
    const [a, b, c] = v.modules;
    expect(a!.x).toBeLessThan(b!.x);
    expect(b!.x).toBeLessThan(c!.x);
    expect(a!.y).toBe(b!.y);
    for (const m of v.modules) expect([m.x % 10, m.y % 10]).toEqual([0, 0]);
    expect(noOverlaps(v)).toBe(true);
  });

  it("top down too", async () => {
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0]], [["a", "b"]]), { direction: "down" });
    expect(v.modules[0]!.y).toBeLessThan(v.modules[1]!.y);
  });

  it("a connection that skips layers cuts through no module", async () => {
    // a -> b -> c -> d, and a -> d skips two layers: a straight line would run through b and c.
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0], ["c", 0, 0], ["d", 0, 0]], [["a", "b"], ["b", "c"], ["c", "d"], ["a", "d"]]));
    expect(crossings(v)).toEqual([]);
    // Only a connection that needs them keeps bends.
    for (const c of v.connections.filter((x) => x.bends)) expect(c.id).toBe("c4");
    expect(noOverlaps(v)).toBe(true);
  });

  it("a fan-out is spread evenly with no overlaps and no crossings", async () => {
    const v = await layoutView(
      view(
        [["gw", 0, 0], ["auth", 0, 0], ["products", 0, 0], ["pricing", 0, 0], ["db", 0, 0]],
        [["gw", "auth"], ["gw", "products"], ["gw", "pricing"], ["products", "db"], ["pricing", "db"]],
      ),
    );
    expect(noOverlaps(v)).toBe(true);
    expect(crossings(v)).toEqual([]);
    const ys = ["auth", "products", "pricing"].map((id) => v.modules.find((m) => m.id === id)!.y).sort((p, q) => p - q);
    expect(Math.abs(ys[1]! - ys[0]! - (ys[2]! - ys[1]!))).toBeLessThanOrEqual(10); // even, to the 10px grid
  });

  it("placing new modules moves nothing a person placed, and overlaps nothing", async () => {
    const human = view([["a", 100, 300], ["b", 420, 300], ["n", 0, 0]], [["a", "b"], ["b", "n"]]);
    const v = await placeNew(human, new Set(["n"]));
    expect(v.modules.slice(0, 2)).toEqual(human.modules.slice(0, 2));
    const n = v.modules[2]!;
    expect(n.x).toBeGreaterThan(420);
    expect(noOverlaps(v)).toBe(true);
  });

  it("two modules with the same caller stay in one column, even when one calls the other", async () => {
    const v = await layoutView(view([["api", 0, 0], ["products", 0, 0], ["pricing", 0, 0]], [["api", "products"], ["api", "pricing"], ["products", "pricing"]]));
    const [, products, pricing] = v.modules;
    expect(products!.x).toBe(pricing!.x);
    expect(products!.y).toBeLessThan(pricing!.y);
    expect(crossings(v)).toEqual([]);
    expect([...siblingEdges(v)]).toEqual(["c3"]);
  });

  it("leaves sequence Views alone", async () => {
    const seq: View = { ...view([["a", 5, 5]], []), kind: "sequence", messages: [] };
    expect(await layoutView(seq)).toEqual(seq);
  });
});

describe("layout through MCP (layout: auto | keep)", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("a View the AI draws is laid out as it grows", async () => {
    h = await harness();
    await h.call("create_view", { name: "Shop", id: "shop" });
    for (const n of ["Web", "API", "DB"]) await h.call("add_module", { view: "shop", name: n });
    await h.call("connect", { view: "shop", from: "Web", to: "API" });
    await h.call("connect", { view: "shop", from: "API", to: "DB" });
    const v = await h.spatial.views.get("shop");
    expect(v.auto_layout).toBe(true);
    const x = (id: string) => v.modules.find((m) => m.id === id)!.x;
    expect(x("web")).toBeLessThan(x("api"));
    expect(x("api")).toBeLessThan(x("db"));
    expect(noOverlaps(v)).toBe(true);
  });

  it("once a person has arranged a View, the AI only places what it adds", async () => {
    h = await harness();
    const before = await h.spatial.views.get("high-level"); // the harness's View: no auto_layout, a person's positions
    await h.call("add_module", { view: "high-level", name: "Cache" });
    await h.call("connect", { view: "high-level", from: "API Gateway", to: "Cache" });
    const v = await h.spatial.views.get("high-level");
    expect(v.auto_layout).toBeUndefined();
    for (const m of before.modules) expect(v.modules.find((x) => x.id === m.id)).toMatchObject({ x: m.x, y: m.y });
    expect(noOverlaps(v)).toBe(true);
  });

  it("a module the AI places itself (x, y) takes the View off auto-layout, so nothing it placed moves", async () => {
    h = await harness();
    await h.call("create_view", { name: "Placed", id: "placed" });
    await h.call("add_module", { view: "placed", name: "One", x: 500, y: 0 });
    await h.call("add_module", { view: "placed", name: "Two", x: 0, y: 300 });
    await h.call("connect", { view: "placed", from: "One", to: "Two" });
    const v = await h.spatial.views.get("placed");
    expect(v.auto_layout).toBeUndefined();
    expect(v.modules.map((m) => [m.x, m.y])).toEqual([[500, 0], [0, 300]]);
  });

  it("layout: keep moves nothing (a new module goes in the next free slot)", async () => {
    h = await harness();
    await h.call("create_view", { name: "Kept", id: "kept", layout: "keep" });
    await h.call("add_module", { view: "kept", name: "One", layout: "keep" });
    await h.call("add_module", { view: "kept", name: "Two", layout: "keep" });
    const v = await h.spatial.views.get("kept");
    expect(v.auto_layout).toBeUndefined();
    expect(v.modules.map((m) => [m.x, m.y])).toEqual([[0, 0], [240, 0]]);
  });

  it("layout_view tidies a whole View when a person asks", async () => {
    h = await harness();
    const r = await h.call("layout_view", { view: "API internals" });
    expect(r.isError).toBe(false);
    const v = await h.spatial.views.get("api-internals");
    expect(v.auto_layout).toBe(true);
    expect(noOverlaps(v)).toBe(true);
    expect(crossings(v)).toEqual([]);
  });
});
