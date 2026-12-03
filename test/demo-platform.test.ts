import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "./tmp.js";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { walk } from "./fs-snapshot.js";
import { globalHarness, RM_RETRY } from "./mcp-helpers.js";
import { AREAS, drawPlatform, OVERVIEW, SOURCES } from "../src/demo/platform.js";

/**
 * The demo in examples/platform (Direction, 22 Nov 2026), from a global
 * install. Copy it out next to the decoy folders examples/other-*, the way a
 * disk holds many unrelated repos. Create the project, add its five repos and
 * docs (never the decoys), scan them, and draw what pre-audit draws: the
 * System Overview, a Sub View per area, the PRD and SDD pinned to each. Every
 * file-system call the server makes is traced: none may touch a decoy.
 */

/** Every path the server passed to node:fs (promises or sync), from here on. */
const touched = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const names = ["readFile", "readdir", "lstat", "stat", "realpath", "open", "opendir", "access", "readlink", "watch"] as const;
  const wrapped: Record<string, unknown> = {};
  for (const n of names) {
    const fn = (real as Record<string, any>)[n];
    wrapped[n] = (p: unknown, ...rest: unknown[]) => (touched.push(String(p)), fn(p, ...rest));
  }
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const names = ["readFileSync", "readdirSync", "statSync", "lstatSync", "existsSync", "realpathSync", "watch", "createReadStream", "openSync"] as const;
  const wrapped: Record<string, unknown> = {};
  for (const n of names) {
    const fn = (real as Record<string, any>)[n];
    wrapped[n] = (p: unknown, ...rest: unknown[]) => (touched.push(String(p)), fn(p, ...rest));
    // realpathSync.native (what test/tmp.ts uses) is traced too.
    if (fn.native) (wrapped[n] as any).native = (p: unknown, ...rest: unknown[]) => (touched.push(String(p)), fn.native(p, ...rest));
  }
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});

const EXAMPLES = join(__dirname, "..", "examples");
const DEMO = join(EXAMPLES, "platform");
const DECOYS = ["other-billing", "other-notes"];
const REPOS = ["frontend", "api", "auth", "products", "pricing"];
let h: Awaited<ReturnType<typeof globalHarness>>;
/** The disk: the platform's folders and the decoys side by side. */
let disk: string;
let src: string;
const scans: Record<string, any> = {};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", "-c", "commit.gpgsign=false", ...args], { cwd }).toString().trim();

const decoy = (d: string) => join(disk, d);

beforeAll(async () => {
  disk = mkdtempSync(join(tmpdir(), "sv-disk-"));
  src = join(disk, "platform");
  cpSync(DEMO, src, { recursive: true });
  for (const d of DECOYS) cpSync(join(EXAMPLES, d), decoy(d), { recursive: true });
  for (const r of REPOS) {
    git(join(src, r), "init", "-q");
    git(join(src, r), "add", ".");
    git(join(src, r), "commit", "-qm", "initial");
  }
  git(decoy("other-billing"), "init", "-q");
  // A link inside a source that points at a decoy: scans must not follow it, nor pins.
  symlinkSync(decoy("other-billing"), join(src, "docs", "billing-link"));
  h = await globalHarness();
});

afterAll(async () => {
  await h.close();
  rmSync(disk, RM_RETRY);
});

const routes = (s: any): string[] => (s.http_routes ?? []).map((r: { method: string; path: string }) => `${r.method} ${r.path}`).sort();
const queues = (s: any): string[] => [...new Set<string>((s.queues ?? []).map((q: { name: string }) => q.name))].sort();
type Box = { x: number; y: number };
const overlap = (a: Box, b: Box, w = 170, hh = 48) => Math.abs(a.x - b.x) < w && Math.abs(a.y - b.y) < hh;

