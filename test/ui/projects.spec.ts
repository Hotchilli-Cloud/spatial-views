import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * PRD v9 §9.1 in the canvas: a global install starts with no projects. Create
 * one, see its System Overview, add repos through MCP (as pre-audit does) and
 * see them in the Sources panel and on the canvas; switching project clears it.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = 4397;
const CLI = join(HERE, "..", "..", "dist", "cli", "index.js");
let home: string;
let disk: string;
let cwd: string;
let canvas: ChildProcess;
let ai: Client;

async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const res = (await ai.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const text = res.content.map((c) => c.text).join("\n");
  if (res.isError) throw new Error(`${name}: ${text}`);
  return text;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "sv-ui-home-"));
  disk = mkdtempSync(join(tmpdir(), "sv-ui-disk-"));
  cwd = mkdtempSync(join(tmpdir(), "sv-ui-cwd-"));
  for (const r of ["api", "web"]) {
    mkdirSync(join(disk, r, ".git"), { recursive: true });
    writeFileSync(join(disk, r, "index.js"), "module.exports = {};\n");
  }
  const env = { ...process.env, SPATIAL_VIEWS_HOME: home };
  // Started where there is no .spatial/: the canvas opens on the projects.
  canvas = spawn(process.execPath, [CLI, "--port", String(PORT)], { stdio: "ignore", env, cwd });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/projects`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  ai = new Client({ name: "editor", version: "0.0.0" });
  await ai.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp", "--global"], env, cwd }));
});

test.afterAll(async () => {
  await ai?.close();
  canvas?.kill();
  for (const d of [home, disk, cwd]) rmSync(d, { recursive: true, force: true });
});

test("no projects, create one, its sources, and a switch clears the canvas", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await expect(page.getByTestId("sv-projects")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create a project" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Projects" })).toHaveCount(0);
  expect(JSON.parse(await tool("list_projects"))).toEqual([]);

  await page.getByLabel("Project name").fill("Shop");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("sv-project-select")).toHaveValue("shop");
  await expect(page.getByTestId("sv-crumbs")).toContainText("System Overview");
  await page.getByRole("button", { name: "Sources" }).click();
  await expect(page.getByTestId("sv-panel")).toContainText("No sources yet.");

  // The AI adds the repos to the same project (pre-audit's first step); the canvas follows.
  await tool("use_project", { project: "shop" });
  for (const r of ["api", "web"]) await tool("add_source", { path: join(disk, r) });
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.getByTestId("sv-sources")).toContainText(join(disk, "api"));
  await expect(page.getByTestId("sv-sources")).toContainText(join(disk, "web"));

  // A second project: switching shows only its picture.
  await page.getByTestId("sv-project-select").selectOption({ label: "New project…" });
  await page.getByLabel("Project name").fill("Billing");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("sv-project-select")).toHaveValue("billing");
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
  await expect(page.getByTestId("sv-panel")).toHaveCount(0);

  await page.getByTestId("sv-project-select").selectOption("shop");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  // A switch lands on that project's System Overview.
  await expect(page.getByTestId("sv-crumbs")).toHaveText("System Overview");
  await expect(page).toHaveURL(/#\/view\/system-overview$/);
  await expect(page.getByTestId("sv-crumb-project")).toHaveText("Shop");
});
