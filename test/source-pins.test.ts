import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveDocPath } from "../src/core/project.js";
import { harness, type Harness } from "./mcp-helpers.js";

let h: Harness;
let outside: string;

beforeEach(async () => {
  h = await harness();
  outside = await mkdtemp(join(tmpdir(), "sv-docs-"));
  await mkdir(join(outside, "docs/pbis"), { recursive: true });
  await writeFile(join(outside, "docs/prd.md"), "# PRD\n\nThe API SHALL list products.\n");
  await writeFile(join(outside, "docs/pbis/PBI-1.md"), "# PBI-1\n");
  // The temp repo is a single-repo project; the docs folder is one of its sources.
  await h.call("add_source", { path: join(outside, "docs") });
});
afterEach(async () => {
  await h.close();
  await rm(outside, { recursive: true, force: true });
});

describe("docs in a source", () => {
  it("resolveDocPath reads <source_id>:<path>, refuses escapes, and leaves plain paths repo-relative", async () => {
    expect(await resolveDocPath(h.root, "docs:prd.md")).toEqual({ rel: "docs:prd.md", abs: join(outside, "docs/prd.md"), source: "docs" });
    expect((await resolveDocPath(h.root, "docs:pbis\\PBI-1.md")).rel).toBe("docs:pbis/PBI-1.md");
    await expect(resolveDocPath(h.root, "docs:../secret.md")).rejects.toThrow(/outside source/);
    expect(await resolveDocPath(h.root, "notes/a.md")).toEqual({ rel: "notes/a.md", abs: join(h.root, "notes/a.md") });
  });

  it("pin, list_pins and get_context work with a doc in a source", async () => {
    expect((await h.call("pin", { path: "docs:prd.md", module: "API Gateway" })).text).toBe("pinned docs:prd.md to API Gateway (high-level)");
    expect((await h.call("pin", { path: "docs:missing.md", view: "high-level" })).isError).toBe(true);
    expect(await h.data("list_pins", { path: "docs:prd.md" })).toEqual([{ path: "docs:prd.md", kind: "module", view_id: "high-level", module_id: "api" }]);
    await h.call("add_file_pointer", { module: "api", in_view: "high-level", path: "docs:pbis/PBI-1.md" });
    expect((await h.spatial.views.get("high-level")).modules[1]!.files).toEqual(["docs:pbis/PBI-1.md"]);
    const gap = await h.data("create_gap", { title: "List products", view: "high-level", modules: ["api"] });
    const ctx = (await h.call("get_context", { gap: gap.id, format: "json" })).text;
    expect(ctx).toContain("The API SHALL list products.");
  });
});

describe("draft Gaps", () => {
  it("create_gap draft: true makes a draft with no OpenSpec change; update_gap draft: false confirms it", async () => {
    const g = await h.data("create_gap", { title: "Documented GET /orders/:id is missing", view: "high-level", modules: ["api"], draft: true });
    expect(g).toMatchObject({ draft: true, state: "open" });
    expect(g.openspec_change).toBeUndefined();
    const ok = await h.data("update_gap", { gap: g.id, draft: false });
    expect(ok.draft).toBeUndefined();
  });
});
