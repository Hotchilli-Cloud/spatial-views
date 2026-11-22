import { readFile, stat } from "node:fs/promises";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harness, type Harness } from "./mcp-helpers.js";

let h: Harness;
afterEach(async () => h.close());

const exists = (p: string) => stat(p).then(() => true, () => false);

describe("read and show", () => {
  beforeEach(async () => (h = await harness()));

  it("list_views returns summaries", async () => {
    expect(await h.data("list_views")).toEqual([
      { id: "api-internals", name: "API internals", type: "sub-view", modules: 4 },
      { id: "high-level", name: "High Level", type: "high-level", modules: 3 },
    ]);
  });

  it("get_view serves XML by default and JSON with format=json", async () => {
    const xml = (await h.call("get_view", { view: "High Level" })).text;
    expect(xml.startsWith(`<View Id="high-level" Name="High Level" Type="high-level">`)).toBe(true);
    expect(xml).toContain(`<Connection GoTo="API Gateway" Value="https"/>`);
    const json = await h.data("get_view", { view: "high-level", format: "json" });
    expect(json.modules).toHaveLength(3);
    expect((await h.call("get_view", { view: "nope" })).isError).toBe(true);
  });

  it("open_view writes the hand-off file the canvas follows", async () => {
    expect((await h.call("open_view", { view: "API internals" })).isError).toBe(false);
    const open = JSON.parse(await readFile(join(h.root, ".spatial-local/open.json"), "utf8"));
    expect(open.view_id).toBe("api-internals");
  });
});

describe("draw", () => {
  beforeEach(async () => (h = await harness()));

  it("create_view makes an empty View, and from_module links it as a sub-view", async () => {
    const r = await h.call("create_view", { name: "Database schema", from_module: "Database" });
    expect(r.text).toContain("linked from Database");
    expect(await h.spatial.views.get("database-schema")).toMatchObject({ type: "sub-view", modules: [] });
    expect((await h.spatial.views.get("high-level")).modules[2]?.linked_view_id).toBe("database-schema");
    expect((await h.call("create_view", { name: "x", id: "high-level" })).isError).toBe(true);
  });

  it("add_module places modules in free slots (layout: keep), or where asked", async () => {
    await h.call("add_module", { view: "high-level", name: "Queue", layout: "keep" });
    await h.call("add_module", { view: "high-level", name: "Worker", x: 10, y: 20, description: "jobs" });
    const v = await h.spatial.views.get("high-level");
    expect(v.modules[3]).toEqual({ id: "queue", name: "Queue", x: 720, y: 0 });
    expect(v.modules[4]).toEqual({ id: "worker", name: "Worker", x: 10, y: 20, description: "jobs" });
    expect((await h.call("add_module", { view: "high-level", name: "Dup", id: "web" })).isError).toBe(true);
  });

  it("connect joins two modules by name or id, with a label", async () => {
    const r = await h.call("connect", { view: "high-level", from: "Web App", to: "db", label: "reads" });
    expect(r.text).toContain("(c3)");
    expect((await h.spatial.views.get("high-level")).connections[2]).toEqual({ id: "c3", from: "web", to: "db", label: "reads" });
    expect((await h.call("connect", { view: "high-level", from: "web", to: "nowhere" })).isError).toBe(true);
  });

  it("move_module sets the position", async () => {
    await h.call("move_module", { module: "Router", x: 12.4, y: -30.6 });
    expect((await h.spatial.views.get("api-internals")).modules[0]).toMatchObject({ x: 12, y: -31 });
  });

  it("update_module renames and sets or clears the description", async () => {
    await h.call("update_module", { module: "db", name: "Postgres", description: "primary store" });
    expect((await h.spatial.views.get("high-level")).modules[2]).toMatchObject({ name: "Postgres", description: "primary store" });
    await h.call("update_module", { module: "db", description: "" });
    expect((await h.spatial.views.get("high-level")).modules[2]?.description).toBeUndefined();
    expect((await h.call("update_module", { module: "db", name: " " })).isError).toBe(true);
  });

  it("remove takes a module with its connections, a connection, or (confirmed) a View", async () => {
    await h.call("remove", { view: "api-internals", module: "Limiter" });
    let v = await h.spatial.views.get("api-internals");
    expect(v.modules.map((m) => m.id)).toEqual(["router", "handlers", "cache"]);
    expect(v.connections.map((c) => c.id)).toEqual(["c3"]);
    await h.call("remove", { view: "api-internals", connection: "c3" });
    v = await h.spatial.views.get("api-internals");
    expect(v.connections).toEqual([]);
    const refused = await h.call("remove", { view: "api-internals" });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain(`confirm_view: "api-internals"`);
    await h.call("remove", { view: "api-internals", confirm_view: "api-internals" });
    expect(await h.spatial.views.has("api-internals")).toBe(false);
  });

  it("add_file_pointer records repo-relative files, once, and refuses paths outside the repo", async () => {
    await h.call("add_file_pointer", { module: "Router", path: "src/router.ts" });
    await h.call("add_file_pointer", { module: "Router", path: join(h.root, "src/router.ts") });
    expect((await h.spatial.views.get("api-internals")).modules[0]?.files).toEqual(["src/router.ts"]);
    expect((await h.call("add_file_pointer", { module: "Router", path: "../elsewhere.ts" })).isError).toBe(true);
    const xml = (await h.call("get_view", { view: "api-internals" })).text;
    expect(xml).toContain(`<File Path="src/router.ts"/>`);
  });
});

