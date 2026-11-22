import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { diffText, diffView } from "../src/core/diff.js";
import { agentName, approvalTitle, approveItem, decideChange, denyItem, ApprovalStore, writeSettings } from "../src/core/approvals.js";
import type { Approval, View } from "../src/core/schema.js";
import { TOOL_NAMES } from "../src/mcp/server.js";
import { globalHarness, harness, type Harness } from "./mcp-helpers.js";
import { Spatial } from "../src/core/storage.js";
import { FolderStore } from "../src/core/storage/folder.js";

let h: Harness;
afterEach(async () => h?.close());

const onDisk = async (root: string, rel: string) => readFile(join(root, rel), "utf8").catch(() => null);
const approvals = async (root: string): Promise<Approval[]> => new ApprovalStore(join(root, ".spatial")).list();

describe("approvals belong to the active project", () => {
  it("a home project's writes wait in projects/<slug>/approvals/, and each project has its own", async () => {
    const g = await globalHarness({ approvals: true });
    try {
      await g.data("create_project", { name: "Shop" });
      const shop = join(g.home, "projects", "shop");
      // A new project: nobody has approved its System Overview yet, so the AI draws on it directly.
      const first = await g.call("add_module", { view: "system-overview", name: "Web", id: "web" });
      expect(first.text).not.toMatch(/pending in Approvals/);
      expect(await onDisk(shop, "views/system-overview.json")).toMatch(/"web"/);
      expect(await new ApprovalStore(shop).list()).toEqual([]);
      // A person saves it on the canvas: now it is approved content, and the AI's next change waits.
      const live = new Spatial(shop, { dataDir: shop, mode: "home", ref: { storage: FolderStore.single({ dataDir: shop, slug: "shop" }), project: "shop" } });
      await live.views.save({ ...(await live.views.get("system-overview")), name: "Shop overview" });
      const add = await g.call("add_module", { view: "system-overview", name: "Queue", id: "queue" });
      expect(add.text).toMatch(/pending in Approvals as a_\w+/);
      const [p, ...more] = await new ApprovalStore(shop).list();
      expect(more).toEqual([]);
      expect(p!.changes.map((c) => `${c.op} ${c.target} ${c.ref}`)).toEqual(["update view system-overview"]);
      expect(await readdir(join(shop, "approvals"))).toEqual([`${p!.id}.json`]);
      // The live View is untouched until a person approves it.
      expect(await onDisk(shop, "views/system-overview.json")).not.toMatch(/queue/);
      expect((await g.data("get_approval", {})).id).toBe(p!.id);

      await g.data("create_project", { name: "Blog" });
      expect(await g.data("list_approvals", {})).toEqual([]);
      await g.call("use_project", { project: "shop" });
      expect((await g.data("list_approvals", {})).map((x: { id: string }) => x.id)).toEqual([p!.id]);
    } finally {
      await g.close();
    }
  });
});

