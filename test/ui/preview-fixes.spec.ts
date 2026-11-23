import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { module, removeViewFile, repoFile, repoHas } from "./helpers";

// Tony's test of the preview (22 Nov 2026): module style, edge labels, the right-hand icon bar,
// docs in the Docs panel (add, edit, delete, restore) and the spec format, end to end.

const SHOP = {
  id: "shop",
  name: "Shop",
  type: "sub-view",
  modules: [
    { id: "api", name: "Catalogue API", type: "api", x: 0, y: 0 },
    { id: "products", name: "Products", type: "service", x: 0, y: 0 },
    { id: "broker", name: "Broker", type: "queue", x: 0, y: 0 },
    { id: "db", name: "Products DB", type: "database", x: 0, y: 0 },
    { id: "pricing", name: "Pricing", type: "service", x: 0, y: 0 },
  ],
  connections: [
    { id: "c1", from: "api", to: "products", label: "GET /products" },
    { id: "c2", from: "products", to: "db", label: "reads/writes" },
    { id: "c3", from: "products", to: "broker", label: "products.changed" },
    { id: "c4", from: "broker", to: "pricing", label: "products.changed" },
    { id: "c5", from: "pricing", to: "db", label: "reads prices and quotes for every product line" },
  ],
};

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const boxes = (l: Locator) => l.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as Box));

/** The Shop View, laid out top down by the server (as Tidy layout does), then opened. */
async function openShop(page: Page) {
  expect((await page.request.put("/api/views/shop", { data: SHOP })).ok()).toBe(true);
  expect((await page.request.post("/api/views/shop/layout", { data: {} })).ok()).toBe(true);
  await page.goto("/#/shop");
  await expect(module(page, "Broker")).toBeVisible();
  await page.waitForTimeout(300);
}

/** SV_SHOTS=docs/shots refreshes the pictures used in the PR. */
const shot = async (page: Page, name: string) => {
  if (process.env.SV_SHOTS) (await page.waitForTimeout(250), await page.screenshot({ path: `${process.env.SV_SHOTS}/e2e-${name}.png` }));
};

const resetSettings = (page: Page) => page.request.put("/api/settings", { data: { spec_format: "spatial-views", tree: {} } });

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  removeViewFile("shop");
  for (const rel of ["specs", "openspec/changes/new-change"]) rmSync(join(process.env.SV_UI_ROOT!, rel), { recursive: true, force: true });
  await resetSettings(page);
  await page.evaluate(() => localStorage.removeItem("sv-theme")).catch(() => undefined);
});

/** The border width the stylesheet gives a module (Chrome reports it snapped to whole pixels). */
const declaredBorder = (page: Page) =>
  page.evaluate(() => {
    for (const sheet of [...document.styleSheets])
      for (const r of [...sheet.cssRules])
        if (r instanceof CSSStyleRule && r.selectorText === ".sv-module" && r.style.border) return /^[\d.]+px/.exec(r.style.border)?.[0] ?? null;
    return null;
  });

test("module style: a band in the type's colour, a 1.5px theme border, and a pastel blue ring when selected", async ({ page }) => {
  await openShop(page);
  const products = module(page, "Products").locator(".sv-module");
  const style = () =>
    products.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopWidth, color: s.borderTopColor, band: getComputedStyle(el, "::before").backgroundColor, ring: s.boxShadow };
    });
  const light = await style();
  expect(await declaredBorder(page)).toBe("1.5px");
  expect(light.color).toBe("rgb(148, 163, 184)"); // --sv-module-border, light
  expect(light.band).toBe("rgb(37, 99, 235)"); // Service: blue
  expect(
    await module(page, "Products DB")
      .locator(".sv-module")
      .evaluate((el) => getComputedStyle(el, "::before").backgroundColor),
  ).toBe("rgb(180, 83, 9)"); // Database: amber

  await module(page, "Products").click();
  const selected = await style();
  expect(selected.color).toBe("rgb(147, 197, 253)"); // pastel blue ring
  expect(selected.ring).toContain("rgba(147, 197, 253, 0.45)");

  // Dark: the border token has its own value there; still 1.5px.
  await page.evaluate(() => localStorage.setItem("sv-theme", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await module(page, "Pricing")
    .locator(".sv-module")
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.borderTopColor };
    });
  expect(dark).toEqual({ color: "rgb(100, 116, 139)" });
  expect(await declaredBorder(page)).toBe("1.5px");
});