describe("Gaps without OpenSpec", () => {
  beforeEach(async () => (h = await harness()));

  it("create_gap makes a plain Gap file from selected modules", async () => {
    const gap = await h.data("create_gap", {
      title: "Add rate limiting",
      intent: "stop abuse",
      view: "API internals",
      modules: ["Router", "limiter", "Router"],
      milestone: "M0",
    });
    expect(gap).toEqual({
      id: "add-rate-limiting",
      title: "Add rate limiting",
      intent: "stop abuse",
      view_id: "api-internals",
      module_ids: ["router", "limiter"],
      state: "open",
      milestone: "M0",
    });
    expect(JSON.parse(await readFile(join(h.root, ".spatial/gaps/add-rate-limiting.json"), "utf8"))).toEqual(gap);
    expect(await exists(join(h.root, "openspec"))).toBe(false);
    expect((await h.call("create_gap", { title: "x", view: "high-level", modules: ["nope"] })).isError).toBe(true);
  });

  it("list_gaps filters by View, state and milestone", async () => {
    await h.data("create_gap", { title: "One", view: "high-level", modules: ["web"], milestone: "M0" });
    await h.data("create_gap", { title: "Two", view: "api-internals", modules: ["cache"] });
    expect((await h.data<any[]>("list_gaps")).map((g) => g.id)).toEqual(["one", "two"]);
    expect((await h.data<any[]>("list_gaps", { view: "API internals" })).map((g) => g.id)).toEqual(["two"]);
    expect((await h.data<any[]>("list_gaps", { milestone: "M0" })).map((g) => g.id)).toEqual(["one"]);
    expect(await h.data("list_gaps", { state: "done" })).toEqual([]);
  });

  it("update_gap changes state, title, milestone and modules", async () => {
    await h.data("create_gap", { title: "One", view: "high-level", modules: ["web"], milestone: "M0" });
    const g = await h.data("update_gap", { gap: "One", state: "building", title: "One more", milestone: "", modules: ["api", "db"] });
    expect(g).toMatchObject({ id: "one", title: "One more", state: "building", module_ids: ["api", "db"] });
    expect(g.milestone).toBeUndefined();
    expect((await h.call("update_gap", { gap: "one", state: "done" })).isError).toBe(false);
    expect((await h.call("update_gap", { gap: "missing" })).isError).toBe(true);
  });
});

describe("Gaps with OpenSpec", () => {
  beforeEach(async () => (h = await harness({ openspec: true })));

  it("create_gap also creates the change folder and pins it to the Gap", async () => {
    const gap = await h.data("create_gap", { title: "Add rate limiting", intent: "stop abuse", view: "api-internals", modules: ["Limiter"] });
    expect(gap.openspec_change).toBe("add-rate-limiting");
    const proposal = await readFile(join(h.root, "openspec/changes/add-rate-limiting/proposal.md"), "utf8");
    expect(proposal).toContain("## Why\nstop abuse");
    expect(proposal).toContain("- Limiter (View: API internals)");
    expect(await exists(join(h.root, "openspec/changes/add-rate-limiting/tasks.md"))).toBe(true);
    expect(await h.data("list_pins", { gap: "add-rate-limiting" })).toEqual([
      { path: "openspec/changes/add-rate-limiting", kind: "gap", gap_id: "add-rate-limiting" },
    ]);
    const plain = await h.data("create_gap", { title: "No spec", view: "high-level", modules: ["web"], openspec: false });
    expect(plain.openspec_change).toBeUndefined();
  });

  it("the Gap follows its change: tasks ticked is building, archived is done", async () => {
    await h.data("create_gap", { title: "Add rate limiting", view: "api-internals", modules: ["Limiter"] });
    const change = join(h.root, "openspec/changes/add-rate-limiting");
    expect((await h.call("update_gap", { gap: "add-rate-limiting", state: "done" })).text).toContain("archive");

    await h.write("openspec/changes/add-rate-limiting/tasks.md", "## 1. Implementation\n- [x] 1.1 limiter\n- [ ] 1.2 tests\n");
    expect((await h.data<any[]>("list_gaps"))[0].state).toBe("building");

    await h.write("openspec/changes/archive/.keep", "");
    await rename(change, join(h.root, "openspec/changes/archive/2026-11-21-add-rate-limiting"));
    expect((await h.data<any[]>("list_gaps"))[0].state).toBe("done");
    expect((await h.spatial.gaps.get("add-rate-limiting")).state).toBe("done");
  });
});

