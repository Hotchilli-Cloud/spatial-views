import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Home, Session, type Workspace } from "../../src/core/home.js";
import { ApprovalStore, approveItem, Staging, writeSettings } from "../../src/core/approvals.js";
import { Spatial } from "../../src/core/storage.js";
import { summarizeDoc, summarizeView } from "../../src/core/versions.js";
import type { Storage } from "../../src/core/storage/types.js";
import type { View } from "../../src/core/schema.js";
import { BACKENDS } from "./helpers.js";

/** Versions and restore for Views and Docs, on both stores. */

const mod = (id: string, x = 0) => ({ id, name: id.toUpperCase(), x, y: 0 });
const view = (id: string, mods: string[] = [], name = id): View => ({
  id,
  name,
  type: "sub-view",
  modules: mods.map((m, i) => mod(m, i * 200)),
  connections: [],
});

for (const b of BACKENDS) {
  describe.skipIf(b.skip)(`Versions: ${b.name}`, () => {
    let store: Storage;
    let ctx: Awaited<ReturnType<typeof b.make>>;
    let ws: Workspace;
    let sp: Spatial;

    beforeEach(async () => {
      ctx = await b.make();
      store = ctx.store;
      const session = new Session({ home: new Home(ctx.home, store).dir, storage: store });
      ws = await session.create("Versions");
      sp = ws.spatial;
    });
    afterEach(async () => {
      await ctx.done();
    });

    it("writes a version on every save, by who saved it", async () => {
      await sp.views.save(view("checkout", ["api"]));
      await sp.views.save(view("checkout", ["api", "db"]));
      const ai = new Spatial(sp.root, { dataDir: sp.dataDir, localDir: sp.localDir, mode: sp.mode, ref: sp.ref, actor: () => "claude-code" });
      await ai.views.save(view("checkout", ["api", "db", "queue"]));

      const all = await sp.views.versions.list("checkout");
      expect(all.map((v) => v.n)).toEqual([1, 2, 3]);
      expect(all.map((v) => v.by)).toEqual(["human", "human", "claude-code"]);
      expect(all.map((v) => v.data.modules.length)).toEqual([1, 2, 3]);
      for (const v of all) expect(Number.isNaN(Date.parse(v.at))).toBe(false);

      // A save that changes nothing adds no version.
      await sp.views.save(view("checkout", ["api", "db", "queue"]));
      expect((await sp.views.versions.list("checkout")).length).toBe(3);

      if (b.name === "folder") expect(existsSync(join(sp.dataDir, "views", "checkout", "versions", "3.json"))).toBe(true);
    });

    it("lists newest first with a one-line summary", async () => {
      await sp.views.save(view("v", ["a", "b"]));
      const moved = view("v", ["a", "c"]);
      moved.modules[0]!.x = 999;
      await sp.views.save(moved);
      const h = await sp.views.versions.history("v");
      expect(h.map((x) => x.n)).toEqual([2, 1]);
      expect(h[1]!.summary).toBe("2 modules, 0 connections");
      expect(h[0]!.summary).toBe("1 module added, 1 moved, 1 removed");
      expect(h[0]).not.toHaveProperty("data");
    });

    it("restores a version as a NEW version; nothing is deleted", async () => {
      await sp.views.save(view("r", ["a"]));
      await sp.views.save(view("r", ["a", "b"]));
      await sp.views.save(view("r", ["a", "b", "c"]));
      const back = await sp.views.restore("r", 1);
      expect(back.modules.map((m) => m.id)).toEqual(["a"]);
      expect((await sp.views.get("r")).modules.map((m) => m.id)).toEqual(["a"]);
      const all = await sp.views.versions.list("r");
      expect(all.map((v) => v.n)).toEqual([1, 2, 3, 4]);
      expect(all[3]).toMatchObject({ note: "restored from v1", restored_from: 1 });
      expect((await sp.views.versions.history("r"))[0]!.summary).toBe("restored from v1");
      await expect(sp.views.restore("r", 42)).rejects.toThrow(/no version 42/);
    });

    it("reading a version (the preview) does not change the live View", async () => {
      await sp.views.save(view("p", ["a"]));
      await sp.views.save(view("p", ["a", "b"]));
      const before = await sp.views.liveItem("p");
      const v1 = await sp.views.versions.get("p", 1);
      expect(v1.data.modules.map((m) => m.id)).toEqual(["a"]);
      await sp.views.versions.history("p");
      const after = await sp.views.liveItem("p");
      expect(after.version).toBe(before.version);
      expect(after.value.modules.map((m) => m.id)).toEqual(["a", "b"]);
      expect((await sp.views.versions.list("p")).length).toBe(2);
    });

    it("names a version, and snapshots the View as it is now", async () => {
      await sp.views.save(view("n", ["a"]));
      await sp.views.save(view("n", ["a", "b"]));
      expect((await sp.views.nameVersion("n", "before AI tidy", 1)).name).toBe("before AI tidy");
      // No n: the View as it is now, which v2 already holds, so no new version.
      const snap = await sp.views.nameVersion("n", "before pre-audit", undefined, "cursor");
      expect(snap.n).toBe(2);
      expect((await sp.views.versions.list("n")).map((v) => v.name)).toEqual(["before AI tidy", "before pre-audit"]);
      expect((await sp.views.nameVersion("n", null, 1)).name).toBeUndefined();
      // A View saved before versions existed gets its snapshot as v1.
      await store.put("view", sp.ref.project, "old", view("old", ["x"]));
      const first = await sp.views.nameVersion("old", "baseline");
      expect(first).toMatchObject({ n: 1, name: "baseline", note: "snapshot" });
    });

    it("keeps the last N plus every named version when the project caps it", async () => {
      await writeSettings(sp, { keep_versions: 2 });
      await sp.views.save(view("k", ["a"]));
      await sp.views.nameVersion("k", "first", 1);
      for (const m of ["b", "c", "d", "e"]) await sp.views.save(view("k", ["a", m]));
      expect((await sp.views.versions.list("k")).map((v) => v.n)).toEqual([1, 4, 5]);
    });

    it("keeps every version by default, and keeps them when the View is removed", async () => {
      for (let i = 1; i <= 5; i++) await sp.views.save(view("all", ["a"], `name ${i}`));
      expect((await sp.views.versions.list("all")).length).toBe(5);
      await sp.views.remove("all");
      expect((await sp.views.versions.list("all")).length).toBe(5);
      await sp.views.restore("all", 2);
      expect((await sp.views.get("all")).name).toBe("name 2");
    });

    it("versions an approved AI change once, as the AI that made it", async () => {
      await sp.views.save(view("ap", ["a"]));
      await writeSettings(sp, { ai_changes: "approval" });
      const staged = sp.withStage(new Staging(sp, () => "cursor", () => "add_module"), () => "cursor");
      await staged.views.save(view("ap", ["a", "b"]));
      expect((await sp.views.versions.list("ap")).length).toBe(1);
      const approvals = new ApprovalStore(sp);
      const [pending] = await approvals.list();
      await approveItem(sp, approvals, pending!.id);
      const all = await sp.views.versions.list("ap");
      expect(all.map((v) => v.n)).toEqual([1, 2]);
      expect(all[1]).toMatchObject({ by: "cursor", note: `approved ${pending!.id}` });
    });

    it("does the same for Docs", async () => {
      await sp.docs.write("docs/prd.md", "# PRD\n");
      await sp.docs.write("docs/prd.md", "# PRD\nmore\n", "claude-code");
      expect((await sp.docs.versions("docs/prd.md")).map((v) => [v.n, v.by])).toEqual([
        [1, "human"],
        [2, "claude-code"],
      ]);
      expect((await sp.docs.history.history("docs/prd.md"))[0]!.summary).toBe("1 line added");
      await sp.docs.nameVersion("docs/prd.md", "before edit", 1);
      await sp.docs.restore("docs/prd.md", 1);
      expect(await sp.docs.read("docs/prd.md")).toBe("# PRD\n");
      const all = await sp.docs.versions("docs/prd.md");
      expect(all.map((v) => v.n)).toEqual([1, 2, 3]);
      expect(all[0]!.name).toBe("before edit");
      expect(all[2]).toMatchObject({ restored_from: 1, note: "restored from v1" });
    });
  });
}

