import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createApiHandler } from "../src/core/api.js";
import { Spatial, ViewStore } from "../src/core/storage.js";
import { ViewWatcher, type ViewEvent } from "../src/core/watch.js";
import { createServer as createMcp } from "../src/mcp/server.js";
import { writeSettings } from "../src/core/approvals.js";

let root: string;
let store: ViewStore;
let watcher: ViewWatcher;

const view = (id: string, name = id) => ({ id, name, type: "sub-view" as const, modules: [], connections: [] });

/** Collects events until `pred` holds (or fails after 3s). */
function until(w: ViewWatcher, pred: (seen: ViewEvent[]) => boolean): Promise<ViewEvent[]> {
  const seen: ViewEvent[] = [];
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => (off(), reject(new Error(`timed out; saw ${JSON.stringify(seen)}`))), 3000);
    const off = w.subscribe((e) => {
      seen.push(e);
      if (pred(seen)) (clearTimeout(t), off(), resolve(seen));
    });
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sv-watch-"));
  store = new ViewStore(root);
  await writeSettings(join(root, ".spatial"), { ai_changes: "direct" });
});
afterEach(async () => {
  watcher?.close();
  await rm(root, { recursive: true, force: true });
});

describe("ViewWatcher", () => {
  it("reports new, changed and removed Views, and not the baseline", async () => {
    await store.save(view("old"));
    watcher = ViewWatcher.forRepo(root, 100);
    await watcher.whenReady();

    const added = until(watcher, (s) => s.some((e) => e.id === "a"));
    await store.save(view("a"));
    expect((await added).map((e) => e.id)).not.toContain("old");

    const changed = until(watcher, (s) => s.some((e) => e.id === "a"));
    await store.save(view("a", "renamed"));
    expect(await changed).toContainEqual({ type: "view", id: "a", removed: false });

    const removed = until(watcher, (s) => s.some((e) => e.removed));
    await rm(join(store.dir, "a.json"));
    expect(await removed).toContainEqual({ type: "view", id: "a", removed: true });
  });

  it("picks up .spatial/views when it is created after start", async () => {
    watcher = ViewWatcher.forRepo(root, 100);
    await watcher.whenReady();
    const added = until(watcher, (s) => s.some((e) => e.id === "first"));
    await store.save(view("first"));
    expect(await added).toContainEqual({ type: "view", id: "first", removed: false });
  });

  it("sees a change made by an MCP tool in another server instance", async () => {
    await store.save({
      ...view("high-level"),
      type: "high-level",
      modules: [{ id: "auth", name: "Auth", x: 0, y: 0 }],
    });
    await store.save(view("auth-service"));
    watcher = ViewWatcher.forRepo(root, 100);
    await watcher.whenReady();
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcp({ root }).connect(s);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(c);

    const got = until(watcher, (seen) => seen.some((e) => e.id === "high-level"));
    await client.callTool({ name: "link_module", arguments: { module: "auth", view: "auth-service" } });
    expect(await got).toContainEqual({ type: "view", id: "high-level", removed: false });
    await client.close();
  });
});

describe("Gap, pin and open_view events", () => {
  it("reports Gap files, pins.json and the open_view hand-off", async () => {
    const sp = new Spatial(root);
    watcher = ViewWatcher.forRepo(root, 100);
    await watcher.whenReady();
    const got = until(watcher, (s) => ["gap", "pins", "open"].every((t) => s.some((e) => e.type === t)));
    await sp.gaps.save({ id: "g1", title: "G", intent: "", view_id: "v", module_ids: [], state: "open" });
    await sp.pins.add({ path: "a.md", kind: "view", view_id: "v" });
    await sp.requestOpen("v");
    expect(await got).toEqual(
      expect.arrayContaining([
        { type: "gap", id: "g1", removed: false },
        { type: "pins", id: "pins", removed: false },
        { type: "open", id: "open", removed: false },
      ]),
    );
  });
});

describe("GET /api/events", () => {
  let http: Server;
  afterEach(() => new Promise<void>((r) => (http ? http.close(() => r()) : r())));

  it("streams a view event when a View file changes", async () => {
    watcher = ViewWatcher.forRepo(root, 100);
    await watcher.whenReady();
    const api = createApiHandler(new Spatial(root), watcher);
    http = createServer(async (req, res) => {
      if (!(await api(req, res))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
    const { port } = http.address() as AddressInfo;

    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: ctrl.signal });
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    await reader.read(); // the "connected" comment: the subscription is live
    await store.save(view("live"));
    while (!buf.includes('"id":"live"')) buf += dec.decode((await reader.read()).value);
    expect(buf).toContain("event: view\ndata: ");
    ctrl.abort();
    http.closeAllConnections();
  });

  it("GET /api/open returns the View open_view asked for, with the trail down to it", async () => {
    const sp = new Spatial(root);
    await sp.views.save({ ...view("top", "Top"), type: "high-level", modules: [{ id: "m", name: "M", x: 0, y: 0, linked_view_id: "child" }] });
    await sp.views.save(view("child"));
    const api = createApiHandler(sp);
    http = createServer(async (req, res) => {
      if (!(await api(req, res))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
    const { port } = http.address() as AddressInfo;
    expect((await fetch(`http://127.0.0.1:${port}/api/open`)).status).toBe(404);
    await sp.requestOpen("child");
    const body = await (await fetch(`http://127.0.0.1:${port}/api/open`)).json();
    expect(body).toMatchObject({ view_id: "child", trail: ["top", "child"] });
  });
});
