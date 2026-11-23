import { expect, test } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { module, readViewFile, removeViewFile, repo, repoFile, repoHas, save } from "./helpers";

// Direction, 22 Nov 2026: the Toolbox in YAML. Tony, later the same day: a slim icon bar on the right,
// like the desktop app, with a flyout per icon; then: five built-in toolboxes (Software, Cloud, AWS,
// Azure, Docs), user and project toolboxes on top, and each one on or off in Settings.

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

const AWS_VIEW = {
  id: "aws-shop",
  name: "Shop on AWS",
  type: "sub-view",
  modules: [
    { id: "user", name: "Shopper", type: "actor", x: 0, y: 0 },
    { id: "cdn", name: "CloudFront", type: "aws-cloudfront", x: 0, y: 0 },
    { id: "gw", name: "API Gateway", type: "aws-api-gateway", x: 0, y: 0 },
    { id: "auth", name: "Cognito", type: "aws-cognito", x: 0, y: 0 },
    { id: "fn", name: "Orders Lambda", type: "aws-lambda", x: 0, y: 0 },
    { id: "ddb", name: "Orders table", type: "aws-dynamodb", x: 0, y: 0 },
    { id: "sqs", name: "Order queue", type: "aws-sqs", x: 0, y: 0 },
    { id: "s3", name: "Assets", type: "aws-s3", x: 0, y: 0 },
  ],
  connections: [
    { id: "c1", from: "user", to: "cdn", label: "https" },
    { id: "c2", from: "cdn", to: "s3" },
    { id: "c3", from: "cdn", to: "gw", label: "/api" },
    { id: "c4", from: "gw", to: "auth", label: "verify" },
    { id: "c5", from: "gw", to: "fn" },
    { id: "c6", from: "fn", to: "ddb" },
    { id: "c7", from: "fn", to: "sqs", label: "order.placed" },
  ],
};

const OWN_TOOLBOX = ".spatial/toolboxes/telecoms.yaml";
const OWN_ICON = ".spatial/toolboxes/icons/antenna.svg";

test.afterEach(async ({ request }) => {
  for (const path of ["docs/orders-prd.md", "docs/orders-notes.md"]) {
    await request.post("/api/pins/remove", { data: { path, kind: "module", view_id: "typed", module_id: "orders" } });
    rmSync(repo(path), { force: true });
  }
  await request.post("/api/pins/remove", { data: { path: "docs/typed-notes.md", kind: "view", view_id: "typed" } });
  rmSync(repo("docs/typed-notes.md"), { force: true });
  await request.put("/api/settings", { data: { disabled_toolboxes: [] } });
  for (const f of [OWN_TOOLBOX, OWN_ICON]) rmSync(repo(f), { force: true });
  removeViewFile("typed");
  removeViewFile("aws-shop");
});

