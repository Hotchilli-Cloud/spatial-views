import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { drawPlatform, SOURCES } from "../platform-plan";

/**
 * The demo (Direction, 22 Nov 2026): examples/platform, drawn the way pre-audit
 * draws it, through the real MCP server, on a global install. The System
 * Overview must look like a diagram a senior engineer would put in a deck (top
 * down: Frontend, then the API, then the services side by side): the
 * screenshot is compared with the one checked in (platform.spec.ts-snapshots/).
 * Run with --update-snapshots after a deliberate change to the drawing.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = 4395;
const CLI = join(HERE, "..", "..", "dist", "cli", "index.js");
let home: string;
let disk: string;
let cwd: string;
let canvas: ChildProcess;
let ai: Client;

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await ai.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { isError: res.isError === true, text: res.content.map((c) => c.text).join("\n") };
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "sv-ui-home-"));
  disk = mkdtempSync(join(tmpdir(), "sv-ui-platform-"));
  cwd = mkdtempSync(join(tmpdir(), "sv-ui-cwd-"));
  cpSync(join(HERE, "..", "..", "examples", "platform"), disk, { recursive: true });
  for (const r of SOURCES.filter((s) => s !== "docs")) {
    git(join(disk, r), "init", "-q");
    git(join(disk, r), "add", ".");
    git(join(disk, r), "commit", "-qm", "initial");
  }
  const env = { ...process.env, SPATIAL_VIEWS_HOME: home };
  canvas = spawn(process.execPath, [CLI, "--port", String(PORT)], { stdio: "ignore", env, cwd });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/projects`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  ai = new Client({ name: "editor", version: "0.0.0" });
  await ai.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp", "--global"], env, cwd }));

  // pre-audit platform <paths>: the project, its sources, then the drawing.
  await call("create_project", { name: "platform" });
  // AI changes need approval (the default), but a new project has nothing approved yet: it is drawn directly.
  writeFileSync(join(home, "projects", "platform", "settings.json"), JSON.stringify({ ai_changes: "approval", follow: false }));
  for (const s of SOURCES) await call("add_source", { path: join(disk, s) });
  await drawPlatform(call);
  await call("record_audit", { kind: "pre-audit" });
  const approvals = await call("list_approvals");
  if (approvals.isError || JSON.parse(approvals.text.split("\n")[0]!).length) throw new Error(`pre-audit on a new project made an Approval: ${approvals.text}`);
});

test.afterAll(async () => {
  await ai?.close();
  canvas?.kill();
  for (const d of [home, disk, cwd]) rmSync(d, { recursive: true, force: true });
});

test("the System Overview: Frontend, API, Auth, Products and Pricing, each drilling down to its Sub View", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  // The canvas starts on its own project list: open the one the AI made.
  await page.getByRole("list", { name: "Projects" }).getByRole("button", { name: "platform" }).click();
  const nodes = page.locator(".react-flow__node-module");
  await expect(nodes).toHaveCount(5);
  for (const n of ["Frontend", "API", "Auth", "Products", "Pricing"]) await expect(nodes.filter({ hasText: n })).toHaveCount(1);
  await expect(page.locator(".react-flow__edge")).toHaveCount(5);
  // Every module drills down, and carries its two docs.
  await expect(page.locator('.sv-module[data-linked="linked"]')).toHaveCount(5);
  await expect(page.getByTestId("sv-badge-doc")).toHaveCount(5);
  for (const b of await page.getByTestId("sv-badge-doc").all()) await expect(b).toHaveAccessibleName("2 docs");
  // No lanes, Gaps or lasso anywhere.
  await expect(page.getByTestId("sv-lane")).toHaveCount(0);
  await expect(page.getByTestId("sv-badge-gap")).toHaveCount(0);

  await page.getByRole("button", { name: "Fit View" }).click();
  await page.waitForTimeout(400);
  // Drawn as an architect would: Frontend at the top, then the API, then the three services side by side.
  const box = async (n: string) => (await nodes.filter({ hasText: n }).boundingBox())!;
  const [fe, api, auth, products, pricing] = await Promise.all(["Frontend", "API", "Auth", "Products", "Pricing"].map(box));
  expect(fe!.y + fe!.height).toBeLessThan(api!.y);
  expect(api!.y + api!.height).toBeLessThan(products!.y);
  for (const s of [auth!, pricing!]) expect(Math.abs(s.y - products!.y)).toBeLessThan(2);
  const canvasArea = page.locator(".sv-canvas");
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/platform-system-overview.png` });
  await expect(canvasArea).toHaveScreenshot("platform-system-overview.png", { maxDiffPixels: 400, animations: "disabled" });

  // Drill into Pricing: its Sub View, 3 to 6 typed modules.
  await nodes.filter({ hasText: "Pricing" }).dblclick();
  await expect(page.getByTestId("sv-crumbs")).toHaveText("System Overview›Pricing");
  const sub = page.locator(".react-flow__node-module");
  await expect(sub).toHaveCount(4);
  await expect(page.locator(".sv-module.sv-typed")).toHaveCount(4);
  await page.getByRole("button", { name: "Fit View" }).click();
  await page.waitForTimeout(400);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/platform-pricing.png` });
});

// fix/navigation (Tony, 22 Nov 2026): stuck on API in Platform after opening a Doc from it. The
// breadcrumb comes from the data (the module whose linked_view_id is this View, up to the System
// Overview), so it survives a direct URL, a Doc opened and closed, a reload and a save.
test("open #/view/api-repo directly: Platform › System Overview › API, and System Overview goes there", async ({ page }) => {
  // As in Tony's Platform: the API module links to api-repo, and a later View is also typed high-level.
  await call("create_view", { name: "API", id: "api-repo", type: "repo", from_module: "api", in_view: "system-overview" });
  await call("create_view", { name: "Login sequence", id: "seq-login", type: "high-level" });
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${PORT}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await post("/api/projects/use", { project: "platform" });
  expect((await post("/api/tree/new-doc", { type: "prd", title: "API notes" })).ok).toBe(true);
  await page.goto(`http://127.0.0.1:${PORT}/#/view/api-repo`);
  const crumbs = page.getByTestId("sv-crumbs");
  const project = page.getByTestId("sv-crumb-project");
  const expectTrail = async () => {
    await expect(project).toHaveText("platform");
    await expect(crumbs).toHaveText("System Overview›API");
  };
  await expectTrail();

  // A Doc opened over it and closed again.
  const bar = page.getByTestId("sv-rbar-project");
  if ((await bar.getAttribute("aria-pressed")) !== "true") await bar.click();
  await page.locator('[data-testid="sv-tree-item"][data-kind="doc"]').first().click();
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();
  await expect(page).toHaveURL(/#\/view\/api-repo\/doc\//);
  await expect(crumbs).toHaveText(/^System Overview›API›/);
  await page.reload();
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();
  await expect(crumbs).toHaveText(/^System Overview›API›/);
  await page.getByTestId("sv-doc-back").click();
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await expectTrail();

  // A save of the View (as at 13:45), then a reload.
  await call("add_module", { view: "api-repo", name: "Health check", type: "service" });
  await page.reload();
  await expectTrail();

  await crumbs.getByRole("button", { name: "System Overview" }).click();
  await expect(page).toHaveURL(/#\/view\/system-overview$/);
  await expect(crumbs).toHaveText("System Overview");
});

test("save a Sub View last, reopen the project: it lands on System Overview", async ({ page }) => {
  // The pre-audit fixed where Platform opens.
  const p = (await fetch(`http://127.0.0.1:${PORT}/api/project`).then((r) => r.json())) as { root_view_id?: string };
  expect(p.root_view_id).toBe("system-overview");
  await call("create_view", { name: "Router", id: "api-router", type: "sub-view", from_module: "health-check", in_view: "api-repo" });
  await call("add_module", { view: "api-router", name: "Routes", type: "service" });
  await fetch(`http://127.0.0.1:${PORT}/api/projects/use`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: "platform" }) });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await expect(page).toHaveURL(/#\/view\/system-overview$/);
  await expect(page.getByTestId("sv-crumbs")).toHaveText("System Overview");
});
