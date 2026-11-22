import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiHandler } from "../src/core/api.js";
import { harness, type Harness } from "./mcp-helpers.js";

let h: Harness;
let http: Server;
let base: string;

beforeEach(async () => {
  h = await harness({ openspec: true });
  const api = createApiHandler(h.spatial);
  http = createServer(async (req, res) => {
    if (!(await api(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise<void>((r) => http.close(() => r()));
  await h.close();
});

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("canvas API", () => {
  it("creates and lists Gaps (with the OpenSpec change) and patches them", async () => {
    const res = await post("/api/gaps", { title: "Add cache", view: "api-internals", modules: ["cache"], milestone: "M0" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: "add-cache", openspec_change: "add-cache" });
    expect((await (await fetch(`${base}/api/gaps`)).json()).map((g: { id: string }) => g.id)).toEqual(["add-cache"]);
    const patched = await fetch(`${base}/api/gaps/add-cache`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "building" }),
    });
    expect((await patched.json()).state).toBe("building");
    expect((await post("/api/gaps", { title: "x", view: "api-internals", modules: ["nope"] })).status).toBe(400);
  });

  it("adds and removes pins, refusing a missing path", async () => {
    const pin = { path: "openspec/specs/routing/spec.md", kind: "module", view_id: "api-internals", module_id: "router" };
    expect(await (await post("/api/pins", pin)).json()).toEqual({ added: true });
    expect((await (await fetch(`${base}/api/pins`)).json()).pins).toEqual([pin]);
    expect((await post("/api/pins", { ...pin, path: "nope.md" })).status).toBe(400);
    expect(await (await post("/api/pins/remove", pin)).json()).toEqual({ removed: 1 });
  });

  it("lists docs and OpenSpec, serves one .md with its Mermaid blocks, and a change", async () => {
    await h.write("docs/a.md", "# A\n```mermaid\nflowchart LR\nx-->y\n```\n");
    await h.data("create_gap", { title: "Add cache", view: "api-internals", modules: ["cache"] });
    const idx = await (await fetch(`${base}/api/docs`)).json();
    expect(idx.sources).toEqual(["docs", "openspec"]);
    expect(idx.openspec.specs.map((s: { capability: string }) => s.capability)).toEqual(["caching", "routing"]);
    expect(idx.openspec.changes).toEqual([
      { id: "add-cache", path: "openspec/changes/add-cache", archived: false, progress: { done: 0, total: 1 } },
    ]);
    const doc = await (await fetch(`${base}/api/doc?path=docs/a.md`)).json();
    expect(doc.mermaid).toEqual([{ index: 1, title: "A", flowchart: true }]);
    expect((await fetch(`${base}/api/doc?path=package.json`)).status).toBe(400);
    expect((await fetch(`${base}/api/doc?path=../x.md`)).status).toBe(400);
    const change = await (await fetch(`${base}/api/openspec/changes/add-cache`)).json();
    expect(change.proposal).toContain("# Add cache");
  });

  it("imports a folder and drafts a View from a flowchart", async () => {
    await h.write("notes/a.md", "# A\n```mermaid\nflowchart LR\nx[X]-->y[Y]\n```\n");
    expect((await (await post("/api/import", { path: "notes" })).json()).docs).toEqual(["notes/a.md"]);
    const v = await (await post("/api/draft-view", { path: "notes/a.md", index: 1 })).json();
    expect(v).toMatchObject({ draft: true, source: "notes/a.md#1" });
    expect(v.modules.map((m: { name: string }) => m.name)).toEqual(["X", "Y"]);
  });

  it("lays out a posted draft without saving it (save: false)", async () => {
    const stored = await (await fetch(`${base}/api/views/api-internals`)).json();
    const draft = { ...stored, name: "Draft name" };
    const res = await post("/api/views/api-internals/layout", { view: draft, save: false });
    expect(res.status).toBe(200);
    const laid = await res.json();
    expect(laid).toMatchObject({ name: "Draft name", auto_layout: true });
    // The store still has what it had.
    expect(await (await fetch(`${base}/api/views/api-internals`)).json()).toEqual(stored);
    expect((await post("/api/views/api-internals/layout", { view: { ...draft, id: "other" } })).status).toBe(400);
  });

  it("gives the breadcrumb trail to a View", async () => {
    expect(await (await fetch(`${base}/api/trail?view=api-internals`)).json()).toEqual(["high-level", "api-internals"]);
  });

  it("refuses writes that aren't JSON, and requests for another host", async () => {
    const form = await fetch(`${base}/api/gaps`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    expect(form.status).toBe(415);
    const status = await new Promise<number>((resolve) => {
      const req = request(`${base}/api/views`, { headers: { host: "evil.example:80" } }, (res) => resolve(res.statusCode ?? 0));
      req.end();
    });
    expect(status).toBe(403);
  });
});
