import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { diffText, diffView } from "../src/core/diff.js";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentName, approvalTitle, approveItem, decideChange, denyItem, ApprovalStore, StaleError, writeSettings } from "../src/core/approvals.js";
import { createServer } from "../src/mcp/server.js";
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

    // One pending draft per file, in .spatial/approvals/<id>.json, by the IDE, named from what it changes.
    const all = await approvals(h.root);
    expect(all.map((x) => x.changes.map((c) => `${c.target}:${c.ref}:${c.op}`)).flat().sort()).toEqual([
      "pins:pins:create",
      "view:api-internals:update",
      "view:high-level:update",
    ]);
    const p = all.find((x) => x.changes[0]!.ref === "high-level")!;
    expect(p).toMatchObject({ status: "pending", author: "cursor", title: "Cursor: amended View High Level" });
    expect(p.id).toMatch(/^a_/);
    expect(new Set(all.map((x) => x.n))).toEqual(new Set([1, 2, 3]));
    expect(await stat(join(h.root, ".spatial", "approvals", `${p.id}.json`))).toBeTruthy();
    // Writes to the same View fold into its one draft: one revision each, keeping the tools that made it.
    const hl = p.changes[0]!;
    expect(hl.tools).toEqual(["add_module", "connect", "update_module", "create_view"]);
    expect(p.revisions.map((r) => r.tool)).toEqual(["add_module", "connect", "update_module", "create_view"]);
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

  it("no send step: one draft per View, pending at once; once decided, the next write opens a new one", async () => {
    h = await harness({ approvals: true });
    const tools: readonly string[] = TOOL_NAMES;
    expect(tools).toEqual(expect.arrayContaining(["list_approvals", "get_approval"]));
    expect(tools.filter((t) => /submit|proposal/.test(t))).toEqual([]);

    await h.call("add_module", { view: "high-level", name: "Queue" });
    await h.call("create_view", { name: "Queue internals" });
    const [first] = await h.data("list_approvals", { status: "pending" });
    // The new View went live; only the change to the approved one waits.
    expect(first).toMatchObject({ status: "pending", n: 1, title: "Test: amended View High Level", views: ["high-level"], revisions: 1 });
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

describe("drafts: a pending Approval the AI keeps amending", () => {
  /** Another agent (a second MCP server and client) on the same repo. */
  async function other(name = "cursor") {
    const [c, sv] = InMemoryTransport.createLinkedPair();
    await createServer({ root: h.root, home: h.home }).connect(sv);
    const client = new Client({ name, version: "0.0.0" });
    await client.connect(c);
    return {
      call: async (tool: string, args: Record<string, unknown>) => {
        const r = (await client.callTool({ name: tool, arguments: args })) as { content: { text: string }[] };
        return r.content.map((x) => x.text).join("\n");
      },
      close: () => client.close(),
    };
  }

  it("three AI amends to one View make one Approval with 3 revisions, one diff from base to head", async () => {
    h = await harness({ approvals: true });
    const base = await h.spatial.views.get("high-level");
    const v1 = (await h.spatial.views.versions.latest("high-level"))!.n;
    const r1 = await h.call("add_module", { view: "high-level", name: "Queue" });
    expect(r1.text).toMatch(/pending approval #1 \(1 revision, from v1\)/);
    const r2 = await h.call("connect", { view: "high-level", from: "API Gateway", to: "Queue", label: "jobs" });
    expect(r2.text).toMatch(/amended pending approval #1 \(2 revisions, from v1\)/);
    // Another agent's write to the same View folds into THAT Approval too.
    const b = await other();
    try {
      expect(await b.call("add_module", { view: "high-level", name: "Worker" })).toMatch(/amended pending approval #1 \(3 revisions/);
    } finally {
      await b.close();
    }
    const [p, ...more] = await approvals(h.root);
    expect(more).toEqual([]);
    expect(p).toMatchObject({ n: 1, status: "pending", base_version: v1 });
    expect(p!.revisions.map((r) => [r.n, r.by, r.summary])).toEqual([
      [1, "test", "1 module added"],
      [2, "test", "1 connection added"],
      [3, "cursor", "1 module added"],
    ]);
    // One change: base (the live View) to head (the latest draft).
    expect(p!.changes).toHaveLength(1);
    expect(p!.changes[0]!.before).toEqual(base);
    expect((p!.changes[0]!.after as View).modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Database", "Queue", "Worker"]);
    expect((await h.spatial.views.get("high-level")).modules).toHaveLength(3);
    // get_approval says where it stands, in words a Skill can repeat.
    expect(await h.data("get_approval")).toMatchObject({ n: 1, rev: 3, state: "amended pending approval #1 (3 revisions, from v1)" });
  });

  it("a stale approve is refused: approve applies the head the person saw, as a new version", async () => {
    h = await harness({ approvals: true });
    await h.call("add_module", { view: "high-level", name: "Queue" });
    const store = new ApprovalStore(h.spatial.dataDir);
    const [opened] = await store.list();
    const seen = opened!.revisions.length; // the person opens the review at revision 1
    await h.call("add_module", { view: "high-level", name: "Worker" }); // the AI amends it meanwhile
    await expect(approveItem(h.spatial, store, opened!.id, undefined, seen)).rejects.toThrow("Updated since you opened it: reload diff");
    await expect(approveItem(h.spatial, store, opened!.id, undefined, seen)).rejects.toBeInstanceOf(StaleError);
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.name)).not.toContain("Queue");
    expect((await store.get(opened!.id)).status).toBe("pending");

    // Reloaded: the head now, approved, is the new version.
    const before = (await h.spatial.views.versions.latest("high-level"))!.n;
    const p = await approveItem(h.spatial, store, opened!.id, "ok", 2);
    expect(p.status).toBe("approved");
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Database", "Queue", "Worker"]);
    const latest = (await h.spatial.views.versions.latest("high-level"))!;
    expect(latest.n).toBe(before + 1);
    expect(latest.note).toBe(`approved ${p.id}`);
    expect(await h.data("get_approval", { id: p.id })).toMatchObject({ status: "approved", outcome: "approved: every change is live", note: "ok" });
    // The next AI write opens a new draft from the approved version.
    await h.call("add_module", { view: "high-level", name: "Cache" });
    expect(await h.data("get_approval")).toMatchObject({ n: 2, base_version: latest.n, rev: 1 });
  });

  it("deny discards the draft and keeps the base", async () => {
    h = await harness({ approvals: true });
    const base = await onDisk(h.root, ".spatial/views/high-level.json");
    for (const name of ["Queue", "Worker", "Cache"]) await h.call("add_module", { view: "high-level", name });
    const store = new ApprovalStore(h.spatial.dataDir);
    const [p] = await store.list();
    expect(p!.revisions).toHaveLength(3);
    const denied = await denyItem(store, p!.id, "not now");
    expect(denied.status).toBe("denied");
    expect(await onDisk(h.root, ".spatial/views/high-level.json")).toBe(base);
    // The AI reads the base again, not the denied draft.
    expect((await h.data<View>("get_view", { view: "high-level", format: "json" })).modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Database"]);
    expect(await h.data("get_approval", { id: p!.id })).toMatchObject({ outcome: "denied: nothing was applied", note: "not now" });
    await expect(approveItem(h.spatial, store, p!.id)).rejects.toThrow(/already denied/);
    // A new write starts a new draft from the base.
    await h.call("add_module", { view: "high-level", name: "Search" });
    const next = (await store.list()).find((x) => x.status === "pending")!;
    expect(next.n).toBe(2);
    expect((next.changes[0]!.after as View).modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Database", "Search"]);
  });

  it("the canvas's approve says 409 for a stale draft", async () => {
    h = await harness({ approvals: true });
    await h.call("add_module", { view: "high-level", name: "Queue" });
    await h.call("add_module", { view: "high-level", name: "Worker" });
    const [p] = await new ApprovalStore(h.spatial.dataDir).list();
    const { createApiHandler } = await import("../src/core/api.js");
    const handle = createApiHandler(h.spatial);
    const post = async (body: unknown) => {
      let status = 0;
      let out = "";
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { url: `/api/approvals/${p!.id}/approve`, method: "POST", headers: { host: "127.0.0.1", "content-type": "application/json" } });
      const res = { writeHead: (s: number) => ((status = s), res), end: (b: string) => (out = b) } as never;
      await handle(req as never, res);
      return { status, body: JSON.parse(out) };
    };
    expect(await post({ rev: 1 })).toMatchObject({ status: 409, body: { stale: true, rev: 2, error: "Updated since you opened it: reload diff" } });
    expect(await post({ rev: 2 })).toMatchObject({ status: 200, body: { status: "approved" } });
  });
});

describe("review: approve, deny and per-change decisions", () => {
  /** A pending draft: a module on high-level (approved content). */
  async function pending() {
    h = await harness({ approvals: true, openspec: true });
    await h.call("add_module", { view: "high-level", name: "Queue", id: "queue" });
    const p = await h.data("get_approval");
    return { id: p.id as string, store: new ApprovalStore(h.spatial.dataDir) };
  }

  it("approve is all or nothing: a failure part-way puts back every file already written", async () => {
    h = await harness({ approvals: true });
    await h.call("remove", { view: "api-internals", module: "cache" });
    const { id } = await h.data("get_approval");
    const store = new ApprovalStore(h.spatial.dataDir);
    const was = await onDisk(h.root, ".spatial/views/api-internals.json");
    // The View's new version is written with it: make its folder impossible to make.
    await rm(join(h.root, ".spatial", "views", "api-internals"), { recursive: true });
    await writeFile(join(h.root, ".spatial", "views", "api-internals"), "not a folder");
    await expect(approveItem(h.spatial, store, id)).rejects.toThrow(/nothing changed/);
    expect(await onDisk(h.root, ".spatial/views/api-internals.json")).toBe(was);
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
    expect((await h.spatial.views.get("high-level")).modules.map((m) => m.id)).not.toContain("queue");
  });

  it("per change: with its one change denied, approve says to deny instead", async () => {
    const { id, store } = await pending();
    const [c] = (await store.get(id)).changes;
    await decideChange(store, id, c!.id, "denied");
    await expect(approveItem(h.spatial, store, id)).rejects.toThrow(/deny the Approval instead/);
    await decideChange(store, id, c!.id, null);
    expect((await approveItem(h.spatial, store, id)).status).toBe("approved");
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
