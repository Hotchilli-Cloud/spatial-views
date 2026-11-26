import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { dirname, join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseDrawio, parseSequence, scanSource } from "../src/core/scan.js";
import { walk } from "./fs-snapshot.js";
import { harness, type Harness } from "./mcp-helpers.js";

let base: string;
const put = async (rel: string, body: string | Buffer) => {
  await mkdir(dirname(join(base, rel)), { recursive: true });
  await writeFile(join(base, rel), body);
};

beforeEach(async () => (base = await mkdtemp(join(tmpdir(), "sv-scan-"))));
afterEach(async () => rm(base, { recursive: true, force: true }));

async function repo(): Promise<string> {
  await put("api/.git/HEAD", "ref: refs/heads/main\n");
  await put("api/package.json", JSON.stringify({ name: "api", main: "src/server.js", dependencies: { pg: "1", amqplib: "1" }, scripts: { start: "node src/server.js" } }));
  await put("api/Dockerfile", "FROM node:20\nCMD [\"node\", \"src/server.js\"]\n");
  await put(
    "api/src/server.js",
    [
      'import express from "express";',
      'import { Pool } from "pg";',
      "const app = express();",
      'app.get("/products", list);',
      "app.post('/orders', create);",
      'router.delete(`/orders/:id`, remove);',
      'await channel.sendToQueue("order.created", buf);',
      'await pool.query("SELECT id, name FROM products WHERE id = $1");',
      'await pool.query(`INSERT INTO orders (id) VALUES ($1)`);',
      'const pay = await fetch(`${process.env.PAYMENTS_URL}/charge`);',
      'await fetch("http://worker:8080/jobs");',
      'const x = list.add("not-a-queue");',
    ].join("\n"),
  );
  await put("api/src/handler.py", '@app.route("/health", methods=["GET", "HEAD"])\ndef h(): pass\n\nif __name__ == "__main__":\n  run()\n');
  await put("api/src/server.test.js", 'app.get("/test-only", x);\n');
  await put("api/node_modules/x/index.js", 'app.get("/hidden", x);\n');
  await put("api/docs/README.md", "# API\n");
  await put("api/big.js", "x".repeat(300 * 1024));
  return join(base, "api");
}

describe("scanSource on a repo", () => {
  it("finds languages, manifests, entry points, routes, queues, DB and cross-repo calls", async () => {
    const r = await scanSource(await repo(), "repo", ["worker", "payments"]);
    expect(r.languages).toEqual({ JavaScript: 3, Python: 1 });
    expect(r.manifests.map((m) => m.kind).sort()).toEqual(["docker", "npm"]);
    expect(r.manifests.find((m) => m.kind === "npm")).toMatchObject({ name: "api", dependencies: ["pg", "amqplib"] });
    expect(r.entry_points).toContain("src/server.js");
    expect(r.entry_points).toContain("src/handler.py");
    expect(r.entry_points.some((e) => e.startsWith("Dockerfile: "))).toBe(true);
    expect(r.http_routes.map((x) => `${x.method} ${x.path}`).sort()).toEqual([
      "DELETE /orders/:id", "GET /health", "GET /products", "HEAD /health", "POST /orders",
    ]);
    expect(r.http_routes.find((x) => x.path === "/orders")).toMatchObject({ file: "src/server.js", line: 5 });
    expect(r.queues).toEqual([{ name: "order.created", op: "publish", file: "src/server.js", line: 7 }]);
    expect(r.db.filter((d) => d.kind === "sql").map((d) => `${d.op} ${d.name}`)).toEqual(["SELECT products", "INSERT orders"]);
    expect(r.db.some((d) => d.kind === "client" && d.name === "pg")).toBe(true);
    expect(r.cross_repo_calls.map((c) => [c.url, c.target])).toEqual(
      expect.arrayContaining([["http://worker:8080/jobs", "worker"], ["$PAYMENTS_URL", "payments"]]),
    );
    expect(r.tree).not.toContain("node_modules/x/index.js");
    expect(r.skipped.dirs).toContain("node_modules");
    expect(r.skipped.too_big).toBe(1);
    expect(r.truncated).toBe(true);
    expect(r.docs.map((d) => d.path)).toEqual(["docs/README.md"]);
  });

  it("respects max files and does not follow symlinks", async () => {
    const abs = await repo();
    await symlink(base, join(abs, "loop"));
    const r = await scanSource(abs, "repo", [], { maxFiles: 3 });
    expect(r.files).toBe(3);
    expect(r.truncated).toBe(true);
    expect(r.tree.some((t) => t.startsWith("loop"))).toBe(false);
  });

  it("refuses a folder that is not there", async () => {
    await expect(scanSource(join(base, "nope"), "repo")).rejects.toThrow(/not a folder/);
  });
});

describe("scanSource on docs", () => {
  it("lists .md by kind and OpenSpec specs and changes", async () => {
    await put("docs/prd.md", "# PRD: Shop\n\n```mermaid\nflowchart LR\n  a --> b\n```\n");
    await put("docs/sdd.md", "# System design\n");
    await put("docs/pbis/PBI-1.md", "# Checkout\n");
    await put("docs/notes.md", "# Notes\n");
    await put("docs/openspec/specs/orders/spec.md", "# Orders\n");
    await put("docs/openspec/changes/add-refunds/proposal.md", "# Refunds\n");
    const r = await scanSource(join(base, "docs"), "docs");
    expect(Object.fromEntries(r.docs.map((d) => [d.path, d.kind]))).toEqual({
      "notes.md": "md",
      "openspec/changes/add-refunds/proposal.md": "openspec-change",
      "openspec/specs/orders/spec.md": "openspec-spec",
      "pbis/PBI-1.md": "pbi",
      "prd.md": "prd",
      "sdd.md": "sdd",
    });
    expect(r.docs.find((d) => d.path === "prd.md")).toMatchObject({ title: "PRD: Shop", mermaid: 1 });
    expect(r.openspec).toEqual({ specs: ["openspec/specs/orders/spec.md"], changes: ["openspec/changes/add-refunds"] });
    expect(r.http_routes).toEqual([]);
  });
});

