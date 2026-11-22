import { afterEach, describe, expect, it } from "vitest";
import { layoutView, moduleSize, placeNew, rows, siblingEdges, typeLayout } from "../src/core/layout.js";
import { loadTypes } from "../src/core/types.js";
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
  it("lays a chain out left to right (direction: right), evenly, on the grid, with no overlaps", async () => {
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0], ["c", 0, 0]], [["a", "b"], ["b", "c"]]), { direction: "right" });
    const [a, b, c] = v.modules;
    expect(a!.x).toBeLessThan(b!.x);
    expect(b!.x).toBeLessThan(c!.x);
    expect(a!.y).toBe(b!.y);
    for (const m of v.modules) expect([m.x % 10, m.y % 10]).toEqual([0, 0]);
    expect(noOverlaps(v)).toBe(true);
  });

  it("top down by default", async () => {
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0]], [["a", "b"]]));
    expect(v.modules[0]!.y).toBeLessThan(v.modules[1]!.y);
  });

  it("a connection that skips layers cuts through no module", async () => {
    // a -> b -> c -> d, and a -> d skips two layers: a straight line would run through b and c.
    const v = await layoutView(view([["a", 0, 0], ["b", 0, 0], ["c", 0, 0], ["d", 0, 0]], [["a", "b"], ["b", "c"], ["c", "d"], ["a", "d"]]), { direction: "right" });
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
      { direction: "right" },
    );
    expect(noOverlaps(v)).toBe(true);
    expect(crossings(v)).toEqual([]);
    const ys = ["auth", "products", "pricing"].map((id) => v.modules.find((m) => m.id === id)!.y).sort((p, q) => p - q);
    expect(Math.abs(ys[1]! - ys[0]! - (ys[2]! - ys[1]!))).toBeLessThanOrEqual(10); // even, to the 10px grid
  });

  it("placing new modules moves nothing a person placed, and overlaps nothing", async () => {
    const human = view([["a", 100, 300], ["b", 420, 300], ["n", 0, 0]], [["a", "b"], ["b", "n"]]);
    const v = await placeNew(human, new Set(["n"]), { direction: "right" });
    expect(v.modules.slice(0, 2)).toEqual(human.modules.slice(0, 2));
    const n = v.modules[2]!;
    expect(n.x).toBeGreaterThan(420);
    expect(noOverlaps(v)).toBe(true);
  });

  it("two modules with the same caller stay in one column, even when one calls the other", async () => {
    const v = await layoutView(view([["api", 0, 0], ["products", 0, 0], ["pricing", 0, 0]], [["api", "products"], ["api", "pricing"], ["products", "pricing"]]), { direction: "right" });
    const [, products, pricing] = v.modules;
    expect(products!.x).toBe(pricing!.x);
    expect(products!.y).toBeLessThan(pricing!.y);
    expect(crossings(v)).toEqual([]);
    expect([...siblingEdges(v)]).toEqual(["c3"]);
  });

  it("draws like an architect: one row per tier, frontend at the top, services side by side, data at the bottom, externals to the right", async () => {
    const types = await loadTypes(null);
    const v0: View = {
      id: "v",
      name: "V",
      type: "high-level",
      modules: [
        // Out of order on purpose: the rows come from the types, not the list.
        { id: "db", name: "Orders DB", type: "database", x: 0, y: 0 },
        { id: "stripe", name: "Stripe", type: "external", x: 0, y: 0 },
        { id: "orders", name: "Orders", type: "service", x: 0, y: 0 },
        { id: "web", name: "Web app", type: "frontend", x: 0, y: 0 },
        { id: "gw", name: "Gateway", type: "gateway", x: 0, y: 0 },
        { id: "api", name: "API", type: "api", x: 0, y: 0 },
        { id: "auth", name: "Auth", type: "auth", x: 0, y: 0 },
        { id: "catalogue", name: "Catalogue", type: "service", x: 0, y: 0 },
        { id: "jobs", name: "Jobs", type: "queue", x: 0, y: 0 },
        { id: "cache", name: "Cache", x: 0, y: 0 }, // untyped: one below what calls it
      ],
      connections: [
        ["web", "gw"], ["gw", "api"], ["api", "auth"], ["api", "orders"], ["api", "catalogue"],
        ["orders", "db"], ["orders", "jobs"], ["catalogue", "cache"], ["orders", "stripe"], ["catalogue", "orders"],
      ].map(([from, to], i) => ({ id: `c${i + 1}`, from: from!, to: to! })),
    };
    const hints = typeLayout(v0, types);
    expect([...hints.aside]).toEqual(["stripe"]);
    const v = await layoutView(v0, hints);
    const at = (id: string) => v.modules.find((m) => m.id === id)!;
    const ys = ["web", "gw", "api", "orders", "jobs", "db"].map((id) => at(id).y);
    expect([...ys].sort((p, q) => p - q)).toEqual(ys); // top to bottom by tier
    expect(new Set(ys).size).toBe(ys.length);
    // Services side by side in one row (Auth too), even when one calls another.
    expect(at("auth").y).toBe(at("orders").y);
    expect(at("catalogue").y).toBe(at("orders").y);
    // Rows evenly spaced.
    const gaps = ys.slice(1).map((y, i) => y - ys[i]!);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(10);
    // The untyped cache goes one row below its caller (with the queue).
    expect(at("cache").y).toBe(at("jobs").y);
    // The external sits right of everything else.
    const right = Math.max(...v.modules.filter((m) => m.id !== "stripe").map((m) => m.x + moduleSize(m, types.find((t) => t.id === m.type)).w));
    expect(at("stripe").x).toBeGreaterThan(right);
    expect(noOverlaps(v)).toBe(true);
    // Connections down the rows leave from the bottom and enter from the top.
    const rs = new Map(v.modules.map((m) => [m.id, { x: m.x, y: m.y, ...moduleSize(m, types.find((t) => t.id === m.type)) }] as const));
    const routes = routeAll(rs, v.connections.map((c) => ({ id: c.id, from: c.from, to: c.to, ...(c.bends ? { bends: c.bends } : {}) })));
    for (const c of v.connections.filter((x) => x.to !== "stripe" && at(x.from).y < at(x.to).y)) {
      const r = routes.get(c.id)!;
      expect([r.sourceSide, r.targetSide], `${c.from} -> ${c.to}`).toEqual(["bottom", "top"]);
    }
  });

  it("rows leave out tiers nobody uses, and a View with no types is layered by its connections", () => {
    const v = view([["a", 0, 0], ["b", 0, 0]], [["a", "b"]]);
    expect(rows(v, {})).toBeNull();
    expect(rows(v, { tiers: { a: 1, b: 6 } })).toEqual(new Map([["a", 0], ["b", 1]]));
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
    const y = (id: string) => v.modules.find((m) => m.id === id)!.y;
    expect(y("web")).toBeLessThan(y("api"));
    expect(y("api")).toBeLessThan(y("db"));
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
