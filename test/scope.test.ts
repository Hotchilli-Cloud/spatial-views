import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "./tmp.js";
import { join, parse, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiHandler } from "../src/core/api.js";
import { homeDir, Session } from "../src/core/home.js";
import { isFsRoot } from "../src/core/paths.js";
import { PICK_PROJECT } from "../src/core/scope.js";
import { NO_PROJECT_TOOLS } from "../src/mcp/project-tools.js";
import { TOOL_NAMES } from "../src/mcp/server.js";
import { snapshot } from "./fs-snapshot.js";
import { globalHarness, harness } from "./mcp-helpers.js";

/** Valid arguments for every tool, so a refusal is the server's and not the input check's. */
const ARGS: Record<string, Record<string, unknown>> = {
  get_view: { view: "x" },
  open_view: { view: "x" },
  create_view: { name: "x" },
  add_module: { view: "x", name: "x" },
  connect: { view: "x", from: "a", to: "b" },
  move_module: { module: "x", x: 0, y: 0 },
  update_module: { module: "x" },
  remove: { view: "x" },
  link_module: { module: "x", view: "y" },
  unlink_module: { module: "x" },
  layout_view: { view: "x" },
  get_version: { view: "x", n: 1 },
  restore_version: { view: "x", n: 1 },
  name_version: { view: "x", name: "x" },
  create_type: { name: "x" },
  create_toolbox: { name: "x" },
  create_doc: { type: "prd" },
  add_file_pointer: { module: "x", path: "/etc/passwd" },
  set_lanes: { view: "x", lanes: [] },
  assign_lane: { module: "x", lane: "" },
  add_message: { view: "x", from: "a", to: "b", text: "t" },
  create_gap: { title: "t", view: "x", modules: ["a"] },
  update_gap: { gap: "x" },
  get_context: { gap: "x" },
  pin: { path: "/etc/passwd", view: "x" },
  import_docs: { path: "/etc" },
  add_source: { path: "/etc" },
  remove_source: { source: "x" },
  record_audit: { kind: "pre-audit" },
  save_report: { name: "x", markdown: "x" },
  scan_source: { source_id: "/etc" },
  suggest_sources: { source_id: "/etc" },
};

let g: Awaited<ReturnType<typeof globalHarness>>;
let disk: string;
let api: string;
let docs: string;
let elsewhere: string;
const allowed = /Allowed: api \(.+\), docs \(.+\)$/;

beforeEach(async () => {
  g = await globalHarness();
  disk = await mkdtemp(join(tmpdir(), "sv-scope-"));
  api = join(disk, "api");
  docs = join(disk, "docs");
  elsewhere = join(disk, "elsewhere");
  await mkdir(join(api, ".git"), { recursive: true });
  await mkdir(join(api, "src"), { recursive: true });
  await writeFile(join(api, "src/server.js"), "app.get('/health', h);\n");
  await mkdir(join(docs, "pbis"), { recursive: true });
  await writeFile(join(docs, "prd.md"), "# PRD\n\nThe API SHALL answer /health.\n");
  await mkdir(elsewhere);
  await writeFile(join(elsewhere, "secret.md"), "# Secret\n\nNever read me.\n");
  await symlink(elsewhere, join(docs, "out-dir"));
  await symlink(join(elsewhere, "secret.md"), join(docs, "out.md"));
  await symlink(join(docs, "prd.md"), join(docs, "pbis", "in.md"));
});
afterEach(async () => {
  await g.close();
  await rm(disk, { recursive: true, force: true });
});

const ready = async () => {
  await g.data("create_project", { name: "Shop" });
  await g.data("add_source", { path: api });
  await g.data("add_source", { path: docs });
};

