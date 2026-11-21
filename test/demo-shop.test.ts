import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { globalHarness } from "./mcp-helpers.js";

/**
 * PRD v9 §9.4: the demo in examples/shop, from a global install. Copy the shop
 * out next to the decoy folders examples/other-*, the way a disk holds many
 * unrelated repos. Start with no projects, create one, add the shop's folders
 * (never the decoys) and scan_source all of it. The two deliberate drifts must
 * be visible, and every file-system call the server makes is traced: none may
 * touch a decoy, not even to look at it.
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
  }
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});

const EXAMPLES = join(__dirname, "..", "examples");
const DEMO = join(EXAMPLES, "shop");
const DECOYS = ["other-billing", "other-notes"];
let h: Awaited<ReturnType<typeof globalHarness>>;
/** The disk: the shop's folders and the decoys side by side. */
let disk: string;
let src: string;
const scans: Record<string, any> = {};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", "-c", "commit.gpgsign=false", ...args], { cwd }).toString().trim();

const decoy = (d: string) => join(disk, d);

beforeAll(async () => {
  disk = mkdtempSync(join(tmpdir(), "sv-disk-"));
  src = join(disk, "shop");
  cpSync(DEMO, src, { recursive: true });
  for (const d of DECOYS) cpSync(join(EXAMPLES, d), decoy(d), { recursive: true });
  for (const r of ["api", "web", "worker"]) {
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
  rmSync(disk, { recursive: true, force: true });
});

const routes = (s: any): string[] => (s.http_routes ?? []).map((r: { method: string; path: string }) => `${r.method} ${r.path}`).sort();
const queues = (s: any): string[] => [...new Set<string>((s.queues ?? []).map((q: { name: string }) => q.name))].sort();

describe("examples/shop, end to end", () => {
  it("starts with no projects, and the read tools refuse until one is picked", async () => {
    expect(await h.data("list_projects")).toEqual([]);
    for (const t of ["list_views", "list_sources", "get_project", "list_gaps"]) {
      const r = await h.call(t);
      expect(r, t).toMatchObject({ isError: true, text: "pick a project: list_projects, then use_project" });
    }
    expect((await h.call("get_view", { view: "system-overview" })).text).toBe("pick a project: list_projects, then use_project");
    expect((await h.call("scan_source", { source_id: decoy("other-billing") })).text).toBe("pick a project: list_projects, then use_project");
  });

  it("creates the project with a System Overview, and adds the shop's folders: one module per repo", async () => {
    const p = await h.data("create_project", { name: "shop" });
    expect(p).toMatchObject({ name: "shop", slug: "shop", kind: "home", sources: [], views: [{ id: "system-overview", name: "System Overview", type: "high-level", modules: 0 }] });
    expect(p.dir).toBe(join(h.home, "projects", "shop"));
    expect((await h.data("list_projects"))).toEqual([expect.objectContaining({ slug: "shop", active: true })]);
    for (const f of ["api", "web", "worker", "docs", "diagrams"]) await h.data("add_source", { path: join(src, f) });
    const overview = await h.data("get_view", { view: "System Overview", format: "json" });
    expect(overview.modules.map((m: { id: string }) => m.id)).toEqual(["api", "web", "worker"]);
    for (const f of ["api", "web", "worker", "docs", "diagrams"]) scans[f] = await h.data("scan_source", { source_id: f });
  });

  it("registers the five sources with the right kinds", async () => {
    const sources = await h.data("list_sources");
    expect(sources.map((s: { id: string; kind: string }) => `${s.id}:${s.kind}`)).toEqual([
      "api:repo", "web:repo", "worker:repo", "docs:docs", "diagrams:diagrams",
    ]);
  });

  it("reads the three repos: entry points, routes, queues, DB and cross-repo calls", () => {
    for (const r of ["api", "web", "worker"]) {
      expect(scans[r].languages).toEqual({ JavaScript: expect.any(Number) });
      expect(scans[r].manifests[0]).toMatchObject({ kind: "npm", name: `shop-${r}` });
    }
    expect(scans.api.entry_points).toEqual(["src/server.js"]);
    expect(scans.worker.entry_points).toEqual(["src/worker.js"]);
    expect(routes(scans.api)).toEqual(["GET /health", "GET /products", "GET /products/:id", "POST /orders"]);
    expect(queues(scans.api)).toEqual(["worker.orders"]);
    expect(scans.api.db.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(["pg", "products", "orders"]));
    expect(scans.web.cross_repo_calls.filter((c: { target?: string }) => c.target === "api").length).toBeGreaterThan(0);
    expect(queues(scans.worker)).toEqual(["stock.low", "worker.orders"]);
    expect(scans.worker.queues).toContainEqual(expect.objectContaining({ name: "worker.orders", op: "consume" }));
  });

  it("reads the docs: a PRD, an SDD and three PBIs", () => {
    const kinds = Object.fromEntries(scans.docs.docs.map((d: { path: string; kind: string }) => [d.path, d.kind]));
    expect(kinds).toEqual({
      "PRD.md": "prd",
      "SDD.md": "sdd",
      "pbis/PBI-1-browse-products.md": "pbi",
      "pbis/PBI-2-place-order.md": "pbi",
      "pbis/PBI-3-order-status.md": "pbi",
    });
  });

  it("reads the diagrams: a Mermaid checkout sequence and a draw.io system diagram", () => {
    const [seq, sys] = scans.diagrams.diagrams;
    expect(seq).toMatchObject({ path: "checkout.mmd", format: "mermaid", type: "sequence" });
    expect(seq.participants).toEqual(["Buyer", "Web", "API", "RabbitMQ", "Worker"]);
    expect(seq.messages).toContainEqual({ from: "Web", to: "API", text: "POST /orders" });
    expect(seq.messages).toContainEqual({ from: "Web", to: "API", text: "GET /orders/:id" });
    expect(sys).toMatchObject({ path: "system.drawio", format: "drawio" });
    expect(sys.nodes.map((n: { label: string }) => n.label)).toEqual(["Web", "API", "RabbitMQ", "Worker", "Postgres", "Mail service"]);
    expect(sys.edges).toContainEqual({ from: "worker", to: "db", label: "stock, status" });
  });

  it("shows the two deliberate drifts", () => {
    // 1. Documented, called by web, missing in api.
    const sdd = readFileSync(join(src, "docs", "SDD.md"), "utf8");
    expect(sdd).toContain("| GET | `/orders/:id` |");
    expect(readFileSync(join(src, "web", "src", "api.js"), "utf8")).toContain("/orders/${id}");
    expect(routes(scans.api)).not.toContain("GET /orders/:id");
    // 2. A queue in worker that no doc or diagram names.
    const documented = [
      ...[...sdd.matchAll(/`([a-z]+\.[a-z]+)`/g)].map((m) => m[1]),
      ...scans.diagrams.diagrams.flatMap((d: { edges: { label?: string }[] }) => d.edges.map((e) => e.label)),
    ];
    expect(queues(scans.worker).filter((q) => !documented.includes(q))).toEqual(["stock.low"]);
  });

  it("records the audit against the repos' commits, and pins the onboarding report", async () => {
    const r = await h.data("record_audit", { kind: "pre-audit" });
    const head = git(join(src, "api"), "rev-parse", "HEAD");
    expect(r.sources.find((s: { id: string }) => s.id === "api").last_audit_sha).toBe(head);
    expect(r.sources.find((s: { id: string }) => s.id === "docs").last_audit_sha).toBe(r.audit.at);
    expect((await h.call("save_report", { name: "onboarding", markdown: "# Shop\n" })).text).toBe(
      "wrote reports/onboarding.md, pinned to View System Overview (system-overview)",
    );
    expect(readFileSync(join(h.home, "projects", "shop", "reports", "onboarding.md"), "utf8")).toBe("# Shop\n");
    expect((await h.call("pin", { path: "docs:pbis/PBI-3-order-status.md", module: "api", view: "system-overview" })).isError).toBe(false);
  });

  it("refuses every path outside the shop's sources, with the allowed list", async () => {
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
      expect(r.text).toMatch(/Allowed: api \(.+\), web \(.+\), worker \(.+\), docs \(.+\), diagrams \(.+\)/);
    }
    // The link inside docs is not followed by the scan either.
    expect(JSON.stringify(scans.docs)).not.toContain("billing");
  });

  it("a fourth repo, once added, appears on the System Overview", async () => {
    const mail = join(disk, "mailer");
    mkdirSync(join(mail, "src"), { recursive: true });
    writeFileSync(join(mail, "src", "index.js"), "module.exports = {};\n");
    git(mail, "init", "-q");
    const r = await h.data("add_source", { path: mail });
    expect(r).toMatchObject({ added: true, source: { id: "mailer", kind: "repo" }, module: "system-overview/mailer" });
    const overview = await h.data("get_view", { view: "system-overview", format: "json" });
    expect(overview.modules.map((m: { id: string }) => m.id)).toEqual(["api", "web", "worker", "mailer"]);
    expect(await h.data("remove_source", { source: "mailer" })).toMatchObject({ removed: { id: "mailer" }, module_removed: "system-overview/mailer" });
    expect((await h.call("scan_source", { source_id: "mailer" })).isError).toBe(true);
  });

  it("never touched a decoy folder: no read, no stat, no realpath", () => {
    const real = (p: string) => resolve(p);
    const hits = touched.filter((p) => DECOYS.some((d) => real(p).startsWith(decoy(d))) || p.includes("billing-link/"));
    expect(hits).toEqual([]);
    // And the trace did see the shop being read, so the check is live.
    expect(touched.some((p) => p.startsWith(join(src, "api")))).toBe(true);
  });

  it("never wrote to a source", () => {
    expect(git(join(src, "api"), "status", "--porcelain")).toBe("");
    expect(execFileSync("find", [src, "-newer", join(src, "api", ".git", "HEAD"), "-type", "f", "-not", "-path", "*/.git/*"]).toString()).toBe("");
    expect(execFileSync("find", [disk, "-name", ".spatial*"]).toString()).toBe("");
  });
});
