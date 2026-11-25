import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "../tmp.js";
import { join } from "node:path";
import { Session } from "../../src/core/home.js";
import { ProjectEvents } from "../../src/core/storage/events.js";
import { describeUrl, PostgresStore } from "../../src/core/storage/postgres.js";
import { ConflictError, type Change } from "../../src/core/storage/types.js";
import { freshDatabase, PG_URL, until } from "./helpers.js";

const view = (id: string, name = id) => ({ id, name, type: "sub-view" as const, modules: [], connections: [] });

describe.skipIf(!PG_URL)("PostgresStore: two clients on one database", () => {
  let url: string;
  let a: PostgresStore;
  let b: PostgresStore;
  let homeA: string;
  let homeB: string;

  beforeEach(async () => {
    url = await freshDatabase();
    // Two processes' worth: two pools, two LISTEN connections, two home folders.
    [a, b] = await Promise.all([PostgresStore.connect({ url }), PostgresStore.connect({ url })]);
    homeA = await mkdtemp(join(tmpdir(), "sv-a-"));
    homeB = await mkdtemp(join(tmpdir(), "sv-b-"));
  });
  afterEach(async () => {
    await Promise.all([a.close(), b.close()]);
    await rm(homeA, { recursive: true, force: true });
    await rm(homeB, { recursive: true, force: true });
  });

  it("shows one client's writes on the other's canvas, live", async () => {
    const canvas = new Session({ home: homeA, storage: a });
    const mcp = new Session({ home: homeB, storage: b });

    // A new project made by one is listed by the other.
    const everything: Change[] = [];
    const all = a.watch(null, (c) => everything.push(c));
    await all.ready;
    await mcp.create("Team Project");
    expect((await canvas.list()).map((p) => p.slug)).toEqual(["team-project"]);

    const wsA = await canvas.use("team-project");
    const wsB = await mcp.use("team-project");
    const events = new ProjectEvents(a, wsA.slug, wsA.spatial.localDir, 100);
    await events.whenReady();
    try {
      const seen = until((fn) => events.subscribe(fn), (s) => s.some((e) => e.type === "view" && e.id === "checkout"));
      await wsB.spatial.views.save(view("checkout", "Checkout"));
      expect(await seen).toContainEqual({ type: "view", id: "checkout", removed: false });
      expect((await wsA.spatial.views.get("checkout")).name).toBe("Checkout");

      const pins = until((fn) => events.subscribe(fn), (s) => s.some((e) => e.type === "pins"));
      await wsB.spatial.pins.add({ path: "reports/x.md", kind: "view", view_id: "checkout" });
      await pins;

      const gone = until((fn) => events.subscribe(fn), (s) => s.some((e) => e.type === "view" && e.removed));
      await wsB.spatial.views.remove("checkout");
      expect(await gone).toContainEqual({ type: "view", id: "checkout", removed: true });
      expect(everything.some((c) => c.kind === "project" && c.id === "team-project")).toBe(true);
    } finally {
      events.close();
      all.close();
    }
  });

  it("refuses the second of two saves made from the same version", async () => {
    const s = new Session({ home: homeA, storage: a });
    const ws = await s.create("Race");
    await ws.spatial.views.save(view("v", "start"));
    const wsB = await new Session({ home: homeB, storage: b }).use("race");

    const readA = await ws.spatial.views.liveItem("v");
    const readB = await wsB.spatial.views.liveItem("v");
    expect(readA.version).toBe(readB.version);
    await ws.spatial.views.save(view("v", "from A"), { expected: readA.version });
    await expect(wsB.spatial.views.save(view("v", "from B"), { expected: readB.version })).rejects.toBeInstanceOf(ConflictError);
    expect((await wsB.spatial.views.get("v")).name).toBe("from A");
  });

  it("keeps both clients' pins when they add at once", async () => {
    const ws = await new Session({ home: homeA, storage: a }).create("Pins");
    const wsB = await new Session({ home: homeB, storage: b }).use("pins");
    await Promise.all([
      ...[1, 2, 3].map((n) => ws.spatial.pins.add({ path: `reports/a${n}.md`, kind: "view", view_id: "system-overview" })),
      ...[1, 2, 3].map((n) => wsB.spatial.pins.add({ path: `reports/b${n}.md`, kind: "view", view_id: "system-overview" })),
    ]);
    expect((await ws.spatial.pins.list()).map((p) => p.path).sort()).toEqual(
      ["a1", "a2", "a3", "b1", "b2", "b3"].map((x) => `reports/${x}.md`),
    );
  });

  it("keeps listening after its connection drops", async () => {
    const seen: Change[] = [];
    const w = a.watch("p", (c) => seen.push(c));
    await w.ready;
    try {
      // Kill A's LISTEN connection from B, as a server restart would.
      await b["pool"].query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = 'LISTEN spatial_views' AND pid <> pg_backend_pid()");
      const deadline = Date.now() + 8000;
      while (!seen.some((c) => c.id === "after") && Date.now() < deadline) {
        await b.put("view", "p", "after", view("after", String(Date.now())));
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(seen.some((c) => c.id === "after")).toBe(true);
    } finally {
      w.close();
    }
  }, 15000);

  it("never puts the password in a message", async () => {
    const secret = "pa55-" + Math.random().toString(36).slice(2);
    const bad = `postgres://someone:${secret}@127.0.0.1:1/nowhere`;
    expect(describeUrl(bad)).toBe("127.0.0.1:1/nowhere");
    const err = await PostgresStore.connect({ url: bad }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("127.0.0.1:1/nowhere");
    expect((err as Error).message).not.toContain(secret);
    expect((err as Error).message).not.toContain("someone");
  });
});
