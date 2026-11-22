import { describe, expect, it } from "vitest";
import { trailTo } from "../src/core/context.js";
import type { View } from "../src/core/schema.js";

// fix/navigation (Tony, 22 Nov 2026): stuck on API in Platform. The breadcrumb comes from the data:
// the modules whose linked_view_id is this View, up to the System Overview.
const view = (id: string, type: View["type"], links: string[] = []): View =>
  ({ id, name: id, type, modules: links.map((l, i) => ({ id: `${id}-m${i}`, name: l, type: "service", x: 0, y: 0, linked_view_id: l })), connections: [] }) as unknown as View;

describe("trailTo", () => {
  const platform = [
    view("api-repo", "repo"),
    view("seq-login", "high-level"), // a View drawn later, typed high-level: not the top
    view("system-overview", "high-level", ["frontend-repo", "api-repo"]),
    view("frontend-repo", "repo"),
  ];
  it("climbs to the System Overview, whatever else is typed high-level", () => {
    expect(trailTo(platform, "api-repo")).toEqual(["system-overview", "api-repo"]);
    expect(trailTo(platform, "system-overview")).toEqual(["system-overview"]);
  });
  it("goes through every level, shortest way up", () => {
    const vs = [...platform.filter((v) => v.id !== "api-repo"), view("api-repo", "repo", ["router"]), view("router", "sub-view"), view("deep", "sub-view", ["router"])];
    expect(trailTo(vs, "router")).toEqual(["system-overview", "api-repo", "router"]);
  });
  it("a View nothing links to is its own top; a cycle does not hang", () => {
    expect(trailTo(platform, "seq-login")).toEqual(["seq-login"]);
    const loop = [view("a", "sub-view", ["b"]), view("b", "sub-view", ["a"])];
    expect(trailTo(loop, "a")).toEqual(["a"]);
  });
});
