import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiHandler } from "../src/core/api.js";
import { docTitle } from "../src/core/tree.js";
import { harness, type Harness } from "./mcp-helpers.js";

// Tony's test of the preview (22 Nov 2026): the Project panel adds, opens, renames and deletes Docs and Diagrams; delete goes to versions.

let h: Harness;
let http: Server;
let base: string;

beforeEach(async () => {
  h = await harness();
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

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() };
};
const tree = async () => (await call("GET", "/api/tree")).body;

describe("the Project panel's tree", () => {
  it("has Specs, Docs, Diagrams, Logic, Software and Cloud, with Views in Diagrams and the doc types", async () => {
    const t = await tree();
    expect(t.folders.map((f: { name: string }) => f.name)).toEqual(["Specs", "Docs", "Diagrams", "Logic", "Software", "Cloud"]);
    expect(t.doc_types.map((d: { id: string }) => d.id)).toEqual(["prd", "mdd", "gap", "plain"]);
    expect(t.items.filter((i: { kind: string }) => i.kind === "view").every((i: { folder: string }) => i.folder === "diagrams")).toBe(true);
  });

  it("adds a PRD from its template in Specs, edits, renames and deletes it, then restores it", async () => {
    const made = await call("POST", "/api/tree/new-doc", { type: "prd", title: "Checkout" });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ kind: "doc", ref: "specs/prd/checkout.md", doc_type: "prd" });
    const doc = (await call("GET", "/api/project-doc?path=specs/prd/checkout.md")).body;
    expect(doc.text).toContain("# Checkout\n\n## Problem");
    let t = await tree();
    expect(t.items.find((i: { ref: string }) => i.ref === "specs/prd/checkout.md")).toMatchObject({ name: "Checkout", folder: "specs" });

    expect((await call("PUT", "/api/doc?path=specs/prd/checkout.md", { text: "# Checkout\n\nPay in one step.\n" })).status).toBe(200);
    await call("POST", "/api/doc/rename", { path: "specs/prd/checkout.md", title: "One-step checkout" });
    expect((await call("GET", "/api/project-doc?path=specs/prd/checkout.md")).body.text).toBe("# One-step checkout\n\nPay in one step.\n");

    await call("POST", "/api/doc/delete", { path: "specs/prd/checkout.md" });
    expect((await call("GET", "/api/project-doc?path=specs/prd/checkout.md")).status).toBe(404);
    t = await tree();
    expect(t.items.some((i: { ref: string }) => i.ref === "specs/prd/checkout.md")).toBe(false);
    expect(t.deleted).toContainEqual(expect.objectContaining({ kind: "doc", ref: "specs/prd/checkout.md", name: "One-step checkout" }));

    await call("POST", "/api/tree/restore", { kind: "doc", ref: "specs/prd/checkout.md" });
    expect((await call("GET", "/api/project-doc?path=specs/prd/checkout.md")).body.text).toBe("# One-step checkout\n\nPay in one step.\n");
    expect((await tree()).deleted).toEqual([]);
  });

  it("never overwrites a doc: a second one with the same title gets -2", async () => {
    await call("POST", "/api/tree/new-doc", { type: "plain", title: "Notes" });
    const second = await call("POST", "/api/tree/new-doc", { type: "plain", title: "Notes", folder: "cloud" });
    expect(second.body.ref).toBe("docs/notes-2.md");
    expect((await tree()).items.find((i: { ref: string }) => i.ref === "docs/notes-2.md").folder).toBe("cloud");
  });

  it("adds a Diagram, renames a folder, adds one, moves the Diagram there, deletes and restores it", async () => {
    const v = (await call("POST", "/api/tree/new-view", { name: "Checkout flow", folder: "logic" })).body;
    expect(v).toMatchObject({ id: "checkout-flow", name: "Checkout flow", modules: [] });
    let t = await tree();
    expect(t.items.find((i: { ref: string }) => i.ref === "checkout-flow").folder).toBe("logic");

    const folders = [...t.folders.map((f: { id: string; name: string }) => (f.id === "cloud" ? { ...f, name: "Infra" } : f)), { name: "Payments" }];
    const saved = (await call("PUT", "/api/tree/folders", { folders })).body;
    expect(saved.map((f: { name: string }) => f.name)).toEqual(["Specs", "Docs", "Diagrams", "Logic", "Software", "Infra", "Payments"]);
    await call("POST", "/api/tree/place", { kind: "view", ref: "checkout-flow", folder: "payments" });
    t = await tree();
    expect(t.items.find((i: { ref: string }) => i.ref === "checkout-flow").folder).toBe("payments");
    // A folder that holds something can't be dropped.
    expect((await call("PUT", "/api/tree/folders", { folders: t.folders.filter((f: { id: string }) => f.id !== "payments") })).status).toBe(400);

    await call("POST", "/api/views/checkout-flow/delete", {});
    expect((await call("GET", "/api/views/checkout-flow")).status).toBe(404);
    expect((await tree()).deleted).toContainEqual(expect.objectContaining({ kind: "view", ref: "checkout-flow", name: "Checkout flow" }));
    await call("POST", "/api/tree/restore", { kind: "view", ref: "checkout-flow" });
    expect((await call("GET", "/api/views/checkout-flow")).body.name).toBe("Checkout flow");
  });

  it("deleting a Diagram removes the links to it from other Views' modules", async () => {
    await call("POST", "/api/tree/new-view", { name: "Payments" });
    const parent = { id: "overview", name: "Overview", type: "high-level", modules: [{ id: "m1", name: "API", x: 0, y: 0, linked_view_id: "payments" }, { id: "m2", name: "Web", x: 200, y: 0 }], connections: [] };
    expect((await call("PUT", "/api/views/overview", parent)).status).toBe(200);
    expect((await tree()).items.find((i: { ref: string }) => i.ref === "overview").links).toEqual(["payments"]);
    await call("POST", "/api/views/payments/delete", {});
    const after = (await call("GET", "/api/views/overview")).body;
    expect(after.modules.map((m: { linked_view_id?: string }) => m.linked_view_id)).toEqual([undefined, undefined]);
    expect(after.modules.map((m: { name: string }) => m.name)).toEqual(["API", "Web"]);
  });

  it("nests folders: a folder in a folder, moved out again, never inside itself", async () => {
    const t = await tree();
    const put = (folders: unknown[]) => call("PUT", "/api/tree/folders", { folders });
    let saved = (await put([...t.folders, { name: "Payments", parent: "docs" }])).body;
    expect(saved.find((f: { id: string }) => f.id === "payments")).toEqual({ id: "payments", name: "Payments", parent: "docs" });
    saved = (await put([...saved, { name: "Refunds", parent: "payments" }])).body;
    expect((await tree()).folders.find((f: { id: string }) => f.id === "refunds").parent).toBe("payments");
    // A doc goes in a nested folder like any other.
    const doc = (await call("POST", "/api/tree/new-doc", { type: "plain", title: "Refund rules", folder: "refunds" })).body;
    expect((await tree()).items.find((i: { ref: string }) => i.ref === doc.ref).folder).toBe("refunds");
    // Not inside itself or its own child, and not in a folder that isn't there.
    const move = (id: string, parent: string | undefined) => saved.map((f: { id: string }) => (f.id === id ? { ...f, parent } : f));
    expect((await put(move("payments", "refunds"))).status).toBe(400);
    expect((await put(move("payments", "payments"))).status).toBe(400);
    expect((await put(move("payments", "nowhere"))).status).toBe(400);
    // A folder can't be dropped while a folder sits in it.
    expect((await put(saved.filter((f: { id: string }) => f.id !== "payments"))).status).toBe(400);
    // Back to the top.
    saved = (await put(move("payments", undefined))).body;
    expect(saved.find((f: { id: string }) => f.id === "payments")).toEqual({ id: "payments", name: "Payments" });
  });

  it("a View lists the Views its modules link to and its type (the Diagrams panel's tree)", async () => {
    const hl = (await tree()).items.find((i: { ref: string }) => i.ref === "high-level");
    expect(hl).toMatchObject({ kind: "view", view_type: "high-level", links: ["api-internals"] });
  });

  it("lists only the docs of the project's spec format", async () => {
    await h.write("openspec/specs/caching/spec.md", "# Caching\n");
    await call("POST", "/api/tree/new-doc", { type: "prd", title: "Checkout" });
    await call("POST", "/api/tree/new-doc", { type: "plain", title: "Notes" });
    const refs = async () => (await tree()).items.filter((i: { kind: string }) => i.kind === "doc").map((i: { ref: string }) => i.ref);
    // Spatial Views Spec: PRDs, MDDs and Gaps, no OpenSpec specs or changes.
    expect(await refs()).toEqual(expect.arrayContaining(["specs/prd/checkout.md", "docs/notes.md"]));
    expect(await refs()).not.toContain("openspec/specs/caching/spec.md");
    // OpenSpec: its Specs and Changes, no PRDs, MDDs or Gaps; plain docs stay.
    await call("PUT", "/api/settings", { spec_format: "openspec" });
    expect(await refs()).toEqual(expect.arrayContaining(["openspec/specs/caching/spec.md", "docs/notes.md"]));
    expect(await refs()).not.toContain("specs/prd/checkout.md");
  });

  it("a doc's name is its first heading, else its file name", () => {
    expect(docTitle("docs/a.md", "intro\n# Title here\n")).toBe("Title here");
    expect(docTitle("docs/plain-notes.md", "no heading")).toBe("plain-notes");
  });
});