const shot = async (page: import("@playwright/test").Page, name: string) => {
  await page.waitForTimeout(300);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/${name}.png` });
};

test("the bar on the right has one icon per toolbox: Software, Cloud, AWS, Azure, Docs; drag a type to add it", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Web App")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");

  // A slim bar on the right-hand edge of the canvas, one icon per toolbox.
  const bar = page.getByTestId("sv-toolbox");
  const groups = bar.getByTestId("sv-tool-group");
  await expect(groups).toHaveCount(5);
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-group")))).toEqual(["Software", "Cloud", "AWS", "Azure", "Docs"]);
  const barBox = (await bar.boundingBox())!;
  const canvas = (await page.locator(".sv-canvas").boundingBox())!;
  expect(barBox.width).toBeLessThanOrEqual(48);
  expect(barBox.x).toBeGreaterThanOrEqual(canvas.x + canvas.width - 1);
  for (let i = 0; i < 5; i++) await expect(groups.nth(i).locator("svg")).toHaveCount(1);
  // No flyout until an icon is clicked; the tooltip is the toolbox's name.
  await expect(page.getByTestId("sv-flyout")).toHaveCount(0);
  await expect(groups.first()).toHaveAttribute("data-tip", "Software");
  // New doc, below the toolboxes: the doc types of the project's spec format (Spatial Views Spec by default).
  await bar.getByTestId("sv-tool-spec").click();
  await expect(page.getByTestId("sv-toolbox-docs").getByTestId("sv-tool-spec-doc")).toHaveText(["PRD", "MDD", "Gap", "Plain doc"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sv-toolbox-docs")).toHaveCount(0);

  // Typed modules carry their type's icon.
  await expect(module(page, "Orders DB").locator(".sv-module")).toHaveAttribute("data-type", "Database");
  await expect(module(page, "Orders DB").locator(".sv-type-icon svg")).toHaveCount(1);

  await bar.getByRole("button", { name: "Toolbox: Software" }).click();
  const fly = page.getByTestId("sv-flyout");
  await expect(fly.getByTestId("sv-tool-item")).toHaveText([
    "Service", "Frontend", "API", "Database", "Cache", "Queue", "Worker", "Auth", "Gateway", "External system", "User/Actor",
  ]);
  const flyBox = (await fly.boundingBox())!;
  expect(flyBox.x + flyBox.width).toBeLessThanOrEqual(barBox.x); // beside the bar, on the canvas side
  await shot(page, "toolbox-bar");
  await page.keyboard.press("Escape");
  await expect(fly).toHaveCount(0);

  await bar.getByRole("button", { name: "Toolbox: Cloud" }).click();
  await expect(fly.getByTestId("sv-tool-item")).toHaveCount(11);
  await expect(fly.locator(".sv-type-icon svg")).toHaveCount(11);
  await shot(page, "toolbox-cloud");

  // Drag Database from the Software flyout onto empty canvas.
  await bar.getByRole("button", { name: "Toolbox: Software" }).click();
  await fly.locator('[data-type="database"]').dragTo(page.locator(".react-flow__pane"), {
    targetPosition: { x: canvas.width / 2, y: canvas.height - 60 },
  });
  await save(page);
  await expect.poll(() => readViewFile("typed").modules.length).toBe(8);
  expect(readViewFile("typed").modules.at(-1)).toMatchObject({ name: "Database", type: "database" });
  expect(readViewFile("typed").auto_layout).toBeUndefined(); // placed by a person
  await expect(module(page, "Database").locator(".sv-type-icon svg")).toHaveCount(1);
  await expect(fly).toHaveCount(0); // the flyout closes after a drop
});

test("clicking module and doc types adds nothing; one drag and drop adds exactly one, at the drop point on the grid", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Web App")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");
  const before = readViewFile("typed").modules.length;

  const bar = page.getByTestId("sv-toolbox");
  const fly = page.getByTestId("sv-flyout");
  await bar.getByRole("button", { name: "Toolbox: Software" }).click();
  // Click several types, some twice: nothing is added and the flyout stays open.
  for (const id of ["frontend", "api", "database", "queue", "api"]) await fly.locator(`[data-type="${id}"]`).click();
  // A click shows the type's description, and only that.
  await expect(fly.getByTestId("sv-tool-tip")).toHaveCount(1);
  await expect(fly.getByTestId("sv-tool-tip")).not.toBeEmpty();
  await expect(fly).toBeVisible();
  // Doc types too, with a module selected.
  await page.keyboard.press("Escape");
  await module(page, "Orders").click();
  await bar.getByRole("button", { name: "Toolbox: Docs" }).click();
  for (const id of ["prd", "plain"]) await fly.locator(`[data-type="${id}"]`).click();
  await page.waitForTimeout(500);
  expect(readViewFile("typed").modules.length).toBe(before);
  await expect(page.locator(".react-flow__node")).toHaveCount(before);
  expect(repoHas("docs/orders-prd.md")).toBe(false);
  expect(repoHas("docs/orders-notes.md")).toBe(false);
  await page.keyboard.press("Escape");

  // One drag onto empty canvas: exactly one module, centred on the drop point and snapped to the grid.
  const pane = page.locator(".react-flow__pane");
  const box = (await pane.boundingBox())!;
  const drop = { x: Math.round(box.width / 2) + 7, y: Math.round(box.height - 70) + 3 };
  await bar.getByRole("button", { name: "Toolbox: Software" }).click();
  await fly.locator('[data-type="queue"]').dragTo(pane, { targetPosition: drop });
  await save(page);
  await expect.poll(() => readViewFile("typed").modules.length).toBe(before + 1);
  await page.waitForTimeout(500);
  expect(readViewFile("typed").modules.length).toBe(before + 1);
  const added = readViewFile("typed").modules.at(-1)!;
  expect(added).toMatchObject({ name: "Queue", type: "queue" });
  expect(added.x % 10).toBe(0);
  expect(added.y % 10).toBe(0);
  // The module on screen sits over the drop point.
  const node = (await module(page, "Queue").boundingBox())!;
  const at = { x: box.x + drop.x, y: box.y + drop.y };
  expect(Math.abs(node.x + node.width / 2 - at.x)).toBeLessThan(node.width / 2);
  expect(Math.abs(node.y + node.height / 2 - at.y)).toBeLessThan(node.height / 2);
});

test("the AWS and Azure toolboxes: vendor types with lucide icons, added like any other", async ({ page }) => {
  expect((await page.request.put("/api/views/aws-shop", { data: AWS_VIEW })).ok()).toBe(true);
  await page.goto("/#/aws-shop");
  await expect(module(page, "Orders Lambda")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");
  await expect(module(page, "Orders Lambda").locator(".sv-module")).toHaveAttribute("data-type", "Lambda");

  const bar = page.getByTestId("sv-toolbox");
  const fly = page.getByTestId("sv-flyout");
  await bar.getByRole("button", { name: "Toolbox: AWS" }).click();
  await expect(fly.getByTestId("sv-tool-item")).toHaveCount(17);
  await expect(fly.getByTestId("sv-tool-item").first()).toHaveText("EC2");
  // The whole flyout is on the canvas (it moves up to fit).
  const inside = async () => {
    const f = (await fly.boundingBox())!;
    const c = (await page.locator(".sv-canvas").boundingBox())!;
    expect(f.y).toBeGreaterThanOrEqual(c.y);
    expect(f.y + f.height).toBeLessThanOrEqual(c.y + c.height + 1);
  };
  await inside();
  await shot(page, "toolbox-aws");

  await bar.getByRole("button", { name: "Toolbox: Azure" }).click();
  await expect(fly.getByTestId("sv-tool-item")).toHaveCount(16);
  await expect(fly.getByTestId("sv-tool-item").first()).toHaveText("Virtual Machine");
  await inside();
  await shot(page, "toolbox-azure");

  await bar.getByRole("button", { name: "Toolbox: AWS" }).click();
  await fly.locator('[data-type="aws-sns"]').dragTo(page.locator(".react-flow__pane"), { targetPosition: { x: 80, y: 80 } });
  await save(page);
  await expect.poll(() => readViewFile("aws-shop").modules.at(-1)).toMatchObject({ name: "SNS", type: "aws-sns" });
});

test("Settings turns a toolbox off for the project; a project toolbox with its own SVG icon shows up live", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Web App")).toBeVisible();
  const groups = page.getByTestId("sv-toolbox").getByTestId("sv-tool-group");
  await expect(groups).toHaveCount(5);

  // A toolbox YAML dropped in the project's toolboxes/ folder, with an SVG next to it.
  mkdirSync(repo(".spatial/toolboxes/icons"), { recursive: true });
  writeFileSync(
    repo(OWN_ICON),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2"><path d="M12 22V10"/><path d="M5 5a10 10 0 0 1 14 0"/><path d="M8 8a5 5 0 0 1 8 0"/><circle cx="12" cy="10" r="1.5"/></svg>',
  );
  writeFileSync(repo(OWN_TOOLBOX), "name: Telecoms\nicon: ./icons/antenna.svg\ntypes:\n  - { id: telecoms-sbc, name: SBC, icon: ./icons/antenna.svg, color: teal }\n");
  await expect(groups).toHaveCount(6);
  await expect(groups.last()).toHaveAttribute("data-group", "Telecoms");
  await expect(groups.last().locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);

  await page.getByRole("button", { name: "Settings" }).click();
  const box = page.getByTestId("sv-settings-toolboxes");
  await expect(box.getByRole("checkbox")).toHaveCount(6);
  await expect(box).toContainText("project"); // where Telecoms came from
  const azure = box.locator('input[data-toolbox="azure"]');
  await azure.click();
  await expect(azure).not.toBeChecked();
  await expect(groups).toHaveCount(5);
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-group")))).toEqual(["Software", "Cloud", "AWS", "Docs", "Telecoms"]);
  expect((await (await page.request.get("/api/settings")).json()).disabled_toolboxes).toEqual(["azure"]);
  await shot(page, "toolbox-settings");
  await azure.click();
  await expect(azure).toBeChecked();
  await expect(groups).toHaveCount(6);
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

  // A doc type dropped on empty canvas goes on the View.
  await bar.getByRole("button", { name: "Toolbox: Docs" }).click();
  await fly.locator('[data-type="plain"]').dragTo(page.locator(".react-flow__pane"), { targetPosition: { x: 60, y: 60 } });
  await expect(page.getByRole("status")).toContainText("pinned to Typed");
});
