import { describe, expect, it } from "vitest";
import type { TreeItem } from "../src/app/api.js";
import { diagramTree } from "../src/app/diagram-tree.js";

const v = (ref: string, links: string[] = [], view_type = "sub-view"): TreeItem => ({ kind: "view", ref, name: ref, folder: "diagrams", view_type, links });
const rows = (r: { item: TreeItem; depth: number }[]) => r.map((x) => `${"-".repeat(x.depth)}${x.item.ref}`);

describe("the Diagrams tree", () => {
  it("is the System Overview, its Sub Views by link, and the rest under Other", () => {
    const views = [v("billing"), v("api", ["db", "billing"]), v("db"), v("system-overview", ["api", "web"], "high-level"), v("web"), v("scratch", ["notes"]), v("notes")];
    const t = diagramTree(views, "system-overview");
    expect(rows(t.main)).toEqual(["system-overview", "-api", "--db", "--billing", "-web"]);
    // scratch is a root of Other; notes sits under it, not on its own.
    expect(rows(t.other)).toEqual(["scratch", "-notes"]);
    expect(t.main[0]!.children).toBe(2);
  });

  it("never goes round a loop, skips missing Views, and Other doesn't list System Overview Views again", () => {
    const views = [v("system-overview", ["a", "gone"], "high-level"), v("a", ["system-overview", "b"]), v("b", ["a"]), v("lost", ["a"])];
    const t = diagramTree(views, null);
    expect(rows(t.main)).toEqual(["system-overview", "-a", "--b"]);
    expect(rows(t.other)).toEqual(["lost"]);
  });

  it("uses the server's root View when it has one", () => {
    const t = diagramTree([v("system-overview", [], "high-level"), v("root", ["system-overview"])], "root");
    expect(rows(t.main)).toEqual(["root", "-system-overview"]);
    expect(t.other).toEqual([]);
  });
});