describe("version summaries", () => {
  it("says what changed in a View", () => {
    const a = view("s", ["a", "b"]);
    const c = { ...view("s", ["a", "b"]), connections: [{ id: "a-b", from: "a", to: "b" }] };
    expect(summarizeView(a, c)).toBe("1 connection added");
    const renamed = { ...a, modules: [{ ...a.modules[0]!, name: "Alpha" }, a.modules[1]!] };
    expect(summarizeView(a, renamed)).toBe("1 module changed");
    expect(summarizeView(a, { ...a, name: "S2" })).toBe("name changed");
    expect(summarizeView(a, a)).toBe("no change");
  });

  it("says what changed in a Doc", () => {
    expect(summarizeDoc(null, "a\nb\n")).toBe("2 lines");
    expect(summarizeDoc("a\n", "a\nb\nc\n")).toBe("2 lines added");
    expect(summarizeDoc("a\nb\n", "a\nc\n")).toBe("1 line changed");
    expect(summarizeDoc("a\nb\nc\n", "a\n")).toBe("2 lines removed");
  });
});

describe("keep_versions null", () => {
  it("means keep all (a person chose Keep all after a cap)", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(join(tmpdir(), "sv-keep-"));
    try {
      const sp = new Spatial(dir);
      await writeSettings(sp, { keep_versions: 1 });
      await writeSettings(sp, { keep_versions: null });
      for (const m of ["a", "b", "c"]) await sp.views.save(view("k", [m]));
      expect((await sp.views.versions.list("k")).length).toBe(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