describe("Spec format", () => {
  it("is Spatial Views Spec by default; OpenSpec shows Specs and Changes and makes new docs as changes", async () => {
    expect((await call("GET", "/api/settings")).body.spec_format).toBe("spatial-views");
    await h.write("openspec/specs/caching/spec.md", "# Caching\n");
    await call("PUT", "/api/settings", { spec_format: "openspec" });
    let t = await tree();
    expect(t.spec_format).toBe("openspec");
    expect(t.folders.slice(0, 2)).toEqual([
      { id: "openspec-specs", name: "Specs", fixed: true },
      { id: "openspec-changes", name: "Changes", fixed: true },
    ]);
    expect(t.folders.map((f: { name: string }) => f.name)).not.toContain("specs");
    expect(t.doc_types.map((d: { id: string }) => d.id)).toEqual(["change"]);
    expect(t.items).toContainEqual(expect.objectContaining({ ref: "openspec/specs/caching/spec.md", folder: "openspec-specs", name: "caching" }));

    // A new doc is an OpenSpec change: proposal, tasks and a delta spec.
    const made = await call("POST", "/api/tree/new-doc", { type: "prd", title: "Add cache" });
    expect(made.body).toMatchObject({ ref: "openspec/changes/add-cache/proposal.md", group: "add-cache" });
    for (const f of ["proposal.md", "tasks.md", "specs/add-cache/spec.md"])
      expect((await call("GET", `/api/project-doc?path=openspec/changes/add-cache/${f}`)).status).toBe(200);
    expect((await call("GET", "/api/project-doc?path=openspec/changes/add-cache/specs/add-cache/spec.md")).body.text).toContain("## ADDED Requirements");
    t = await tree();
    const change = t.items.filter((i: { group?: string }) => i.group === "add-cache").map((i: { name: string }) => i.name);
    expect(change).toEqual(["proposal", "spec: add-cache", "tasks"]);
    // Each change's files are listed together.
    const groups = t.items.filter((i: { group?: string }) => i.group).map((i: { group: string }) => i.group);
    expect(groups).toEqual([...groups].sort());
    // Specs and Changes follow openspec/: nothing is moved into them by hand.
    expect((await call("POST", "/api/tree/place", { kind: "doc", ref: "docs/x.md", folder: "openspec-specs" })).status).toBe(400);

    // Back to Spatial Views Spec: PRD, MDD, Gap and Doc again.
    await call("PUT", "/api/settings", { spec_format: "spatial-views" });
    t = await tree();
    expect(t.doc_types.map((d: { id: string }) => d.id)).toEqual(["prd", "mdd", "gap", "plain"]);
    expect(t.folders[0]).toEqual({ id: "specs", name: "Specs" });
  });
});