// Drawing the platform is slow under load: 5s timed out on windows-latest (CI, 27 Nov 2026) and in full local runs.
describe("examples/platform, end to end", { timeout: process.platform === "win32" ? 30_000 : 15_000 }, () => {
  it("starts with no projects, and the read tools refuse until one is picked", async () => {
    expect(await h.data("list_projects")).toEqual([]);
    for (const t of ["list_views", "list_sources", "get_project"]) {
      const r = await h.call(t);
      expect(r, t).toMatchObject({ isError: true, text: "pick a project: list_projects, then use_project" });
    }
    expect((await h.call("scan_source", { source_id: decoy("other-billing") })).text).toBe("pick a project: list_projects, then use_project");
  });

  it("creates the project; each repo added gets a module on the System Overview, laid out as it goes", async () => {
    const p = await h.data("create_project", { name: "platform" });
    expect(p).toMatchObject({ name: "platform", slug: "platform", kind: "home", sources: [], views: [{ id: "system-overview", name: "System Overview", type: "high-level", modules: 0 }] });
    for (const f of SOURCES) await h.data("add_source", { path: join(src, f) });
    const overview = await h.data("get_view", { view: "System Overview", format: "json" });
    expect(overview.modules.map((m: { id: string }) => m.id)).toEqual(REPOS);
    expect(overview.auto_layout).toBe(true);
    const ms = overview.modules as Box[];
    for (const [i, a] of ms.entries()) for (const b of ms.slice(i + 1)) expect(overlap(a, b)).toBe(false);
    for (const f of SOURCES) scans[f] = await h.data("scan_source", { source_id: f });
  });

  it("registers the six sources with the right kinds", async () => {
    const sources = await h.data("list_sources");
    expect(sources.map((s: { id: string; kind: string }) => `${s.id}:${s.kind}`)).toEqual([...REPOS.map((r) => `${r}:repo`), "docs:docs"]);
  });

  it("reads the repos: entry points, routes, queues, stores and the calls between them", () => {
    for (const r of REPOS) {
      expect(scans[r].languages, r).toEqual({ JavaScript: expect.any(Number) });
      expect(scans[r].manifests[0], r).toMatchObject({ kind: "npm", name: `platform-${r}` });
    }
    expect(routes(scans.api)).toEqual(["GET /health", "GET /prices/:productId", "GET /products", "GET /products/:id", "POST /auth/login", "POST /quotes"]);
    expect(routes(scans.auth)).toEqual(["GET /.well-known/jwks.json", "POST /login", "POST /token/refresh"]);
    expect(routes(scans.products)).toEqual(["GET /products", "GET /products/:id"]);
    expect(routes(scans.pricing)).toEqual(["GET /prices/:productId", "POST /quotes"]);
    expect(queues(scans.products)).toEqual(["products.changed"]);
    expect(queues(scans.pricing)).toEqual(expect.arrayContaining(["products.changed"]));
    expect(scans.auth.db.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(["pg", "users"]));
    expect(scans.products.db.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(["pg", "products"]));
    const targets = (r: string) => [...new Set(scans[r].cross_repo_calls.map((c: { target?: string }) => c.target).filter(Boolean))].sort();
    expect(targets("api")).toEqual(["auth", "frontend", "pricing", "products"]);
    expect(targets("frontend")).toEqual(["api"]);
  });

  it("reads the docs: a PRD and an SDD per area", () => {
    const kinds = Object.fromEntries(scans.docs.docs.map((d: { path: string; kind: string }) => [d.path, d.kind]));
    expect(kinds).toEqual(Object.fromEntries(REPOS.flatMap((r) => [[`${r}/PRD.md`, "prd"], [`${r}/SDD.md`, "sdd"]])));
  });

  it("draws what pre-audit draws: the System Overview, a Sub View per area, the docs pinned; nothing else", async () => {
    await drawPlatform(h.call);
    const views = await h.data("list_views");
    expect(views.map((v: { id: string }) => v.id).sort()).toEqual(["system-overview", ...REPOS.map((r) => `${r}-view`)].sort());
    const overview = await h.data("get_view", { view: "system-overview", format: "json" });
    expect(overview.modules.map((m: { name: string; type: string; linked_view_id: string }) => [m.name, m.type, m.linked_view_id])).toEqual(
      AREAS.map((a) => [a.name, a.type, `${a.id}-view`]),
    );
    expect(overview.connections).toHaveLength(OVERVIEW.length);
    expect(overview.lanes).toBeUndefined();
    // Drawn top down, as an architect would: Frontend, then the API, then the services in one row.
    const y = (id: string) => overview.modules.find((m: { id: string }) => m.id === id).y;
    expect(y("frontend")).toBeLessThan(y("api"));
    expect(y("api")).toBeLessThan(y("auth"));
    // Auth, Products and Pricing side by side in one row, Products next to Pricing (it tells Pricing).
    expect(new Set(["auth", "products", "pricing"].map(y)).size).toBe(1);
    const x = (id: string) => overview.modules.find((m: { id: string }) => m.id === id).x;
    const order = ["auth", "products", "pricing"].sort((p, q) => x(p) - x(q));
    expect(Math.abs(order.indexOf("products") - order.indexOf("pricing"))).toBe(1);
    // No more than about 9 modules on a View: drill into Sub Views instead.
    expect(overview.modules.length).toBeLessThanOrEqual(9);
    for (const a of AREAS) {
      const v = await h.data("get_view", { view: `${a.id}-view`, format: "json" });
      expect(v.modules.length, a.id).toBeGreaterThanOrEqual(3);
      expect(v.modules.length, a.id).toBeLessThanOrEqual(6);
      for (const m of v.modules) expect(m.type, `${a.id}/${m.name}`).toBeTruthy();
      for (const m of v.modules) expect(m.files?.length, `${a.id}/${m.name}`).toBeGreaterThan(0);
      const ms = v.modules as Box[];
      for (const [i, p] of ms.entries()) for (const q of ms.slice(i + 1)) expect(overlap(p, q)).toBe(false);
      const pins = await h.data("list_pins", { module: a.id, view: "system-overview" });
      expect(pins.map((p: { path: string }) => p.path).sort()).toEqual([`docs:${a.id}/PRD.md`, `docs:${a.id}/SDD.md`]);
    }
    // No Gaps, lanes or reports.
    const dir = join(h.home, "projects", "platform");
    // The folder store makes a kind's folder on its first write, so a missing folder is none.
    const files = (d: string) => (existsSync(d) ? readdirSync(d) : []);
    expect(files(join(dir, "gaps")).filter((f) => f.endsWith(".json"))).toEqual([]);
    expect(files(join(dir, "reports")).length).toBe(0);
  });

  it("records the audit against the repos' commits", async () => {
    const r = await h.data("record_audit", { kind: "pre-audit" });
    expect(r.sources.find((s: { id: string }) => s.id === "api").last_audit_sha).toBe(git(join(src, "api"), "rev-parse", "HEAD"));
    expect(r.sources.find((s: { id: string }) => s.id === "docs").last_audit_sha).toBe(r.audit.at);
  });

  it("refuses every path outside the platform's sources, with the allowed list", async () => {
    const refusals = [
      await h.call("scan_source", { source_id: decoy("other-billing") }),
      await h.call("scan_source", { source_id: "other-billing" }),
      await h.call("add_file_pointer", { module: "api", in_view: "system-overview", path: join(decoy("other-billing"), "src/server.js") }),
      await h.call("add_file_pointer", { module: "api", in_view: "system-overview", path: "api:../../other-billing/src/server.js" }),
      await h.call("add_file_pointer", { module: "api", in_view: "system-overview", path: "src/server.js" }),
      await h.call("pin", { path: join(decoy("other-notes"), "README.md"), view: "system-overview" }),
      await h.call("pin", { path: "docs:billing-link/README.md", view: "system-overview" }),
    ];
    for (const r of refusals) {
      expect(r.isError, r.text).toBe(true);
      expect(r.text).toMatch(/Allowed: frontend \(.+\), api \(.+\), auth \(.+\), products \(.+\), pricing \(.+\), docs \(.+\)/);
    }
    expect(JSON.stringify(scans.docs)).not.toContain("billing");
  });

  it("never touched a decoy folder: no read, no stat, no realpath", () => {
    const real = (p: string) => resolve(p);
    const hits = touched.filter((p) => DECOYS.some((d) => real(p).startsWith(decoy(d))) || p.replace(/\\/g, "/").includes("billing-link/"));
    expect(hits).toEqual([]);
    expect(touched.some((p) => p.startsWith(join(src, "api")))).toBe(true);
  });

  it("never wrote to a source", () => {
    for (const r of REPOS) expect(git(join(src, r), "status", "--porcelain"), r).toBe("");
    const head = walk(join(src, "api", ".git")).find((e) => e.path === "HEAD")!.mtimeMs;
    const isGit = (p: string) => p.split("/").includes(".git");
    expect(walk(src).filter((e) => e.type === "file" && !isGit(e.path) && e.mtimeMs > head).map((e) => e.path)).toEqual([]);
    expect(walk(disk).filter((e) => e.path.split("/").pop()!.startsWith(".spatial")).map((e) => e.path)).toEqual([]);
  });
});