describe("pins", () => {
  beforeEach(async () => (h = await harness({ openspec: true })));

  it("pin maps a path to a View, module, Feature or Gap, once; unpin removes it", async () => {
    await h.write("docs/prd.md", "# PRD\n");
    const v = await h.spatial.views.get("api-internals");
    await h.spatial.views.save({ ...v, features: [{ id: "edge", name: "Edge", module_ids: ["router", "limiter"] }] });
    await h.data("create_gap", { title: "G", view: "api-internals", modules: ["cache"], openspec: false });

    expect((await h.call("pin", { path: "docs/prd.md", view: "High Level" })).text).toBe("pinned docs/prd.md to View High Level");
    expect((await h.call("pin", { path: "openspec/specs/routing/spec.md", module: "Router" })).isError).toBe(false);
    expect((await h.call("pin", { path: "openspec/specs/routing/spec.md", module: "Router" })).text).toContain("already pinned");
    expect((await h.call("pin", { path: "docs/prd.md", feature: "Edge" })).isError).toBe(false);
    expect((await h.call("pin", { path: "docs/prd.md", gap: "G" })).isError).toBe(false);

    expect(await h.data("list_pins", { module: "router" })).toEqual([
      { path: "openspec/specs/routing/spec.md", kind: "module", view_id: "api-internals", module_id: "router" },
    ]);
    expect((await h.data<any[]>("list_pins")).length).toBe(4);
    expect((await h.data<any[]>("list_pins", { path: "openspec" })).length).toBe(1);
    expect((await h.data<any[]>("list_pins", { view: "api-internals" })).length).toBe(2);

    expect((await h.call("pin", { path: "docs/prd.md", view: "High Level", unpin: true })).text).toContain("unpinned");
    expect((await h.data<any[]>("list_pins")).length).toBe(3);
    const file = JSON.parse(await readFile(join(h.root, ".spatial/pins.json"), "utf8"));
    expect(file.pins).toHaveLength(3);
    expect(await readFile(join(h.root, "docs/prd.md"), "utf8")).toBe("# PRD\n");
  });

  it("refuses a missing path, a path outside the repo, and no target", async () => {
    expect((await h.call("pin", { path: "docs/nope.md", view: "high-level" })).text).toContain("does not exist");
    expect((await h.call("pin", { path: "../x.md", view: "high-level" })).text).toContain("outside the repo");
    expect((await h.call("pin", { path: "openspec/project.md" })).isError).toBe(true);
  });
});

