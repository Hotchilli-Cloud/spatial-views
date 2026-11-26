import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createApiHandler } from "../src/core/api.js";
import { Session } from "../src/core/home.js";
import { createServer as createMcp } from "../src/mcp/server.js";
import { copyPlatform, httpClient, mcpCall } from "../src/demo/run.js";
import { AREAS } from "../src/demo/platform.js";
import { humanEdit, OVERVIEW_ID, PRD_TITLE, steps, type Stage } from "../src/demo/steps.js";

/**
 * `demo --step N` seeds steps 1..N-1 with no animation. Seed every step, as
 * the runner does (the canvas's API and the repo's MCP server, two sessions
 * on one throwaway home), and check the state each leaves.
 */

let tmp: string;
let http: Server;
let ai: Client;
let stage: Stage;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "sv-demo-seed-"));
  const home = join(tmp, "home");
  const disk = join(tmp, "platform");
  await copyPlatform(disk);
  const api = createApiHandler(new Session({ home }), undefined, { home });
  http = createServer((req, res) => void api(req, res).then((done) => done || res.writeHead(404).end()));
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const port = (http.address() as { port: number }).port;
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createMcp({ global: true, home }).connect(s);
  ai = new Client({ name: "claude-code", version: "0.0.0" });
  await ai.connect(c);
  stage = { ai: mcpCall(ai), http: httpClient(`http://127.0.0.1:${port}`), disk };
});

afterAll(async () => {
  await ai?.close();
  await new Promise((r) => http?.close(r));
  await rm(tmp, { recursive: true, force: true });
});

type V = { modules: { id: string; name: string }[]; connections: { from: string; to: string; bends?: unknown[] }[]; auto_layout?: boolean };
const overview = () => stage.http<V>("GET", `/api/views/${OVERVIEW_ID}`);
const names = async () => (await overview()).modules.map((m) => m.name).sort();
const has = (v: V, from: string, to: string) => v.connections.find((c) => c.from === from && c.to === to);

describe("demo --step: each step's seed leaves the state the step would", () => {
  const list = steps((rel) => readFile(join(tmp, "platform", rel), "utf8"));

  it("1: the Platform project, empty, open in the canvas", async () => {
    await list[0]!.seed(stage);
    const p = await stage.http<{ projects: { slug: string }[]; active: string }>("GET", "/api/projects");
    expect(p.active).toBe("platform");
    expect((await overview()).modules).toEqual([]);
  });

  it("2: pre-audit's System Overview, a Sub View per area, PRD and SDD pinned", async () => {
    await list[1]!.seed(stage);
    expect(await names()).toEqual(AREAS.map((a) => a.name).sort());
    expect((await overview()).connections).toHaveLength(5);
    const views = await stage.http<{ id: string }[]>("GET", "/api/views");
    expect(views.map((v) => v.id).sort()).toEqual([...AREAS.map((a) => `${a.id}-view`), OVERVIEW_ID].sort());
    // Drawn directly: nothing a person approved yet, so nothing waits.
    expect(await stage.http<unknown[]>("GET", "/api/approvals")).toEqual([]);
  }, 60_000);

  it("3 changes nothing; 4: the person's Save (moved, bent, Products renamed Catalogue)", async () => {
    await list[2]!.seed(stage);
    await list[3]!.seed(stage);
    const v = await overview();
    expect(v.modules.find((m) => m.id === "products")!.name).toBe("Catalogue");
    expect(has(v, "frontend", "api")!.bends).toHaveLength(1);
    expect(v.auto_layout).toBeUndefined();
    const versions = await stage.http<{ by: string }[]>("GET", `/api/views/${OVERVIEW_ID}/versions`);
    expect(versions[0]!.by).toBe("human");
  });

  it("5: the AI's change went through Approvals, and was approved", async () => {
    await list[4]!.seed(stage);
    const approvals = await stage.http<{ status: string; title: string }[]>("GET", "/api/approvals");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ status: "approved" });
    const v = await overview();
    expect(v.modules.map((m) => m.name)).toEqual(expect.arrayContaining(["Notifications", "Identity", "Catalogue"]));
    expect(has(v, "products", "pricing")).toBeUndefined();
    expect(has(v, "pricing", v.modules.find((m) => m.name === "Notifications")!.id)).toBeDefined();
  });

  it("6: the API gateway PRD in the Docs tree's Specs, with its text; seeding again adds no second one", async () => {
    await list[5]!.seed(stage);
    await list[5]!.seed(stage);
    const tree = await stage.http<{ items: { kind: string; ref: string; name: string; doc_type?: string; folder: string }[] }>("GET", "/api/tree");
    const prds = tree.items.filter((i) => i.doc_type === "prd");
    expect(prds).toEqual([expect.objectContaining({ name: PRD_TITLE, folder: "specs" })]);
    const doc = await stage.http<{ text: string }>("GET", `/api/project-doc?path=${encodeURIComponent(prds[0]!.ref)}`);
    expect(doc.text).toMatch(/^# API gateway\n/);
    expect(doc.text).toContain("At most 60 requests a minute per client");
  });

  it("7: History has the person's Save to restore", async () => {
    await list[6]!.seed(stage);
    const versions = await stage.http<{ by: string; summary: string }[]>("GET", `/api/views/${OVERVIEW_ID}/versions`);
    expect(versions[0]!.by).not.toBe("human");
    expect(versions.some((v) => v.by === "human")).toBe(true);
  });
});

describe("humanEdit", () => {
  it("moves Auth, bends Frontend to API, renames Products, and hands the layout to the person", () => {
    const v = {
      id: OVERVIEW_ID,
      auto_layout: true,
      modules: [
        { id: "frontend", name: "Frontend", x: 0, y: 0 },
        { id: "api", name: "API", x: 0, y: 200 },
        { id: "auth", name: "Auth", x: -300, y: 400 },
        { id: "products", name: "Products", x: 0, y: 400 },
      ],
      connections: [{ id: "c1", from: "frontend", to: "api" }],
    };
    const next = humanEdit(v);
    expect(next.auto_layout).toBeUndefined();
    expect(next.modules.find((m) => m.id === "auth")!.y).toBe(460);
    expect(next.modules.find((m) => m.id === "products")!.name).toBe("Catalogue");
    expect(next.connections[0]!.bends).toEqual([{ x: 160, y: 100 }]);
    expect(v.modules[3]!.name).toBe("Products");
  });
});