describe("with no project in use", () => {
  it("every tool but list_projects, create_project and use_project refuses with 'pick a project'", async () => {
    const gated = TOOL_NAMES.filter((t) => !(NO_PROJECT_TOOLS as readonly string[]).includes(t));
    expect(gated.length).toBe(TOOL_NAMES.length - 3);
    for (const t of gated) expect(await g.call(t, ARGS[t] ?? {}), t).toMatchObject({ isError: true, text: PICK_PROJECT });
  });

  it("the canvas API answers 409 with the same words, but lists and creates projects", async () => {
    const session = new Session({ home: g.home });
    const handler = createApiHandler(session);
    const http: Server = createHttp(async (req, res) => {
      if (!(await handler(req, res))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    try {
      expect(await (await fetch(`${base}/api/projects`)).json()).toEqual({ projects: [], active: null });
      for (const p of ["/api/views", "/api/project", "/api/gaps", `/api/doc?path=${encodeURIComponent(join(elsewhere, "secret.md"))}`]) {
        const r = await fetch(base + p);
        expect(r.status, p).toBe(409);
        expect(await r.json()).toEqual({ error: PICK_PROJECT });
      }
      const post = (p: string, body: unknown) =>
        fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await post("/api/projects", { name: "Shop" })).status).toBe(201);
      expect((await (await fetch(`${base}/api/views`)).json()).map((v: { id: string }) => v.id)).toEqual(["system-overview"]);
      const r = await fetch(`${base}/api/doc?path=${encodeURIComponent(join(elsewhere, "secret.md"))}`);
      expect(r.status).toBe(400);
      expect((await r.json()).error).toMatch(/outside the project's sources. Allowed: none yet/);
    } finally {
      await new Promise((r) => http.close(r));
    }
  });
});

describe("the project is the boundary", () => {
  it("scan_source takes only a source: another folder, or a path with .., is refused with the allowed list", async () => {
    await ready();
    expect((await g.data("scan_source", { source_id: api })).source.id).toBe("api");
    for (const bad of [elsewhere, `${api}/..`, join(api, "src"), "nope"]) {
      const r = await g.call("scan_source", { source_id: bad });
      expect(r.isError, bad).toBe(true);
      expect(r.text).toMatch(allowed);
    }
  });

  it("scan_source does not follow links out of a source", async () => {
    await ready();
    const scan = JSON.stringify(await g.data("scan_source", { source_id: "docs" }));
    expect(scan).toContain("prd.md");
    expect(scan).not.toContain("secret");
  });

  it("add_file_pointer refuses a full path elsewhere, a .. escape, a link out, and a bare path", async () => {
    await ready();
    const at = { module: "api", in_view: "system-overview" };
    expect((await g.call("add_file_pointer", { ...at, path: join(api, "src/server.js") })).text).toBe(
      "api:src/server.js is on api (system-overview)",
    );
    for (const path of [join(elsewhere, "secret.md"), "api:../elsewhere/secret.md", `${api}/../elsewhere/secret.md`, "docs:out.md", "docs:out-dir/secret.md", "src/server.js"]) {
      const r = await g.call("add_file_pointer", { ...at, path });
      expect(r.isError, path).toBe(true);
      expect(r.text, path).toMatch(allowed);
    }
    const v = await g.data("get_view", { view: "system-overview", format: "json" });
    expect(v.modules[0].files).toEqual(["api:src/server.js"]);
  });

  it("pin refuses the same, and allows a link that stays inside its source", async () => {
    await ready();
    for (const path of [join(elsewhere, "secret.md"), "docs:../elsewhere/secret.md", "docs:out.md", "docs:out-dir/secret.md", "nope:prd.md"]) {
      const r = await g.call("pin", { path, view: "system-overview" });
      expect(r.isError, path).toBe(true);
      expect(r.text, path).toMatch(allowed);
    }
    expect((await g.call("pin", { path: "docs:pbis/in.md", view: "system-overview" })).text).toBe("pinned docs:prd.md to View System Overview");
    expect((await g.call("pin", { path: join(docs, "prd.md"), module: "api", view: "system-overview" })).text).toBe(
      "pinned docs:prd.md to api (system-overview)",
    );
  });

  it("get_context reads nothing from a source once it is taken off the project", async () => {
    await ready();
    await g.call("pin", { path: "docs:prd.md", module: "api", view: "system-overview" });
    const gap = await g.data("create_gap", { title: "Health", view: "system-overview", modules: ["api"] });
    expect((await g.call("get_context", { gap: gap.id, format: "json" })).text).toContain("SHALL answer /health");
    await g.data("remove_source", { source: "docs" });
    expect((await g.call("get_context", { gap: gap.id, format: "json" })).text).not.toContain("SHALL answer /health");
  });

  it("add_source refuses a relative path, the home folder, and a folder that holds it", async () => {
    await g.data("create_project", { name: "Shop" });
    for (const path of ["api", "../api", g.home, join(g.home, "projects"), "/"]) {
      const r = await g.call("add_source", { path });
      expect(r.isError, path).toBe(true);
    }
  });

  it("add_source refuses every drive root, not only the home folder's drive", async () => {
    await g.data("create_project", { name: "Shop" });
    // On the Windows runner the work drive (D:\) is not the drive that holds home (C:\).
    const roots = new Set(["/", parse(process.cwd()).root, parse(g.home).root, parse(tmpdir()).root]);
    for (const path of roots) {
      const r = await g.call("add_source", { path });
      expect(r.isError, path).toBe(true);
      expect(r.text, path).toMatch(/root of a drive/);
    }
  });

  it("a drive root is a root on every OS, whichever drive home is on", () => {
    for (const p of ["C:\\", "D:\\", "d:/", "\\\\server\\share\\"]) expect(isFsRoot(p, "win32"), p).toBe(true);
    for (const p of ["D:\\a", "C:\\Users\\me", "\\\\server\\share\\x"]) expect(isFsRoot(p, "win32"), p).toBe(false);
    expect(isFsRoot("/", "linux")).toBe(true);
    expect(isFsRoot("/", "darwin")).toBe(true);
    for (const p of ["/home", "/mnt/d", "/Users/me"]) expect(isFsRoot(p, "linux"), p).toBe(false);
  });

  it("import_docs is refused in a home project: docs are read where they are", async () => {
    await ready();
    expect((await g.call("import_docs", { path: docs })).text).toMatch(/scan_source the docs source/);
  });

  it("never writes to a source, from create_project to save_report", async () => {
    const before = snapshot(disk);
    await ready();
    await g.data("scan_source", { source_id: "api" });
    await g.call("add_file_pointer", { module: "api", in_view: "system-overview", path: "api:src/server.js" });
    await g.call("pin", { path: "docs:prd.md", view: "system-overview" });
    await g.call("save_report", { name: "onboarding", markdown: "# Shop" });
    await g.data("record_audit", { kind: "pre-audit" });
    await g.call("create_gap", { title: "x", view: "system-overview", modules: ["api"], draft: true });
    expect(snapshot(disk)).toEqual(before);
    expect(await readFile(join(g.home, "projects/shop/reports/onboarding.md"), "utf8")).toBe("# Shop\n");
  });
});

describe("projects", () => {
  it("use_project switches, and each project sees only its own Views and sources", async () => {
    await ready();
    await g.data("create_project", { name: "Billing" });
    expect(await g.data("list_sources")).toEqual([]);
    expect((await g.call("scan_source", { source_id: "api" })).text).toMatch(/Allowed: none yet/);
    expect((await g.data("list_projects")).map((p: { slug: string; active: boolean }) => `${p.slug}:${p.active}`)).toEqual([
      "shop:false",
      "billing:true",
    ]);
    const shop = await g.data("use_project", { project: "Shop" });
    expect(shop.sources.map((s: { id: string }) => s.id)).toEqual(["api", "docs"]);
    expect((await g.call("use_project", { project: "nope" })).text).toMatch(/no project nope \(have: shop, billing\)/);
    expect((await g.call("create_project", { name: "shop" })).isError).toBe(true);
  });

  it("the home folder is SPATIAL_VIEWS_HOME, else ~/SpatialViews", () => {
    expect(homeDir({ SPATIAL_VIEWS_HOME: "/tmp/svh" })).toBe(resolve("/tmp/svh"));
    expect(homeDir({})).toMatch(/[\\/]SpatialViews$/);
  });

  it("a single-repo project (init, 0.1.0 .spatial/) still works, and refuses paths outside the repo", async () => {
    const h = await harness();
    try {
      expect((await h.data("list_views")).map((v: { id: string }) => v.id)).toEqual(["api-internals", "high-level"]);
      await h.write("src/a.ts", "export {};\n");
      expect((await h.call("add_file_pointer", { module: "api", in_view: "high-level", path: "src/a.ts" })).isError).toBe(false);
      await symlink(elsewhere, join(h.root, "linked"));
      for (const path of [join(elsewhere, "secret.md"), "../x.md", "linked/secret.md"]) {
        const r = await h.call("pin", { path, view: "high-level" });
        expect(r.isError, path).toBe(true);
        expect(r.text, path).toMatch(/Allowed: repo \(/);
      }
      expect((await h.call("import_docs", { path: "linked" })).isError).toBe(true);
    } finally {
      await h.close();
    }
  });
});
