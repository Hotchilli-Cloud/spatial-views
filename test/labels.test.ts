import { describe, expect, it } from "vitest";
import { layoutView, typeLayout } from "../src/core/layout.js";
import { fitLabel, labelSize, routeAll, LABEL_MAX, type Rect, type XY } from "../src/core/route.js";
import type { View } from "../src/core/schema.js";
import { loadTypes } from "../src/core/types.js";

// Tony's test of the preview (22 Nov 2026): "s/writes" and "products.c" collided between Broker and Products.
const SHOP: View = {
  id: "shop",
  name: "Shop",
  type: "sub-view",
  modules: [
    { id: "api", name: "Catalogue API", type: "api", x: 0, y: 0 },
    { id: "products", name: "Products", type: "service", x: 0, y: 0 },
    { id: "broker", name: "Broker", type: "queue", x: 0, y: 0 },
    { id: "db", name: "Products DB", type: "database", x: 0, y: 0 },
    { id: "pricing", name: "Pricing", type: "service", x: 0, y: 0 },
  ],
  connections: [
    { id: "c1", from: "api", to: "products", label: "GET /products" },
    { id: "c2", from: "products", to: "db", label: "reads/writes" },
    { id: "c3", from: "products", to: "broker", label: "products.changed" },
    { id: "c4", from: "broker", to: "pricing", label: "products.changed" },
    { id: "c5", from: "pricing", to: "db", label: "reads" },
  ],
} as View;

const box = (x: number, y: number, w = 160, h = 44): Rect => ({ x, y, w, h });
const labelBox = (at: XY, text: string): Rect => {
  const { w, h } = labelSize(text);
  return { x: at.x - w / 2, y: at.y - h / 2, w, h };
};
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Lay a View out with the built-in types, route it, and return the modules' and labels' boxes. */
async function drawn(v: View) {
  const types = await loadTypes(null);
  const hints = typeLayout(v, types);
  const laid = await layoutView(v, hints);
  const rects = new Map(laid.modules.map((m) => [m.id, { x: m.x, y: m.y, ...hints.sizes.get(m.id)! }] as const));
  const routes = routeAll(rects, laid.connections.map((c) => ({ id: c.id, from: c.from, to: c.to, ...(c.label ? { label: c.label } : {}) })));
  const labels = laid.connections.map((c) => {
    const r = routes.get(c.id)!;
    return { id: c.id, box: labelBox(r.label!, r.labelText ?? c.label!) };
  });
  return { laid, rects, labels };
}

describe("edge labels", () => {
  it("never overlap each other or a module (Broker, Products, Products DB)", async () => {
    const { rects, labels } = await drawn(SHOP);
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) expect(overlap(a.box, b.box), `${a.id} and ${b.id}`).toBe(false);
      for (const [id, r] of rects) expect(overlap(a.box, r), `${a.id} on ${id}`).toBe(false);
    }
  });

  it("Broker, Products and Products DB lay out in tier order (service, queue, database)", async () => {
    const { laid } = await drawn(SHOP);
    const y = (id: string) => laid.modules.find((m) => m.id === id)!.y;
    expect(y("api")).toBeLessThan(y("products"));
    expect(y("products")).toBeLessThan(y("broker"));
    expect(y("broker")).toBeLessThan(y("db"));
  });

  it("two connections side by side keep their labels apart", () => {
    // Two parallel runs 30px apart: the labels would sit on top of each other at the middles.
    const rects = new Map([["a", box(0, 0)], ["b", box(0, 300)], ["c", box(40, 0, 40, 44)], ["d", box(40, 300, 40, 44)]]);
    const routes = routeAll(rects, [
      { id: "c1", from: "a", to: "b", label: "products.changed" },
      { id: "c2", from: "c", to: "d", label: "reads/writes" },
    ]);
    const a = labelBox(routes.get("c1")!.label!, "products.changed");
    const b = labelBox(routes.get("c2")!.label!, "reads/writes");
    expect(overlap(a, b)).toBe(false);
  });

  it("modules on top of each other (not laid out yet) still get a label each", () => {
    const rects = new Map([["a", box(0, 0)], ["b", box(0, 0)], ["c", box(0, 0)]]);
    const routes = routeAll(rects, [
      { id: "c1", from: "a", to: "b", label: "SQL" },
      { id: "c2", from: "b", to: "c", label: "order.placed" },
    ]);
    for (const id of ["c1", "c2"]) expect(routes.get(id)!.label).toBeDefined();
  });

  it("a long label is cut with an ellipsis; the full text stays on the connection", () => {
    expect(fitLabel("short")).toBe("short");
    const long = "publishes every catalogue change to the pricing service";
    const cut = fitLabel(long);
    expect(cut.length).toBe(LABEL_MAX);
    expect(cut.endsWith("…")).toBe(true);
    const rects = new Map([["a", box(0, 0)], ["b", box(600, 0)]]);
    const r = routeAll(rects, [{ id: "c1", from: "a", to: "b", label: long }]).get("c1")!;
    expect(r.labelText).toBe(cut);
    const plain = routeAll(rects, [{ id: "c1", from: "a", to: "b", label: "https" }]).get("c1")!;
    expect(plain.labelText).toBeUndefined();
  });
});