describe("get_context", () => {
  beforeEach(async () => (h = await harness({ openspec: true })));

  it("serves the Big Picture, the path, the scope and the pinned text, as XML with a token count", async () => {
    await h.call("add_file_pointer", { module: "Limiter", path: "src/limiter.ts" });
    await h.call("pin", { path: "openspec/specs/routing/spec.md", module: "Router" });
    await h.call("pin", { path: "openspec/specs/caching/spec.md", module: "Cache" }); // not in the Gap
    await h.data("create_gap", { title: "Add rate limiting", intent: "stop abuse", view: "api-internals", modules: ["Router", "Limiter"] });

    const xml = (await h.call("get_context", { gap: "Add rate limiting" })).text;
    expect(xml).toMatch(/^<Context Gap="add-rate-limiting" Tokens="\d+">/);
    expect(xml).toContain(`<Gap Id="add-rate-limiting" Title="Add rate limiting" State="open" OpenSpecChange="add-rate-limiting">`);
    expect(xml).toContain(`<Intent>stop abuse</Intent>`);
    expect(xml).toContain(`<BigPicture>\n    <View Id="high-level"`);
    expect(xml).toContain(`<Step View="High Level" ViewId="high-level" Module="API Gateway" ModuleId="api"/>`);
    expect(xml).toContain(`<Module Id="limiter" Name="Limiter">\n      <File Path="src/limiter.ts"/>`);
    expect(xml).toContain(`<Connection GoTo="Limiter"/>`);
    expect(xml).toContain(`<Connection GoTo="Handlers" Outside="true"/>`);
    expect(xml).toContain(`<Doc Path="openspec/specs/routing/spec.md" Kind="spec" PinnedTo="module:router">`);
    expect(xml).toContain("The router SHALL route.");
    expect(xml).toContain(`<Doc Path="openspec/changes/add-rate-limiting" Kind="change" PinnedTo="gap:add-rate-limiting">`);
    expect(xml).toContain(`<File Path="openspec/changes/add-rate-limiting/proposal.md">`);
    expect(xml).not.toContain("caching/spec.md");
    expect(xml).not.toContain(`Name="Cache"`); // on the View, but not in the Gap or next to it
  });

  it("format=json carries the same, and the pinned change still reads after it is archived", async () => {
    await h.data("create_gap", { title: "Cache it", view: "api-internals", modules: ["Cache"] });
    await h.write("openspec/changes/archive/.keep", "");
    await rename(join(h.root, "openspec/changes/cache-it"), join(h.root, "openspec/changes/archive/2026-11-21-cache-it"));
    const ctx = await h.data("get_context", { gap: "cache-it", format: "json" });
    expect(ctx.gap.state).toBe("done");
    expect(ctx.tokens).toBeGreaterThan(0);
    expect(ctx.path).toEqual([{ view_id: "high-level", view_name: "High Level", module_id: "api", module_name: "API Gateway" }]);
    expect(ctx.connections).toEqual([
      { from: "handlers", to: "cache", from_name: "Handlers", to_name: "Cache", label: "read", outside: true },
    ]);
    expect(ctx.docs[0].files[0].path).toBe("openspec/changes/archive/2026-11-21-cache-it/proposal.md");
  });

  it("a Gap on the top View has no separate Big Picture, and a missing Gap is an error", async () => {
    await h.data("create_gap", { title: "Top", view: "high-level", modules: ["web"], openspec: false });
    const xml = (await h.call("get_context", { gap: "top" })).text;
    expect(xml).not.toContain("<BigPicture>");
    expect(xml).not.toContain("<Path>");
    expect((await h.call("get_context", { gap: "none" })).isError).toBe(true);
  });
});

describe("import_docs", () => {
  beforeEach(async () => (h = await harness({ openspec: true })));

  const FLOW = "# Design\n\n## Request path\n\n```mermaid\nflowchart LR\n  client[Client] -->|https| gw(Gateway)\n  gw --> svc[Service]\n```\n";

  it("reports the docs, the OpenSpec folders and the flowcharts, and adds the folder as a source", async () => {
    await h.write("design/overview.md", FLOW);
    await h.write("design/notes/plain.md", "# Notes\n");
    const r = await h.data("import_docs", { path: "design" });
    expect(r).toEqual({
      source: "design",
      docs: ["design/notes/plain.md", "design/overview.md"],
      flowcharts: [{ source: "design/overview.md#1", title: "Request path" }],
      draft_views: [],
    });
    expect((await h.spatial.pins.read()).sources).toEqual(["design"]);

    await h.data("create_gap", { title: "Archived one", view: "high-level", modules: ["web"] });
    const os = await h.data("import_docs", { path: "openspec" });
    expect(os.openspec).toEqual({ specs: 2, changes: 1, archived: 0 });
    expect((await h.spatial.pins.read()).sources).toEqual(["design"]);
  });

  it("draft_views turns each flowchart into a draft View, once", async () => {
    await h.write("design/overview.md", FLOW);
    const r = await h.data("import_docs", { path: "design", draft_views: true });
    expect(r.draft_views).toHaveLength(1);
    const v = await h.spatial.views.get(r.draft_views[0]);
    expect(v).toMatchObject({ name: "Request path", draft: true, source: "design/overview.md#1" });
    expect(v.modules.map((m) => m.name)).toEqual(["Client", "Gateway", "Service"]);
    expect(v.connections).toEqual([
      { id: "c1", from: "client", to: "gw", label: "https" },
      { id: "c2", from: "gw", to: "svc" },
    ]);
    const again = await h.data("import_docs", { path: "design", draft_views: true });
    expect(again.draft_views).toEqual(r.draft_views);
    expect((await h.data<any[]>("list_views")).length).toBe(3);
  });

  it("refuses a file or a folder outside the repo", async () => {
    await h.write("design/overview.md", FLOW);
    expect((await h.call("import_docs", { path: "design/overview.md" })).text).toContain("not a folder");
    expect((await h.call("import_docs", { path: "../" })).isError).toBe(true);
  });
});
