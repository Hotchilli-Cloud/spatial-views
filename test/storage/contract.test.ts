import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError, update, type Change, type Storage } from "../../src/core/storage/types.js";
import { Home, Session } from "../../src/core/home.js";
import { ApprovalStore, approveItem, readSettings, Staging, writeSettings } from "../../src/core/approvals.js";
import { ProjectEvents } from "../../src/core/storage/events.js";
import { ProjectStore } from "../../src/core/project.js";
import { BACKENDS, until } from "./helpers.js";

/** The same contract, run against every backend: what any Storage must do. */

const view = (id: string, name = id) => ({ id, name, type: "sub-view" as const, modules: [], connections: [] });

for (const b of BACKENDS) {
  describe.skipIf(b.skip)(`Storage contract: ${b.name}`, () => {
    let store: Storage;
    let ctx: Awaited<ReturnType<typeof b.make>>;

    beforeEach(async () => {
      ctx = await b.make();
      store = ctx.store;
    });
    afterEach(async () => {
      await ctx.done();
    });

    it("gets nothing that was never put", async () => {
      expect(await store.get("view", "p1", "nope")).toBeNull();
      expect(await store.list("view", "p1")).toEqual([]);
      expect(await store.list("project", "")).toEqual([]);
    });

    it("puts and gets the same JSON back, with a version and a time", async () => {
      const data = { id: "a", name: "A", nested: { list: [1, 2, { x: "y" }], unicode: "café ✓" }, flag: true, none: null };
      const put = await store.put("view", "p1", "a", data, { by: "test" });
      const got = await store.get("view", "p1", "a");
      expect(got!.data).toEqual(data);
      expect(got!.version).toBe(put.version);
      expect(typeof got!.version).toBe("string");
      expect(Number.isNaN(Date.parse(got!.updated_at))).toBe(false);
      expect(got).toMatchObject({ kind: "view", project: "p1", id: "a" });
    });

    it("changes the version on every write, and refuses a stale expected version", async () => {
      const v1 = (await store.put("view", "p1", "a", view("a"))).version;
      const v2 = (await store.put("view", "p1", "a", view("a", "two"), { expected: v1 })).version;
      expect(v2).not.toBe(v1);
      await expect(store.put("view", "p1", "a", view("a", "late"), { expected: v1 })).rejects.toBeInstanceOf(ConflictError);
      expect((await store.get<{ name: string }>("view", "p1", "a"))!.data.name).toBe("two");
      // Without an expected version it is last write wins.
      await store.put("view", "p1", "a", view("a", "three"));
      expect((await store.get<{ name: string }>("view", "p1", "a"))!.data.name).toBe("three");
    });

    it("only creates with expected null", async () => {
      await store.put("gap", "p1", "g", { id: "g" }, { expected: null });
      await expect(store.put("gap", "p1", "g", { id: "g", again: true }, { expected: null })).rejects.toBeInstanceOf(ConflictError);
      // An expected version for something that is not there is a conflict too.
      await expect(store.put("gap", "p1", "other", { id: "other" }, { expected: "1" })).rejects.toBeInstanceOf(ConflictError);
    });

    it("deletes, with and without an expected version", async () => {
      const v = (await store.put("view", "p1", "a", view("a"))).version;
      await store.put("view", "p1", "a", view("a", "moved on"));
      await expect(store.delete("view", "p1", "a", { expected: v })).rejects.toBeInstanceOf(ConflictError);
      expect(await store.get("view", "p1", "a")).not.toBeNull();
      expect(await store.delete("view", "p1", "a")).toBe(true);
      expect(await store.get("view", "p1", "a")).toBeNull();
      expect(await store.delete("view", "p1", "a")).toBe(false);
    });

    it("lists one project's objects of one kind, by id", async () => {
      for (const id of ["c", "a", "b"]) await store.put("view", "p1", id, view(id));
      await store.put("view", "p2", "z", view("z"));
      await store.put("gap", "p1", "g", { id: "g" });
      expect((await store.list("view", "p1")).map((x) => x.id)).toEqual(["a", "b", "c"]);
      expect((await store.list("view", "p2")).map((x) => x.id)).toEqual(["z"]);
      expect((await store.list("gap", "p1")).map((x) => x.id)).toEqual(["g"]);
    });

    it("keeps docs and reports as markdown text, by path", async () => {
      const md = "# Proposal\n\nSome *text* — with ünïcode.\n";
      await store.put("doc", "p1", "openspec/changes/g1/proposal.md", md);
      await store.put("report", "p1", "audit-2026-11-22", "# Audit\n");
      expect((await store.get("doc", "p1", "openspec/changes/g1/proposal.md"))!.data).toBe(md);
      expect((await store.get("report", "p1", "audit-2026-11-22"))!.data).toBe("# Audit\n");
      expect((await store.list("doc", "p1")).map((x) => x.id)).toEqual(["openspec/changes/g1/proposal.md"]);
      expect((await store.list("report", "p1")).map((x) => x.id)).toEqual(["audit-2026-11-22"]);
      await expect(store.put("doc", "p1", "../escape.md", "x")).rejects.toThrow();
    });

    it("keeps doc versions, listed by doc", async () => {
      for (const n of [1, 2, 10]) await store.put("doc_version", "p1", `docs/a.md@${n}`, { path: "docs/a.md", version: n, markdown: `v${n}`, at: "t" });
      await store.put("doc_version", "p1", "docs/b.md@1", { path: "docs/b.md", version: 1, markdown: "b", at: "t" });
      const a = await store.list<{ version: number }>("doc_version", "p1", { prefix: "docs/a.md@" });
      expect(a.map((x) => x.data.version).sort((x, y) => x - y)).toEqual([1, 2, 10]);
      expect(await store.list("doc_version", "p1")).toHaveLength(4);
    });

    it("keeps one pin map and one settings object per project", async () => {
      await store.put("pins", "p1", "pins", { sources: [], pins: [] });
      await store.put("settings", "p1", "settings", { ai_changes: "direct", follow: true });
      expect((await store.list("pins", "p1")).map((x) => x.id)).toEqual(["pins"]);
      expect((await store.get("settings", "p1", "settings"))!.data).toEqual({ ai_changes: "direct", follow: true });
      expect(await store.get("settings", "p2", "settings")).toBeNull();
    });

    it("lists every project", async () => {
      await store.put("project", "alpha", "alpha", { name: "Alpha", created: "2026-01-01T00:00:00.000Z", sources: [], audits: [] });
      await store.put("project", "beta", "beta", { name: "Beta", created: "2026-01-02T00:00:00.000Z", sources: [], audits: [] });
      expect((await store.list("project", "")).map((x) => x.id).sort()).toEqual(["alpha", "beta"]);
      expect((await store.get<{ name: string }>("project", "beta", "beta"))!.data.name).toBe("Beta");
    });

    it("transacts all or nothing", async () => {
      const v = (await store.put("view", "p1", "a", view("a"))).version;
      await store.put("view", "p1", "a", view("a", "someone else"));
      await expect(
        store.transact([
          { op: "put", kind: "view", project: "p1", id: "new", data: view("new"), expected: null },
          { op: "put", kind: "view", project: "p1", id: "a", data: view("a", "mine"), expected: v },
        ]),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(await store.get("view", "p1", "new")).toBeNull();
      expect((await store.get<{ name: string }>("view", "p1", "a"))!.data.name).toBe("someone else");

      const cur = (await store.get("view", "p1", "a"))!.version;
      await store.transact([
        { op: "put", kind: "view", project: "p1", id: "new", data: view("new"), expected: null },
        { op: "delete", kind: "view", project: "p1", id: "a", expected: cur },
        { op: "put", kind: "doc", project: "p1", id: "docs/x.md", data: "# x\n" },
      ]);
      expect((await store.list("view", "p1")).map((x) => x.id)).toEqual(["new"]);
      expect((await store.get("doc", "p1", "docs/x.md"))!.data).toBe("# x\n");
    });

    it("retries a read-change-write when another writer got in first", async () => {
      await store.put("settings", "p1", "settings", { n: 0 });
      const bump = () => update<{ n: number }>(store, "settings", "p1", "settings", (c) => ({ n: (c?.n ?? 0) + 1 }), { tries: 50 });
      await Promise.all(Array.from({ length: 8 }, bump));
      expect((await store.get<{ n: number }>("settings", "p1", "settings"))!.data.n).toBe(8);
    });

    it("streams changes to one project's watchers", async () => {
      const seen: Change[] = [];
      const subs = new Set<(c: Change) => void>();
      const w = store.watch("p1", (c) => (seen.push(c), subs.forEach((f) => f(c))));
      await w.ready;
      try {
        const on = (fn: (c: Change) => void) => (subs.add(fn), () => subs.delete(fn));
        const added = until(on, (s) => s.some((c) => c.id === "a" && !c.removed));
        await store.put("view", "p2", "elsewhere", view("elsewhere"));
        await store.put("view", "p1", "a", view("a"));
        expect(await added).toContainEqual({ kind: "view", project: "p1", id: "a", removed: false });

        const removed = until(on, (s) => s.some((c) => c.id === "a" && c.removed));
        await store.delete("view", "p1", "a");
        expect(await removed).toContainEqual({ kind: "view", project: "p1", id: "a", removed: true });
        expect(seen.some((c) => c.project === "p2")).toBe(false);
      } finally {
        w.close();
      }
    });

    it("streams a doc event to the canvas when a doc is written (the Docs panel updates live)", async () => {
      const ws = await new Session({ home: ctx.home, storage: store }).create("Docs live");
      const events = new ProjectEvents(store, ws.slug, ws.spatial.localDir, 100);
      await events.whenReady();
      try {
        const seen = until((fn) => events.subscribe(fn), (s) => s.some((e) => e.type === "doc"));
        await ws.spatial.docs.write("specs/prd/checkout.md", "# Checkout\n");
        expect(await seen).toContainEqual(expect.objectContaining({ type: "doc", removed: false }));
      } finally {
        events.close();
      }
    });

    it("runs a project end to end: create, save, stage, approve", async () => {
      const home = new Home(ctx.home, store);
      const session = new Session({ home: home.dir, storage: store });
      const ws = await session.create("Shop Demo");
      expect((await home.list()).map((p) => p.slug)).toEqual(["shop-demo"]);
      expect((await ws.spatial.views.listViews()).map((v) => v.id)).toEqual(["system-overview"]);
      expect((await ProjectStore.of(ws.spatial).get()).name).toBe("Shop Demo");

      // New content the AI writes goes live at once: nobody has approved it yet.
      await writeSettings(ws.spatial, { ai_changes: "approval" });
      expect((await readSettings(ws.spatial)).ai_changes).toBe("approval");
      const staging = new Staging(ws.spatial, () => "cursor", () => "save_view");
      const staged = ws.spatial.withStage(staging);
      await staged.views.save(view("checkout"));
      await staged.docs.write("docs/checkout.md", "# Checkout\n");
      expect(await ws.spatial.views.has("checkout")).toBe(true);
      const approvals = new ApprovalStore(ws.spatial);
      expect(await approvals.list()).toEqual([]);

      // A person saves them; the AI's next change waits in an Approval, then lands in one transaction.
      await ws.spatial.views.save(view("checkout", "Checkout"));
      await ws.spatial.docs.write("docs/checkout.md", "# Checkout (reviewed)\n");
      await staged.views.save(view("checkout", "Checkout flow"));
      await staged.docs.write("docs/checkout.md", "# Checkout v2\n");
      expect((await ws.spatial.views.get("checkout")).name).toBe("Checkout");
      // One draft per file.
      const drafts = await approvals.list();
      expect(drafts.map((p) => p.changes.map((c) => `${c.target} ${c.ref}`)).flat().sort()).toEqual(["doc docs/checkout.md", "view checkout"]);
      // Amending the View again folds into its draft.
      await staged.views.save(view("checkout", "Checkout flow"));
      await staged.views.save({ ...view("checkout", "Checkout flow"), modules: [{ id: "pay", name: "Pay", x: 0, y: 0 }] });
      const draft = (await approvals.list()).find((p) => p.changes[0]!.target === "view")!;
      expect(draft.revisions).toHaveLength(2);
      await expect(approveItem(ws.spatial, approvals, draft.id, undefined, 1)).rejects.toThrow(/reload diff/);
      for (const p of await approvals.list()) await approveItem(ws.spatial, approvals, p.id, undefined, p.revisions.length);
      expect((await ws.spatial.views.get("checkout")).name).toBe("Checkout flow");
      expect(await ws.spatial.docs.read("docs/checkout.md")).toBe("# Checkout v2\n");
      expect((await ws.spatial.docs.versions("docs/checkout.md")).map((v) => v.data)).toEqual(["# Checkout\n", "# Checkout (reviewed)\n", "# Checkout v2\n"]);

      // Reports are project data too.
      const rel = await ProjectStore.of(ws.spatial).saveReport("post-audit-1", "# Audit");
      expect(rel).toBe("reports/post-audit-1.md");
      expect(await ProjectStore.of(ws.spatial).readReport("post-audit-1")).toBe("# Audit\n");
    });

    it("tells the canvas what changed (ProjectEvents)", async () => {
      const session = new Session({ home: ctx.home, storage: store });
      const ws = await session.create("Events");
      const ev = new ProjectEvents(store, ws.slug, ws.spatial.localDir, 100);
      await ev.whenReady();
      try {
        const got = until((fn) => ev.subscribe(fn), (s) => s.some((e) => e.type === "view" && e.id === "live"));
        await ws.spatial.views.save(view("live"));
        expect(await got).toContainEqual({ type: "view", id: "live", removed: false });
      } finally {
        ev.close();
      }
    });
  });
}