test("edge labels: none overlaps another label or a module, none is clipped, a long one gets an ellipsis and a tooltip", async ({ page }) => {
  await openShop(page);
  const labels = page.getByTestId("sv-edge-label");
  await expect(labels).toHaveCount(5);
  const ls = await boxes(labels);
  const ms = await boxes(page.locator(".react-flow__node-module"));
  for (const [i, a] of ls.entries()) {
    for (const b of ls.slice(i + 1)) expect(overlap(a, b), "two labels overlap").toBe(false);
    for (const m of ms) expect(overlap(a, m), "a label sits on a module").toBe(false);
  }
  // Inside the canvas, so nothing is cut off at its edge.
  const canvas = (await page.locator(".sv-canvas").boundingBox())!;
  for (const l of ls) {
    expect(l.x).toBeGreaterThanOrEqual(canvas.x);
    expect(l.y).toBeGreaterThanOrEqual(canvas.y);
    expect(l.x + l.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    expect(l.y + l.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  }
  const long = page.locator('[data-testid="sv-edge-label"][data-edge="c5"]');
  await expect(long).toHaveText(/…$/);
  await expect(long).toHaveAttribute("title", "reads prices and quotes for every product line");
  await expect(page.locator('[data-testid="sv-edge-label"][data-edge="c2"]')).not.toHaveAttribute("title");

  // Broker, Products and Products DB in tier order: service, queue, database, top down.
  const y = async (name: string) => (await module(page, name).boundingBox())!.y;
  expect(await y("Products")).toBeLessThan(await y("Broker"));
  expect(await y("Broker")).toBeLessThan(await y("Products DB"));
  await shot(page, "labels");
});

test("icon bar: Settings, Home, Diagrams, Docs and Properties; one panel at a time; collapse and expand with the arrow", async ({ page }) => {
  await openShop(page);
  const bar = page.getByTestId("sv-rbar");
  const labels = await bar.getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(labels).toEqual(["Settings", "System Overview", "Diagrams", "Docs", "Properties", "Collapse the side bar"]);
  // Properties is open by default.
  await expect(page.getByTestId("sv-rbar-properties")).toHaveAttribute("aria-pressed", "true");
  await module(page, "Products").click();
  await expect(page.getByTestId("sv-props")).toBeVisible();

  // Docs replaces Properties, Diagrams replaces Docs; clicking the open one again closes it.
  await page.getByTestId("sv-rbar-docs").click();
  await expect(page.getByTestId("sv-docs-tree")).toBeVisible();
  await expect(page.getByTestId("sv-props")).toHaveCount(0);
  await expect(page.getByTestId("sv-rbar-properties")).toHaveAttribute("aria-pressed", "false");
  const folders = page.getByTestId("sv-docs-tree").locator("[data-testid=sv-tree-folder] h3");
  await expect(folders).toHaveText(["Specs", "Docs", "Logic", "Software", "Cloud"]);
  await page.getByTestId("sv-rbar-diagrams").click();
  await expect(page.getByTestId("sv-diagrams")).toBeVisible();
  await expect(page.getByTestId("sv-docs-tree")).toHaveCount(0);
  await expect(page.getByTestId("sv-rbar-docs")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("sv-rbar-diagrams").click();
  await expect(page.getByTestId("sv-diagrams")).toHaveCount(0);

  // Collapse: a thin strip, no panel; expand: the bar and its panel are back.
  await page.getByTestId("sv-rbar-properties").click();
  await page.getByTestId("sv-rbar-collapse").click();
  await expect(page.getByTestId("sv-rbar-expand")).toBeVisible();
  await expect(page.getByTestId("sv-rbar-settings")).toHaveCount(0);
  await expect(page.getByTestId("sv-props")).toHaveCount(0);
  expect((await bar.boundingBox())!.width).toBeLessThan(24);
  await shot(page, "bar-collapsed");
  await page.getByTestId("sv-rbar-expand").click();
  await expect(page.getByTestId("sv-props")).toBeVisible();

  // Settings opens from the cog, as a panel beside the canvas.
  await page.getByTestId("sv-rbar-settings").click();
  await expect(page.getByTestId("sv-panel").getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByTestId("sv-panel")).toHaveCount(0);
});

test("docs: add a PRD from its template, edit it beside the canvas, delete it (asks first) and restore it", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("sv-rbar-docs").click();
  const specs = page.locator('[data-testid="sv-tree-folder"][data-folder="specs"]');
  await specs.hover();
  await specs.getByTestId("sv-tree-add").click();
  await expect(page.getByTestId("sv-tree-menu").getByRole("menuitem")).toHaveText(["New PRD", "New MDD", "New Gap", "New Plain doc"]);
  await page.getByRole("menuitem", { name: "New PRD" }).click();
  // It opens at once, named in place.
  await page.getByLabel("Name", { exact: true }).fill("Checkout");
  await page.keyboard.press("Enter");
  const item = page.locator('[data-testid="sv-tree-item"][data-ref="specs/prd/new-prd.md"]');
  await expect(item).toContainText("Checkout");
  await expect(item).toContainText("PRD");
  await expect.poll(() => repoFile("specs/prd/new-prd.md")).toContain("# Checkout\n\n## Problem");

  // Edit: markdown on the left, preview (Mermaid drawn) on the right; Ctrl+S saves.
  const editor = page.getByTestId("sv-doc-editor");
  await expect(editor).toBeVisible();
  const source = page.getByTestId("sv-doc-source");
  await source.click();
  await source.press("Control+End");
  await source.pressSequentially("\nPay in one step.\n\n```mermaid\nflowchart LR\n  Cart --> Pay\n```\n");
  await expect(page.getByTestId("sv-doc-preview").getByTestId("sv-mermaid")).toBeVisible();
  await source.press("Control+s");
  await shot(page, "doc-edit");
  await expect(page.getByTestId("sv-doc-save")).toBeDisabled();
  expect(repoFile("specs/prd/new-prd.md")).toContain("Pay in one step.");

  // Delete asks first; Cancel keeps it.
  await item.hover();
  await item.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete 'Checkout'?" }).getByRole("button", { name: "Cancel" }).click();
  expect(repoHas("specs/prd/new-prd.md")).toBe(true);
  await item.hover();
  await item.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await shot(page, "doc-delete-confirm");
  await page.getByTestId("sv-confirm-delete").click();
  await expect(item).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  expect(repoHas("specs/prd/new-prd.md")).toBe(false);

  // Restore from Deleted: back with its last text.
  await page.getByTestId("sv-tree-deleted").getByRole("button", { name: "Deleted" }).click();
  await page.getByRole("button", { name: "Restore Checkout" }).click();
  await expect(item).toBeVisible();
  expect(repoFile("specs/prd/new-prd.md")).toContain("Pay in one step.");
  await expect(page.locator('[data-testid="sv-tree-deleted-item"][data-ref="specs/prd/new-prd.md"]')).toHaveCount(0);
});

test("spec format: OpenSpec shows Specs and Changes and makes new docs as changes; back to Spatial Views Spec", async ({ page }) => {
  await openShop(page);
  // The New doc button on the Toolbox bar lists the doc types of the project's spec format.
  const newDoc = page.getByTestId("sv-toolbox").getByTestId("sv-tool-spec");
  const docTypes = page.getByTestId("sv-toolbox-docs").getByTestId("sv-tool-spec-doc");
  const specFormat = async (format: "openspec" | "spatial-views") => {
    await page.getByTestId("sv-rbar-settings").click();
    await page.getByTestId("sv-spec-format").selectOption(format);
    await page.getByRole("button", { name: "Close panel" }).click();
  };
  await newDoc.click();
  await expect(docTypes).toHaveText(["PRD", "MDD", "Gap", "Plain doc"]);
  await page.keyboard.press("Escape");

  await specFormat("openspec");
  await newDoc.click();
  await expect(docTypes).toHaveText(["Change"]);
  await page.keyboard.press("Escape");

  await page.getByTestId("sv-rbar-docs").click();
  const project = page.getByTestId("sv-docs-tree");
  await expect(project.locator("[data-testid=sv-tree-folder] h3")).toHaveText(["Specs", "Changes", "Docs", "Logic", "Software", "Cloud"]);
  const specs = project.locator('[data-folder="openspec-specs"]');
  await expect(specs.getByTestId("sv-tree-item")).toHaveText(["auth", "orders"]);
  await expect(project.locator('[data-folder="openspec-changes"]').getByTestId("sv-tree-group")).toHaveText(["add-2fa"]);

  // A new doc is an OpenSpec change: proposal, tasks and a delta spec.
  await newDoc.click();
  await docTypes.click();
  await expect(page.getByTestId("sv-doc-editor")).toContainText("new-change / proposal");
  for (const f of ["proposal.md", "tasks.md", "specs/new-change/spec.md"]) await expect.poll(() => repoHas(`openspec/changes/new-change/${f}`)).toBe(true);
  await expect(project.locator('[data-folder="openspec-changes"]').getByTestId("sv-tree-group")).toHaveText(["add-2fa", "new-change"]);
  await shot(page, "openspec");

  // Back to Spatial Views Spec.
  await specFormat("spatial-views");
  await newDoc.click();
  await expect(docTypes).toHaveText(["PRD", "MDD", "Gap", "Plain doc"]);
  await page.keyboard.press("Escape");
  await expect(project.locator("[data-testid=sv-tree-folder] h3").first()).toHaveText("Specs");
  await expect(project.locator('[data-folder="openspec-changes"]')).toHaveCount(0);
});
