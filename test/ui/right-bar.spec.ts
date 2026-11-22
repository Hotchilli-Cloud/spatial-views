import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { module, removeViewFile, repoHas, reset } from "./helpers";

// Tony, 22 Nov 2026: Diagrams and Docs get their own icons on the right-hand bar
// (Settings, Home, Diagrams, Docs, Properties), one panel open at a time.

test.describe.configure({ mode: "serial" });

const MADE = ["new-diagram", "payments", "live-view"];
test.afterEach(async ({ page }) => {
  for (const id of MADE) removeViewFile(id);
  for (const id of MADE) rmSync(join(process.env.SV_UI_ROOT!, ".spatial", "views", id), { recursive: true, force: true });
  for (const rel of ["specs", "docs/live-notes.md"]) rmSync(join(process.env.SV_UI_ROOT!, rel), { recursive: true, force: true });
  await page.request.put("/api/settings", { data: { spec_format: "spatial-views", tree: {} } });
});

/** High Level with Auth Service linked to its internals, then the app open on it. */
const open = (page: Page) => reset(page, (v) => ((v.modules[2] = { ...v.modules[2]!, linked_view_id: "auth-service" } as never), v));

const diagrams = (page: Page) => page.getByTestId("sv-diagrams");
const row = (page: Page, ref: string) => diagrams(page).locator(`[data-testid="sv-diagram"][data-ref="${ref}"]`);
const docs = (page: Page) => page.getByTestId("sv-docs-tree");
const doc = (page: Page, ref: string) => docs(page).locator(`[data-testid="sv-tree-item"][data-ref="${ref}"]`);

test("Diagrams: the System Overview, its Sub Views by link, the rest under Other; the open View highlighted", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-diagrams").click();
  await expect(diagrams(page)).toBeVisible();
  await expect(page.getByTestId("sv-props")).toHaveCount(0);

  const main = diagrams(page).getByTestId("sv-diagram-main").getByTestId("sv-diagram");
  await expect(main).toHaveText(["High Level", "Auth Service internals"]);
  await expect(row(page, "auth-service")).toHaveAttribute("data-depth", "1");
  await expect(diagrams(page).getByTestId("sv-diagram-other").getByTestId("sv-diagram")).toHaveText(["Billing"]);
  await expect(row(page, "high-level")).toHaveClass(/is-active/);

  // Click to open: the canvas follows, and so does the highlight.
  await row(page, "auth-service").locator(".sv-tree-open").click();
  await expect(module(page, "Login handler")).toBeVisible();
  await expect(row(page, "auth-service")).toHaveClass(/is-active/);
  await expect(row(page, "high-level")).not.toHaveClass(/is-active/);

  // A twisty closes a View's Sub Views.
  await row(page, "high-level").getByRole("button", { name: "Close High Level" }).click();
  await expect(main).toHaveText(["High Level"]);
  await row(page, "high-level").getByRole("button", { name: "Open High Level" }).click();
  await expect(main).toHaveText(["High Level", "Auth Service internals"]);
});

test("Diagrams: add, rename, delete (asks first) and restore; a View the AI adds shows up live", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-diagrams").click();

  // Add: it opens at once, named in place, and goes under Other (nothing links to it yet).
  await page.getByTestId("sv-diagram-new").click();
  await page.getByLabel("Name", { exact: true }).fill("Payments");
  await page.keyboard.press("Enter");
  const made = row(page, "new-diagram");
  await expect(made).toContainText("Payments");
  await expect(made).toHaveClass(/is-active/);
  await expect(diagrams(page).getByTestId("sv-diagram-other")).toContainText("Payments");
  await expect.poll(async () => (await (await page.request.get("/api/views/new-diagram")).json()).name).toBe("Payments");

  // Delete asks first; Cancel keeps it; Delete goes back to the System Overview.
  await made.hover();
  await made.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete Payments?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(made).toBeVisible();
  await made.hover();
  await made.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByTestId("sv-confirm-delete").click();
  await expect(made).toHaveCount(0);
  await expect(module(page, "Web App")).toBeVisible();
  expect((await page.request.get("/api/views/new-diagram")).status()).toBe(404);

  // Restore from its versions.
  await diagrams(page).getByTestId("sv-tree-deleted").getByRole("button", { name: "Deleted" }).click();
  await page.getByRole("button", { name: "Restore Payments" }).click();
  await expect(made).toBeVisible();

  // Live: a View written by someone else (the AI over MCP) is listed without a reload.
  const live = { id: "live-view", name: "Live View", type: "sub-view", modules: [], connections: [] };
  expect((await page.request.put("/api/views/live-view", { data: live })).ok()).toBe(true);
  await expect(row(page, "live-view")).toContainText("Live View");
});

