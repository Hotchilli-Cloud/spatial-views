import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harness, type Harness } from "./mcp-helpers.js";

/**
 * PRD v8 §9.4: the demo in examples/shop. Copy it out, make the three repos git
 * repos, register every folder as a source of a new project, and scan_source
 * all of it. The two deliberate drifts must be visible in what the scans return.
 */

const DEMO = join(__dirname, "..", "examples", "shop");
let h: Harness;
let src: string;
const scans: Record<string, any> = {};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", "-c", "commit.gpgsign=false", ...args], { cwd }).toString().trim();

beforeAll(async () => {
  src = mkdtempSync(join(tmpdir(), "sv-shop-sources-"));
  cpSync(DEMO, src, { recursive: true });
  for (const r of ["api", "web", "worker"]) {
    git(join(src, r), "init", "-q");
    git(join(src, r), "add", ".");
    git(join(src, r), "commit", "-qm", "initial");
  }
  h = await harness();
  await h.call("create_project", { name: "shop" });
  for (const p of ["api", "web", "worker", "docs", "diagrams"]) await h.data("add_source", { path: join(src, p) });
  for (const p of ["api", "web", "worker", "docs", "diagrams"]) scans[p] = await h.data("scan_source", { source_id: p });
});

afterAll(async () => {
  await h.close();
  rmSync(src, { recursive: true, force: true });
});

const routes = (s: any): string[] => (s.http_routes ?? []).map((r: { method: string; path: string }) => `${r.method} ${r.path}`).sort();
const queues = (s: any): string[] => [...new Set<string>((s.queues ?? []).map((q: { name: string }) => q.name))].sort();

describe("examples/shop, end to end", () => {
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
    expect(queues(scans.api)).toEqual(["order.created"]);
    expect(scans.api.db.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(["pg", "products", "orders"]));
    expect(scans.web.cross_repo_calls.filter((c: { target?: string }) => c.target === "api").length).toBeGreaterThan(0);
    expect(queues(scans.worker)).toEqual(["order.created", "stock.low"]);
    expect(scans.worker.queues).toContainEqual(expect.objectContaining({ name: "order.created", op: "consume" }));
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
    expect((await h.call("save_report", { name: "onboarding", markdown: "# Shop\n" })).text).toContain("pinned to View System Overview");
    expect((await h.call("pin", { path: "docs:pbis/PBI-3-order-status.md", view: "System Overview" })).isError).toBe(false);
  });

  it("never wrote to a source", () => {
    expect(git(join(src, "api"), "status", "--porcelain")).toBe("");
    expect(execFileSync("find", [src, "-newer", join(src, "api", ".git", "HEAD"), "-type", "f", "-not", "-path", "*/.git/*"]).toString()).toBe("");
  });
});
