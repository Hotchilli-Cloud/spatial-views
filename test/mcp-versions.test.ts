import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./mcp-helpers.js";

describe("MCP: list_versions, get_version, restore_version, name_version", () => {
  let h: Harness;
  beforeEach(async () => {
    h = await harness({ client: "claude-code" });
  });
  afterEach(async () => h.close());

  it("versions every AI save as the client, and restores as a new version", async () => {
    // The harness saved v1 as a person.
    await h.data("name_version", { view: "high-level", name: "before pre-audit" });
    await h.call("add_module", { view: "high-level", name: "Queue", x: 720, y: 0 });
    const list = await h.data("list_versions", { view: "High Level" });
    expect(list.map((v: { n: number }) => v.n)).toEqual([2, 1]);
    expect(list[0]).toMatchObject({ by: "claude-code", summary: expect.stringContaining("1 module added") });
    expect(list[1]).toMatchObject({ by: "human", name: "before pre-audit" });

    const xml = (await h.call("get_version", { view: "high-level", n: 1 })).text;
    expect(xml).toContain("API Gateway");
    expect(xml).not.toContain("Queue");
    expect((await h.data("get_version", { view: "high-level", n: 2, format: "json" })).data.modules).toHaveLength(4);

    const r = await h.call("restore_version", { view: "high-level", n: 1 });
    expect(r.isError).toBe(false);
    expect((await h.spatial.views.get("high-level")).modules).toHaveLength(3);
    const after = await h.data("list_versions", { view: "high-level" });
    expect(after[0]).toMatchObject({ n: 3, restored_from: 1, summary: "restored from v1", by: "claude-code" });
  });

  it("names a version by number, and refuses a missing target", async () => {
    await h.call("add_module", { view: "high-level", name: "Queue", x: 720, y: 0 });
    expect(await h.data("name_version", { view: "high-level", n: 1, name: "before AI tidy" })).toMatchObject({ n: 1, name: "before AI tidy" });
    expect((await h.call("list_versions", {})).isError).toBe(true);
    expect((await h.call("list_versions", { view: "high-level", doc: "docs/a.md" })).isError).toBe(true);
    expect((await h.call("restore_version", { view: "high-level", n: 99 })).isError).toBe(true);
  });

  it("does Docs too", async () => {
    await h.spatial.docs.write("docs/prd.md", "# PRD\n");
    await h.spatial.docs.write("docs/prd.md", "# PRD\nv2\n");
    expect((await h.data("list_versions", { doc: "docs/prd.md" })).map((v: { n: number }) => v.n)).toEqual([2, 1]);
    expect((await h.call("get_version", { doc: "docs/prd.md", n: 1 })).text).toBe("# PRD\n");
    await h.call("restore_version", { doc: "docs/prd.md", n: 1 });
    expect(await h.spatial.docs.read("docs/prd.md")).toBe("# PRD\n");
  });
});

describe("MCP: restore_version with approvals on", () => {
  it("waits in Approvals like any other AI write", async () => {
    const h = await harness({ approvals: true, client: "cursor" });
    try {
      await h.spatial.views.save({ ...(await h.spatial.views.get("high-level")), name: "High Level 2" });
      const r = await h.call("restore_version", { view: "high-level", n: 1 });
      expect(r.text).toContain("pending in Approvals");
      expect((await h.spatial.views.get("high-level")).name).toBe("High Level 2");
      // Naming is not a change to the View: it lands at once.
      expect((await h.data("name_version", { view: "high-level", n: 1, name: "baseline" })).name).toBe("baseline");
    } finally {
      await h.close();
    }
  });
});