test("Docs: by folder in the spec format, search, add from a template, rename, delete and restore; live", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-docs").click();
  await expect(docs(page)).toBeVisible();
  await expect(docs(page).locator("[data-testid=sv-tree-folder] h3")).toHaveText(["Specs", "Docs", "Logic", "Software", "Cloud"]);
  // Spatial Views Spec: no OpenSpec specs or changes; no Views either.
  await expect(docs(page).locator('[data-ref^="openspec/specs/"]')).toHaveCount(0);
  await expect(docs(page).locator('[data-kind="view"]')).toHaveCount(0);
  await expect(doc(page, "docs/architecture.md")).toBeVisible();

  // Add a PRD from its template, named in place; it opens beside the canvas.
  const specs = docs(page).locator('[data-folder="specs"]');
  await specs.hover();
  await specs.getByTestId("sv-tree-add").click();
  await expect(page.getByTestId("sv-tree-menu").getByRole("menuitem")).toHaveText(["New PRD", "New MDD", "New Gap", "New Plain doc"]);
  await page.getByRole("menuitem", { name: "New PRD" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Checkout");
  await page.keyboard.press("Enter");
  const prd = doc(page, "specs/prd/new-prd.md");
  await expect(prd).toContainText("Checkout");
  await expect(prd).toHaveClass(/is-active/);
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();
  await expect(module(page, "Web App")).toBeVisible();

  // Search: only the matches, in their folders.
  const search = page.getByTestId("sv-docs-search");
  await search.fill("check");
  await expect(docs(page).getByTestId("sv-tree-item")).toHaveText([/Checkout/]);
  await expect(docs(page).locator("[data-testid=sv-tree-folder] h3")).toHaveText(["Specs"]);
  await search.fill("nothing like it");
  await expect(docs(page)).toContainText("No docs match");
  await search.fill("");
  await expect(doc(page, "docs/architecture.md")).toBeVisible();

  // Rename from its menu.
  await prd.hover();
  await prd.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Name", { exact: true }).fill("One-step checkout");
  await page.keyboard.press("Enter");
  await expect(prd).toContainText("One-step checkout");

  // Delete asks first, closes the doc, and Restore brings it back.
  await prd.hover();
  await prd.getByTestId("sv-tree-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete One-step checkout?" }).getByTestId("sv-confirm-delete").click();
  await expect(prd).toHaveCount(0);
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  expect(repoHas("specs/prd/new-prd.md")).toBe(false);
  await docs(page).getByTestId("sv-tree-deleted").getByRole("button", { name: "Deleted" }).click();
  await page.getByRole("button", { name: "Restore One-step checkout" }).click();
  await expect(prd).toBeVisible();

  // Live: a doc written by someone else (the AI over MCP) is listed without a reload.
  expect((await page.request.post("/api/tree/new-doc", { data: { type: "plain", title: "Live notes" } })).ok()).toBe(true);
  await expect(doc(page, "docs/live-notes.md")).toContainText("Live notes");
});

test("Docs: OpenSpec shows its Specs and Changes and no PRDs, MDDs or Gaps", async ({ page }) => {
  await open(page);
  expect((await page.request.post("/api/tree/new-doc", { data: { type: "prd", title: "Checkout" } })).ok()).toBe(true);
  expect((await page.request.put("/api/settings", { data: { spec_format: "openspec" } })).ok()).toBe(true);
  await page.getByTestId("sv-rbar-docs").click();
  await expect(docs(page).locator("[data-testid=sv-tree-folder] h3")).toHaveText(["Specs", "Changes", "Docs", "Logic", "Software", "Cloud"]);
  await expect(docs(page).locator('[data-folder="openspec-specs"]').getByTestId("sv-tree-item")).toHaveText(["auth", "orders"]);
  await expect(doc(page, "specs/prd/checkout.md")).toHaveCount(0);
  await page.getByTestId("sv-docs-search").fill("auth");
  await expect(docs(page).locator("[data-testid=sv-tree-folder] h3")).toHaveText(["Specs", "Changes"]);
});

test("Properties: the selected module or edge; one panel at a time with Diagrams and Docs", async ({ page }) => {
  await open(page);
  const props = page.getByTestId("sv-props");
  await expect(page.getByTestId("sv-rbar-properties")).toHaveAttribute("aria-pressed", "true");
  await module(page, "Auth Service").click();
  await expect(props.getByRole("heading", { name: "Auth Service" })).toBeVisible();
  await page.locator('.react-flow__edge[data-id="c2"]').click({ force: true });
  await expect(props.getByRole("heading", { name: "Connection" })).toBeVisible();

  await page.getByTestId("sv-rbar-diagrams").click();
  await expect(props).toHaveCount(0);
  await page.getByTestId("sv-rbar-docs").click();
  await expect(diagrams(page)).toHaveCount(0);
  await page.getByTestId("sv-rbar-properties").click();
  await expect(docs(page)).toHaveCount(0);
  await expect(props).toBeVisible();

  // The arrow collapses the bar and its panel; Home goes back to the System Overview.
  await page.getByTestId("sv-rbar-collapse").click();
  await expect(props).toHaveCount(0);
  await page.getByTestId("sv-rbar-expand").click();
  await module(page, "Auth Service").dblclick();
  await expect(module(page, "Login handler")).toBeVisible();
  await page.getByTestId("sv-rbar-home").click();
  await expect(module(page, "Web App")).toBeVisible();
});