const DRAWIO_MODEL = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="Web &amp;lt;b&amp;gt;app&amp;lt;/b&amp;gt;" style="rounded=1" vertex="1" parent="1"><mxGeometry/></mxCell>
<object label="API" id="b"><mxCell style="x" vertex="1" parent="1"><mxGeometry/></mxCell></object>
<mxCell id="e1" value="" edge="1" parent="1" source="a" target="b"><mxGeometry/></mxCell>
<mxCell id="l1" value="https" style="edgeLabel;html=1" vertex="1" connectable="0" parent="e1"><mxGeometry/></mxCell>
</root></mxGraphModel>`;

describe("diagrams", () => {
  it("parses draw.io XML, plain and compressed", () => {
    const plain = parseDrawio("d.drawio", `<mxfile><diagram name="Page-1" id="p">${DRAWIO_MODEL}</diagram></mxfile>`);
    expect(plain).toEqual([
      { path: "d.drawio", format: "drawio", type: "flowchart", nodes: [{ id: "a", label: "Web app" }, { id: "b", label: "API" }], edges: [{ from: "a", to: "b", label: "https" }] },
    ]);
    const packed = deflateRawSync(Buffer.from(encodeURIComponent(DRAWIO_MODEL))).toString("base64");
    const two = parseDrawio("d.drawio", `<mxfile><diagram name="One">${packed}</diagram><diagram name="Two">${DRAWIO_MODEL}</diagram></mxfile>`);
    expect(two.map((d) => [d.page, d.nodes.length, d.edges.length])).toEqual([["One", 2, 1], ["Two", 2, 1]]);
    expect(parseDrawio("x.xml", "<note/>")).toEqual([]);
  });

  it("parses a Mermaid sequence diagram", () => {
    const s = parseSequence("sequenceDiagram\n  participant W as Web\n  actor U\n  U->>W: open cart\n  W->>+API: POST /orders\n  API-->>W: 201\n");
    expect(s).toEqual({
      participants: ["Web", "U", "API"],
      messages: [
        { from: "U", to: "Web", text: "open cart" },
        { from: "Web", to: "API", text: "POST /orders" },
        { from: "API", to: "Web", text: "201" },
      ],
    });
    expect(parseSequence("flowchart LR\n a-->b")).toBeNull();
  });

  it("reads a diagrams folder: Mermaid, draw.io, and lists images, PDFs and Miro CSVs", async () => {
    await put("diagrams/flow.mmd", "flowchart LR\n  web[Web] --> api[API]\n");
    await put("diagrams/checkout.md", "# Checkout\n\n```mermaid\nsequenceDiagram\n  Web->>API: POST /orders\n```\n");
    await put("diagrams/system.drawio", `<mxfile><diagram name="P">${DRAWIO_MODEL}</diagram></mxfile>`);
    await put("diagrams/board.png", Buffer.from([0x89, 0x50]));
    await put("diagrams/spec.pdf", "%PDF-1.4");
    await put("diagrams/miro-board.csv", '"Title","Type","Connected to"\nWeb,shape,API\n');
    const r = await scanSource(join(base, "diagrams"), "diagrams");
    expect(r.diagrams.map((d) => [d.path, d.format, d.type])).toEqual([
      ["checkout.md#1", "mermaid", "sequence"],
      ["flow.mmd", "mermaid", "flowchart"],
      ["system.drawio", "drawio", "flowchart"],
    ]);
    expect(r.diagrams[1]!.edges).toEqual([{ from: "web", to: "api" }]);
    expect(r.images).toEqual([{ path: "board.png", bytes: 2 }]);
    expect(r.pdfs).toEqual([{ path: "spec.pdf", bytes: 8 }]);
    expect(r.miro_csv).toEqual([{ path: "miro-board.csv", bytes: 44, columns: ["Title", "Type", "Connected to"] }]);
  });
});

describe("scan_source tool", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("scans a registered source, compact and read-only", async () => {
    h = await harness();
    const abs = await repo();
    await put("worker/.git/HEAD", "ref: refs/heads/main\n");
    await put("worker/index.js", 'queue.consume("order.created", go);\n');
    await h.call("create_project", { name: "shop" });
    await h.call("add_source", { path: abs });
    await h.call("add_source", { path: join(base, "worker") });
    const since = walk(base).find((e) => e.path === "api/big.js")!.mtimeMs;
    const newer = () => walk(base).filter((e) => e.type === "file" && e.mtimeMs > since).map((e) => e.path);
    const before = newer();
    const r = await h.data("scan_source", { source_id: "api" });
    expect(r.source).toMatchObject({ id: "api", kind: "repo" });
    expect(r.cross_repo_calls.find((c: { url: string }) => c.url.includes("worker")).target).toBe("worker");
    expect(r.miro_csv).toBeUndefined();
    const w = await h.data("scan_source", { source_id: "worker" });
    expect(w.queues).toEqual([{ name: "order.created", op: "consume", file: "index.js", line: 1 }]);
    expect(newer()).toEqual(before);
    expect((await h.call("scan_source", { source_id: "nope" })).isError).toBe(true);
  });
});