describe("approval recording", () => {
  it("every MCP write to approved content lands at once in one pending Approval; the live View files are not touched; new content goes live", async () => {
    h = await harness({ approvals: true, client: "cursor", openspec: true });
    const before = await onDisk(h.root, ".spatial/views/high-level.json");

    const add = await h.call("add_module", { view: "high-level", name: "Queue", id: "queue" });
    expect(add.isError).toBe(false);
    expect(add.text).toMatch(/pending in Approvals as a_\w+: not live until a person approves it/);
    await h.call("connect", { view: "high-level", from: "api", to: "queue", label: "orders" });
    await h.call("update_module", { module: "db", name: "Postgres" });
    await h.call("remove", { view: "api-internals", module: "cache" });
    await h.call("create_view", { name: "Queue internals", from_module: "queue", in_view: "high-level" });
    await h.call("pin", { path: "openspec/specs/routing/spec.md", module: "router", view: "api-internals" });
    const gap = await h.data("create_gap", { title: "Add a queue", view: "high-level", modules: ["queue"] });

    // Live: the Views a person approved are unchanged.
    expect(await onDisk(h.root, ".spatial/views/high-level.json")).toBe(before);
    // New content has never been approved, so it is written directly: the new View, the Gap and its docs.
    expect(await h.spatial.views.has("queue-internals")).toBe(true);
    expect(await h.spatial.gaps.has(gap.id)).toBe(true);
    expect(await onDisk(h.root, `openspec/changes/${gap.id}/proposal.md`)).toMatch(/^# Add a queue/);
    // A pin on an approved View waits.
    expect((await h.spatial.pins.read()).pins).toEqual([]);

    // One Approval item for the run, in .spatial/approvals/<id>.json, by the IDE, named from its changes.
    const [p, ...more] = await approvals(h.root);
    expect(more).toEqual([]);
    expect(p).toMatchObject({ status: "pending", author: "cursor", title: "Cursor: 2 amended Views, 1 new pin map" });
    expect(p!.id).toMatch(/^a_/);
    expect(await stat(join(h.root, ".spatial", "approvals", `${p!.id}.json`))).toBeTruthy();
    const refs = p!.changes.map((c) => `${c.target}:${c.ref}:${c.op}`);
    expect(refs.sort()).toEqual(["pins:pins:create", "view:api-internals:update", "view:high-level:update"]);
    // Writes to the same View fold into one change, keeping the tools that made it.
    const hl = p!.changes.find((c) => c.ref === "high-level")!;
    expect(hl.tools).toEqual(["add_module", "connect", "update_module", "create_view"]);
    expect((hl.before as View).modules.map((m) => m.id)).toEqual(["web", "api", "db"]);
    expect((hl.after as View).modules.find((m) => m.id === "queue")?.linked_view_id).toBe("queue-internals");

    // The agent's own reads see the Approval on top of the live files.
    const v = await h.data<View>("get_view", { view: "high-level", format: "json" });
    expect(v.modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Postgres", "Queue"]);
    expect((await h.data("list_gaps")).map((g: { id: string }) => g.id)).toEqual([gap.id]);
  });

  it("a View made then removed leaves no Approval", async () => {
    h = await harness({ approvals: true });
    await h.call("create_view", { name: "Scratch" });
    await h.call("remove", { view: "scratch", confirm_view: "scratch" });
    expect(await approvals(h.root)).toEqual([]);
  });

  it("an AI write that changes nothing, or is put back, makes no Approval (an audit that changes nothing creates nothing)", async () => {
    h = await harness({ approvals: true });
    const same = await h.call("update_module", { module: "web", in_view: "high-level", name: "Web App" });
    expect(same.isError).toBe(false);
    expect(same.text).not.toMatch(/pending in Approvals/);
    expect(await approvals(h.root)).toEqual([]);
    // Renamed, then renamed back: the Approval it opened goes again.
    await h.call("update_module", { module: "web", in_view: "high-level", name: "Website" });
    expect(await approvals(h.root)).toHaveLength(1);
    await h.call("update_module", { module: "web", in_view: "high-level", name: "Web App" });
    expect(await approvals(h.root)).toEqual([]);
  });

  it("a View the AI made and nobody has approved takes AI writes directly; once approved, they wait", async () => {
    h = await harness({ approvals: true });
    await h.call("create_view", { name: "Queue internals", id: "queue-internals" });
    await h.call("add_module", { view: "queue-internals", name: "Consumer" });
    const more = await h.call("add_module", { view: "queue-internals", name: "Dead letters" });
    expect(more.text).not.toMatch(/pending in Approvals/);
    expect((await h.spatial.views.get("queue-internals")).modules.map((m) => m.name)).toEqual(["Consumer", "Dead letters"]);
    expect(await approvals(h.root)).toEqual([]);
    // A person approves it (here: an AI change to it, approved); from then on the AI's writes wait.
    await h.spatial.views.save({ ...(await h.spatial.views.get("queue-internals")), name: "Queues" }, { by: "test", note: "approved a_x" });
    const after = await h.call("add_module", { view: "queue-internals", name: "Retry" });
    expect(after.text).toMatch(/pending in Approvals/);
    expect((await h.spatial.views.get("queue-internals")).modules.map((m) => m.name)).not.toContain("Retry");
  });

  it("no send step: one item per agent run, pending at once; once decided, the next write opens a new one", async () => {
    h = await harness({ approvals: true });
    const tools: readonly string[] = TOOL_NAMES;
    expect(tools).toEqual(expect.arrayContaining(["list_approvals", "get_approval"]));
    expect(tools.filter((t) => /submit|proposal/.test(t))).toEqual([]);

    await h.call("add_module", { view: "high-level", name: "Queue" });
    await h.call("create_view", { name: "Queue internals" });
    const [first] = await h.data("list_approvals", { status: "pending" });
    // The new View went live; only the change to the approved one waits.
    expect(first).toMatchObject({ status: "pending", title: "Test: 1 amended View", views: ["high-level"] });
    expect(await h.data("get_approval")).toMatchObject({ id: first.id, outcome: "pending: waiting for a person to approve or deny it" });

    await denyItem(new ApprovalStore(h.spatial.dataDir), first.id);
    await h.call("add_module", { view: "high-level", name: "Cache" });
    const all = await approvals(h.root);
    expect(all.map((p) => p.status).sort()).toEqual(["denied", "pending"]);
    const next = all.find((p) => p.status === "pending")!;
    // The new item starts from the live View, not the denied one.
    expect((next.changes[0]!.after as View).modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Database", "Cache"]);
    expect((await h.data("list_approvals", { status: "denied" })).map((p: { id: string }) => p.id)).toEqual([first.id]);
  });

  it("the item reads as the agent and what it changed", () => {
    expect(agentName("cursor")).toBe("Cursor");
    expect(agentName("claude-code")).toBe("Claude Code");
    expect(agentName("my_tool")).toBe("My Tool");
    expect(
      approvalTitle("cursor", [
        { target: "view", op: "create" },
        { target: "doc", op: "update" },
        { target: "view", op: "create" },
      ]),
    ).toBe("Cursor: 2 new Views, 1 amended Doc");
  });

  it("apply directly (the M0 behaviour) writes straight away and makes no approval", async () => {
    h = await harness({ approvals: true });
    await writeSettings(h.spatial.dataDir, { ai_changes: "direct" });
    const r = await h.call("add_module", { view: "high-level", name: "Queue" });
    expect(r.text).not.toMatch(/approval/);
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.name)).toContain("Queue");
    expect(await approvals(h.root)).toEqual([]);
  });
});

describe("review: approve, deny and per-change decisions", () => {
  /** A pending Approval: a module on high-level, a module gone from api-internals (both approved content). */
  async function pending() {
    h = await harness({ approvals: true, openspec: true });
    await h.call("add_module", { view: "high-level", name: "Queue", id: "queue" });
    await h.call("remove", { view: "api-internals", module: "cache" });
    const p = await h.data("get_approval");
    return { id: p.id as string, store: new ApprovalStore(h.spatial.dataDir) };
  }

  it("approve applies everything, and get_approval tells the agent", async () => {
    const { id, store } = await pending();
    const p = await approveItem(h.spatial, store, id, "looks right");
    expect(p.status).toBe("approved");
    expect(p.changes.every((c) => c.decision === "approved")).toBe(true);
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.id)).toContain("queue");
    expect((await h.spatial.views.get("api-internals")).modules.map((m) => m.id)).not.toContain("cache");
    const seen = await h.data("get_approval", { id });
    expect(seen).toMatchObject({ status: "approved", outcome: "approved: every change is live", note: "looks right" });
  });

  it("approve is all or nothing: a failure part-way puts back every file already written", async () => {
    const { id, store } = await pending();
    const hl = await onDisk(h.root, ".spatial/views/high-level.json");
    // api-internals' new version is written after high-level's files: make its folder impossible to make.
    await rm(join(h.root, ".spatial", "views", "api-internals"), { recursive: true });
    await writeFile(join(h.root, ".spatial", "views", "api-internals"), "not a folder");
    await expect(approveItem(h.spatial, store, id)).rejects.toThrow(/nothing changed/);
    expect(await onDisk(h.root, ".spatial/views/high-level.json")).toBe(hl);
    expect((await h.spatial.views.get("api-internals")).modules.map((m) => m.id)).toContain("cache");
    expect((await store.get(id)).status).toBe("pending");
    // No temp files left behind.
    const left = await readdir(join(h.root, ".spatial", "views"));
    expect(left.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("approve refuses, and writes nothing, when a View changed since the Approval was made", async () => {
    const { id, store } = await pending();
    const v = await h.spatial.views.get("high-level");
    await h.spatial.views.save({ ...v, name: "High Level (edited)" });
    await expect(approveItem(h.spatial, store, id)).rejects.toThrow(/changed since the Approval was made.*view high-level/);
    expect((await h.spatial.views.get("api-internals")).modules.map((m) => m.id)).toContain("cache");
  });

  it("deny discards it: the Views are untouched", async () => {
    const { id, store } = await pending();
    const files = async () =>
      Promise.all(["high-level", "api-internals"].map((v) => onDisk(h.root, `.spatial/views/${v}.json`)));
    const was = await files();
    const p = await denyItem(store, id, "not now");
    expect(p.status).toBe("denied");
    expect(await files()).toEqual(was);
    expect(await h.data("get_approval", { id })).toMatchObject({ outcome: "denied: nothing was applied", note: "not now" });
    await expect(approveItem(h.spatial, store, id)).rejects.toThrow(/already denied/);
  });

  it("per change: a denied change is left out when the rest is approved", async () => {
    const { id, store } = await pending();
    const p0 = await store.get(id);
    const internals = p0.changes.find((c) => c.ref === "api-internals")!;
    await decideChange(store, id, internals.id, "denied");
    const p = await approveItem(h.spatial, store, id);
    expect(p.changes.find((c) => c.id === internals.id)!.decision).toBe("denied");
    expect((await h.spatial.views.get("api-internals")).modules.map((m) => m.id)).toContain("cache");
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.id)).toContain("queue");
    expect((await h.data("get_approval", { id })).outcome).toMatch(/^approved in part: \d+ applied, 1 denied$/);
    // Every change denied: approve says to deny instead.
    const { id: id2, store: s2 } = await pending();
    for (const c of (await s2.get(id2)).changes) await decideChange(s2, id2, c.id, "denied");
    await expect(approveItem(h.spatial, s2, id2)).rejects.toThrow(/deny the Approval instead/);
  });
});

