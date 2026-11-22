import { expect, test } from "@playwright/test";
import { rmSync } from "node:fs";
import { module, readViewFile, removeViewFile, repo, repoFile, repoHas } from "./helpers";

// Direction, 22 Nov 2026: the Toolbox, from toolbox.yaml and types/*.yaml. Tony, later the same day:
// a slim icon bar on the right, like the desktop app; a flyout per group; doc types in a Docs group.

const TYPED = {
  id: "typed",
  name: "Typed",
  type: "sub-view",
  modules: [
    { id: "web", name: "Web App", type: "frontend", x: 0, y: 0 },
    { id: "api", name: "API Gateway", type: "api", x: 0, y: 0 },
    { id: "auth", name: "Auth", type: "auth", x: 0, y: 0 },
    { id: "orders", name: "Orders", type: "service", x: 0, y: 0 },
    { id: "events", name: "Order events", type: "queue", x: 0, y: 0 },
    { id: "db", name: "Orders DB", type: "database", x: 0, y: 0 },
    { id: "stripe", name: "Stripe", type: "external", x: 0, y: 0 },
  ],
  connections: [
    { id: "c1", from: "web", to: "api", label: "https" },
    { id: "c2", from: "api", to: "auth", label: "verify" },
    { id: "c3", from: "api", to: "orders" },
    { id: "c4", from: "orders", to: "db", label: "SQL" },
    { id: "c5", from: "orders", to: "events", label: "order.placed" },
    { id: "c6", from: "orders", to: "stripe", label: "charge" },
  ],
};

test.afterEach(async ({ request }) => {
  for (const path of ["docs/orders-prd.md", "docs/orders-notes.md"]) {
    await request.post("/api/pins/remove", { data: { path, kind: "module", view_id: "typed", module_id: "orders" } });
    rmSync(repo(path), { force: true });
  }
  removeViewFile("typed");
});

test("the Toolbox is an icon bar on the right; a group's flyout lists its types; drag or click one to add it", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Web App")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");

  // A slim bar on the right-hand edge of the canvas, one icon per group.
  const bar = page.getByTestId("sv-toolbox");
  const groups = bar.getByTestId("sv-tool-group");
  await expect(groups).toHaveCount(5);
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-group")))).toEqual(["Services", "Data", "Messaging", "External", "Docs"]);
  const barBox = (await bar.boundingBox())!;
  const canvas = (await page.locator(".sv-canvas").boundingBox())!;
  expect(barBox.width).toBeLessThanOrEqual(48);
  expect(barBox.x).toBeGreaterThanOrEqual(canvas.x + canvas.width - 1);
  await expect(groups.first().locator("svg")).toHaveCount(1);
  // No flyout until an icon is clicked; the tooltip is the group's name.
  await expect(page.getByTestId("sv-flyout")).toHaveCount(0);
  await expect(groups.first()).toHaveAttribute("data-tip", "Services");

  // Typed modules carry their type's icon.
  await expect(module(page, "Orders DB").locator(".sv-module")).toHaveAttribute("data-type", "Database");
  await expect(module(page, "Orders DB").locator(".sv-type-icon svg")).toHaveCount(1);

  await bar.getByRole("button", { name: "Toolbox: Services" }).click();
  const fly = page.getByTestId("sv-flyout");
  await expect(fly.getByTestId("sv-tool-item")).toHaveText(["Frontend", "API", "Service", "Auth"]);
  const flyBox = (await fly.boundingBox())!;
  expect(flyBox.x + flyBox.width).toBeLessThanOrEqual(barBox.x); // beside the bar, on the canvas side
  await page.waitForTimeout(300);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/toolbox-bar.png` });
  // Escape closes it; another icon swaps it.
  await page.keyboard.press("Escape");
  await expect(fly).toHaveCount(0);

  // Drag Database from the Data flyout onto empty canvas.
  await bar.getByRole("button", { name: "Toolbox: Data" }).click();
  await expect(fly.getByTestId("sv-tool-item")).toHaveText(["Database"]);
  await fly.locator('[data-type="database"]').dragTo(page.locator(".react-flow__pane"), {
    targetPosition: { x: canvas.width / 2, y: canvas.height - 60 },
  });
  await expect.poll(() => readViewFile("typed").modules.length).toBe(8);
  const added = readViewFile("typed").modules.at(-1);
  expect(added).toMatchObject({ name: "Database", type: "database" });
  expect(readViewFile("typed").auto_layout).toBeUndefined(); // placed by a person
  await expect(module(page, "Database").locator(".sv-type-icon svg")).toHaveCount(1);
  await expect(fly).toHaveCount(0); // the flyout closes after a drop

  // Click a type: it goes in the middle of the View, with a name not used yet.
  await bar.getByRole("button", { name: "Toolbox: Data" }).click();
  await fly.locator('[data-type="database"]').click();
  await expect.poll(() => readViewFile("typed").modules.at(-1)?.name).toBe("Database 2");
  await expect(fly).toHaveCount(0);
});

test("doc types are in the Toolbox: drop one on a module and the doc is made from its template, pinned and opened", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Orders")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");

  const bar = page.getByTestId("sv-toolbox");
  await bar.getByRole("button", { name: "Toolbox: Docs" }).click();
  const fly = page.getByTestId("sv-flyout");
  await expect(fly.getByTestId("sv-tool-doc")).toHaveText(["PRD", "SDD", "MDD", "Feature doc", "ADR", "Runbook", "Plain doc"]);
  await page.waitForTimeout(200);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/toolbox-docs.png` });

  await fly.locator('[data-type="prd"]').dragTo(module(page, "Orders"));
  await expect.poll(() => repoHas("docs/orders-prd.md")).toBe(true);
  expect(repoFile("docs/orders-prd.md")).toMatch(/^# Orders PRD\n\n## Problem/);
  const pins = (await (await page.request.get("/api/pins")).json()).pins;
  expect(pins).toContainEqual({ path: "docs/orders-prd.md", kind: "module", view_id: "typed", module_id: "orders" });
  // Opened beside the canvas.
  const panel = page.getByTestId("sv-panel");
  await expect(panel).toContainText("Orders PRD");
  await expect(module(page, "Orders").getByTestId("sv-badge-doc")).toBeVisible();
  await page.waitForTimeout(300);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/toolbox-doc-dropped.png` });

  // Click a doc type with one module selected: it goes on that module.
  await module(page, "Orders").click();
  await bar.getByRole("button", { name: "Toolbox: Docs" }).click();
  await fly.locator('[data-type="plain"]').click();
  await expect.poll(() => repoHas("docs/orders-notes.md")).toBe(true);
  await expect(panel).toContainText("Orders notes");
});
