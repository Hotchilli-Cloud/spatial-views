import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "../tmp.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * PRD v7 §9 "Done when", on the example system (examples/shop-openspec, which uses OpenSpec).
 * The AI's side runs as the editor would run it: the real MCP server over stdio
 * (`spatial-views mcp`), against a copy of the example. The person's side is the canvas.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = 4398;
const CLI = join(HERE, "..", "..", "dist", "cli", "index.js");
let repo: string;
let canvas: ChildProcess;
let ai: Client;

const file = (rel: string) => readFileSync(join(repo, rel), "utf8");
const node = (page: Page, name: string) =>
  page.locator(".react-flow__node").filter({ has: page.getByText(name, { exact: true }) });

async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const res = (await ai.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const text = res.content.map((c) => c.text).join("\n");
  if (res.isError) throw new Error(`${name}: ${text}`);
  return text;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  repo = mkdtempSync(join(tmpdir(), "sv-shop-"));
  cpSync(join(HERE, "..", "..", "examples", "shop-openspec"), repo, { recursive: true });
  // The M0 flow: AI changes apply directly (approvals.spec.ts covers the review flow).
  mkdirSync(join(repo, ".spatial"), { recursive: true });
  writeFileSync(join(repo, ".spatial", "settings.json"), JSON.stringify({ ai_changes: "direct", follow: true }));
  // Gaps and the lasso are experimental: both the canvas and the MCP server run with the flag on.
  const env = { ...process.env, SPATIAL_VIEWS_EXPERIMENTAL: "1" } as Record<string, string>;
  canvas = spawn(process.execPath, [CLI, "--port", String(PORT), "--dir", repo], { stdio: "ignore", env });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/views`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  ai = new Client({ name: "editor", version: "0.0.0" });
  await ai.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp", "--dir", repo], env }));
});

test.afterAll(async () => {
  await ai?.close();
  canvas?.kill();
  rmSync(repo, { recursive: true, force: true });
});

test("Done when: draw the example, Gap from a lasso, build it, and the Gap closes", async ({ page }) => {
  test.setTimeout(120_000);
  const started = Date.now();
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await expect(page.getByText("No views yet.")).toBeVisible();
  let reloads = 0;
  page.on("load", () => reloads++);

  // 1. "Draw the example system": it draws live, and the OpenSpec specs show as badges on the right modules.
  await tool("create_view", { name: "Shop", type: "high-level", id: "shop" });
  const modules: [string, string, number, number, string, string?][] = [
    ["web", "Web App", 0, 0, "src/web/main.ts"],
    ["gateway", "API Gateway", 0, 180, "src/gateway/server.ts", "gateway"],
    ["auth", "Auth Service", 260, 180, "src/auth/service.ts", "auth"],
    ["orders", "Orders", 520, 180, "src/orders/service.ts", "orders"],
    ["catalog", "Catalog", 260, 380, "src/catalog/service.ts", "catalog"],
    ["payments", "Payments", 520, 380, "src/payments/client.ts", "payments"],
    ["db", "Database", 800, 380, ""],
  ];
  for (const [id, name, x, y, src, spec] of modules) {
    await tool("add_module", { view: "shop", id, name, x, y });
    if (src) await tool("add_file_pointer", { module: id, in_view: "shop", path: src });
    if (spec) await tool("pin", { path: `openspec/specs/${spec}/spec.md`, module: id, view: "shop" });
  }
  for (const [from, to, label] of [
    ["web", "gateway", "https"],
    ["gateway", "auth", ""],
    ["gateway", "catalog", ""],
    ["gateway", "orders", ""],
    ["orders", "payments", "charge"],
    ["auth", "db", ""],
    ["orders", "db", ""],
  ])
    await tool("connect", { view: "shop", from, to, ...(label ? { label } : {}) });
  await tool("pin", { path: "docs/architecture.md", view: "shop" });
  await tool("open_view", { view: "shop" });

  await expect(page.locator(".react-flow__node")).toHaveCount(7, { timeout: 10_000 });
  await expect(page.locator(".react-flow__edge")).toHaveCount(7);
  for (const name of ["API Gateway", "Auth Service", "Orders", "Catalog", "Payments"])
    await expect(node(page, name).getByTestId("sv-badge-spec")).toHaveAccessibleName("1 spec");
  await expect(node(page, "Database").getByTestId("sv-badge-spec")).toHaveCount(0);
  await expect(node(page, "Web App").getByTestId("sv-badge-spec")).toHaveCount(0);
  expect(reloads).toBe(0);
  await page.getByRole("button", { name: "Fit View" }).click();

  // 2. Lasso three modules, then "make a Gap: add rate limiting": a Gap and its OpenSpec change are created and pinned.
  const box = async (name: string) => (await node(page, name).boundingBox())!;
  const [gw, ord] = [await box("API Gateway"), await box("Orders")];
  await page.getByRole("button", { name: "Lasso" }).click();
  const [l, t, r, b] = [gw.x - 14, gw.y - 14, ord.x + ord.width + 14, ord.y + ord.height + 14];
  await page.mouse.move(l, t);
  await page.mouse.down();
  for (const [x, y] of [[r, t], [r, b], [l, b], [l, t]] as const) await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("sv-selbar")).toContainText("3 selected");
  await page.getByTestId("sv-selbar").getByRole("button", { name: "Make Gap" }).click();
  const dialog = page.getByRole("dialog", { name: /New Gap/ });
  await dialog.getByLabel("Title").fill("Add rate limiting");
  await dialog.getByLabel("Intent").fill("Stop one client from flooding sign-in and checkout.");
  await dialog.getByLabel("Milestone").fill("M0");
  await dialog.getByRole("button", { name: "Make Gap" }).click();
  await expect(page.getByRole("status")).toContainText("with OpenSpec change add-rate-limiting");

  const gap = JSON.parse(file(".spatial/gaps/add-rate-limiting.json"));
  expect(gap).toMatchObject({ view_id: "shop", module_ids: ["gateway", "auth", "orders"], state: "open", openspec_change: "add-rate-limiting" });
  expect(file("openspec/changes/add-rate-limiting/proposal.md")).toContain("Stop one client from flooding");
  expect(JSON.parse(file(".spatial/pins.json")).pins).toContainEqual({
    path: "openspec/changes/add-rate-limiting",
    kind: "gap",
    gap_id: "add-rate-limiting",
  });
  for (const name of ["API Gateway", "Auth Service", "Orders"])
    await expect(node(page, name).getByTestId("sv-badge-gap")).toHaveAccessibleName("1 open Gap");
  const row = page.getByTestId("sv-gaps-panel").getByTestId("sv-gap-row").filter({ hasText: "Add rate limiting" });
  await expect(row).toContainText("open");

  // 3. "Build that Gap": get_context (XML), apply, archive. The Gap closes and the module's history shows the change.
  const xml = await tool("get_context", { gap: "Add rate limiting" });
  expect(xml).toMatch(/^<Context Gap="add-rate-limiting" Tokens="\d+">/);
  expect(xml).toContain(`<Scope View="Shop" ViewId="shop" Type="high-level">`);
  expect(xml).toContain(`<Module Id="gateway" Name="API Gateway">\n      <File Path="src/gateway/server.ts"/>`);
  expect(xml).toContain(`<Connection GoTo="Catalog" Outside="true"/>`);
  expect(xml).toContain("The gateway SHALL route");
  expect(xml).toContain(`<Doc Path="openspec/changes/add-rate-limiting" Kind="change" PinnedTo="gap:add-rate-limiting">`);
  expect(xml).not.toContain("payments Specification"); // not in the Gap's scope
  await tool("update_gap", { gap: "add-rate-limiting", state: "building" });
  await expect(row).toContainText("building", { timeout: 5000 });

  // Apply: the delta spec, the code, the ticked tasks, the new file on its module.
  const change = join(repo, "openspec/changes/add-rate-limiting");
  mkdirSync(join(change, "specs/gateway"), { recursive: true });
  writeFileSync(
    join(change, "specs/gateway/spec.md"),
    "## ADDED Requirements\n### Requirement: Rate limit\nThe gateway SHALL allow at most 10 sign-in and 30 order requests a minute per client.\n\n" +
      "#### Scenario: Too many\n- **WHEN** a client sends an 11th sign-in in a minute\n- **THEN** the gateway answers 429\n",
  );
  writeFileSync(join(change, "tasks.md"), "## 1. Implementation\n- [x] 1.1 Token bucket per client in the gateway\n- [x] 1.2 429 with Retry-After\n");
  writeFileSync(join(repo, "src/gateway/rate-limit.ts"), "export const LIMITS = { signIn: 10, orders: 30 };\n");
  await tool("add_file_pointer", { module: "gateway", in_view: "shop", path: "src/gateway/rate-limit.ts" });

  // Archive, as `openspec archive add-rate-limiting` does: fold the delta into the spec, move the change.
  appendFileSync(join(repo, "openspec/specs/gateway/spec.md"), "\n### Requirement: Rate limit\nThe gateway SHALL allow at most 10 sign-in and 30 order requests a minute per client.\n");
  mkdirSync(join(repo, "openspec/changes/archive"), { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  renameSync(change, join(repo, `openspec/changes/archive/${day}-add-rate-limiting`));
  const gaps = JSON.parse(await tool("list_gaps"));
  expect(gaps[0]).toMatchObject({ id: "add-rate-limiting", state: "done" });
  expect(existsSync(join(repo, "openspec/changes/add-rate-limiting"))).toBe(false);

  await expect(row).toContainText("done", { timeout: 5000 });
  await expect(node(page, "API Gateway").getByTestId("sv-badge-gap")).toHaveCount(0);
  await expect(node(page, "API Gateway").getByTestId("sv-badge-history")).toHaveAccessibleName("1 archived change");
  await node(page, "API Gateway").getByTestId("sv-badge-history").click();
  await page.getByTestId("sv-module-panel").getByTestId("sv-history-row").filter({ hasText: "Add rate limiting" }).click();
  const shown = page.getByTestId("sv-change");
  await expect(shown).toContainText(`archived ${day}`);
  await expect(shown.getByTestId("sv-delta-added")).toContainText("Requirement: Rate limit");
  expect(reloads).toBe(0);
  expect(Date.now() - started).toBeLessThan(15 * 60_000); // "all inside 15 minutes" (the machine part takes seconds)
});