describe("picture diff", () => {
  const base: View = {
    id: "v",
    name: "V",
    type: "sub-view",
    modules: [
      { id: "a", name: "A", x: 0, y: 0 },
      { id: "b", name: "B", x: 200, y: 0 },
      { id: "c", name: "C", x: 400, y: 0 },
    ],
    connections: [
      { id: "c1", from: "a", to: "b" },
      { id: "c2", from: "b", to: "c" },
    ],
  };

  it("colours modules and connections added, amended and deleted, and keeps the deleted ones in the picture", () => {
    const after: View = {
      ...base,
      modules: [{ ...base.modules[0]!, name: "A2", description: "new" }, base.modules[1]!, { id: "d", name: "D", x: 0, y: 200 }],
      connections: [{ id: "c1", from: "a", to: "b", label: "https" }, { id: "c3", from: "b", to: "d" }],
    };
    const d = diffView(base, after);
    expect(d.status).toBe("amended");
    expect(Object.fromEntries(Object.values(d.modules).map((m) => [m.id, m.status]))).toEqual({ a: "amended", b: "same", c: "deleted", d: "added" });
    expect(d.modules.a!.changed).toEqual([
      { field: "name", before: "A", after: "A2" },
      { field: "description", before: null, after: "new" },
    ]);
    expect(Object.fromEntries(Object.values(d.connections).map((c) => [c.id, c.status]))).toEqual({ c1: "amended", c2: "deleted", c3: "added" });
    expect(d.merged.modules.map((m) => m.id)).toEqual(["a", "b", "d", "c"]);
    expect(d.counts).toEqual({ added: 2, amended: 2, deleted: 2 });
    expect(diffView(null, base).status).toBe("added");
    expect(Object.values(diffView(base, null).modules).every((m) => m.status === "deleted")).toBe(true);
  });

  it("a doc diff is lines and words, not +/-", () => {
    const d = diffText("# Title\nThe router SHALL route.\nOld line\n", "# Title\nThe router SHALL route fast.\nNew para\nExtra\n");
    expect(d.map((l) => l.status)).toEqual(["same", "amended", "amended", "added"]);
    expect(d[1]!.spans).toEqual([
      { status: "same", text: "The router SHALL " },
      { status: "deleted", text: "route." },
      { status: "added", text: "route fast." },
    ]);
    expect(diffText(null, "a\nb").map((l) => l.status)).toEqual(["added", "added"]);
    expect(diffText("a", null).map((l) => l.status)).toEqual(["deleted"]);
  });
});
