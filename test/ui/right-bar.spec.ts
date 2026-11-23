import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { module, removeViewFile, repoHas, reset, savedLink } from "./helpers";

// Tony, 22 Nov 2026: Diagrams and Docs get their own icons on the right-hand bar
// (Settings, Home, Diagrams, Docs, Properties), one panel open at a time.

test.describe.configure({ mode: "serial" });

const MADE = ["new-diagram", "payments", "live-view"];
test.afterEach(async ({ page }) => {
  for (const id of MADE) removeViewFile(id);
  for (const id of MADE) rmSync(join(process.env.SV_UI_ROOT!, ".spatial", "views", id), { recursive: true, force: true });
  for (const rel of ["specs", "docs/live-notes.md"]) rmSync(join(process.env.SV_UI_ROOT!, rel), { recursive: true, force: true });
  // Docs a test added from a template ("New doc", "New doc 2"...).
  const docsDir = join(process.env.SV_UI_ROOT!, "docs");
  for (const f of readdirSync(docsDir)) if (f.startsWith("new-")) rmSync(join(docsDir, f), { force: true });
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
  await page.getByRole("dialog", { name: "Delete 'Payments'?" }).getByRole("button", { name: "Cancel" }).click();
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
  await page.getByRole("dialog", { name: "Delete 'One-step checkout'?" }).getByTestId("sv-confirm-delete").click();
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

// Tony, 22 Nov 2026: both panels are proper collapsible trees, like the desktop app's.
test("Diagrams tree: remembers what is closed, opens the open View's branch, and works from the keyboard", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-diagrams").click();
  const main = diagrams(page).getByTestId("sv-diagram-main").getByTestId("sv-diagram");
  await row(page, "high-level").getByRole("button", { name: "Close High Level" }).click();
  await expect(main).toHaveText(["High Level"]);
  // Kept per project, across a reload.
  await page.reload();
  await page.getByTestId("sv-rbar-diagrams").click();
  await expect(main).toHaveText(["High Level"]);
  // Opening a Sub View opens its branch.
  await module(page, "Auth Service").dblclick();
  await expect(module(page, "Login handler")).toBeVisible();
  await expect(main).toHaveText(["High Level", "Auth Service internals"]);
  await expect(row(page, "auth-service")).toHaveClass(/is-active/);

  // Keyboard: arrows move, Left closes and steps out, Right opens, Enter opens, F2 renames.
  await row(page, "high-level").focus();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "auth-service")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(row(page, "high-level")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(main).toHaveText(["High Level"]);
  await page.keyboard.press("ArrowRight");
  await expect(main).toHaveText(["High Level", "Auth Service internals"]);
  await page.keyboard.press("Enter");
  await expect(module(page, "Web App")).toBeVisible();
  await page.keyboard.press("F2");
  await expect(row(page, "high-level").getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "high-level").locator(".sv-tree-open")).toHaveAttribute("title", "High Level");
});

test("Docs tree: folders within folders, drag and drop docs and folders, remembered, keyboard, full names on hover", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-docs").click();
  const folder = (id: string) => docs(page).locator(`[data-testid="sv-tree-folder"][data-folder="${id}"]`);
  const head = (id: string) => folder(id).locator("> .sv-tree-folder-head");

  // A folder at the top, then one inside it from its menu.
  await page.getByTestId("sv-folder-new").click();
  await page.getByLabel("New folder name").fill("Payments");
  await page.keyboard.press("Enter");
  await expect(head("payments")).toBeVisible();
  await head("payments").hover();
  await head("payments").getByTestId("sv-folder-more").click();
  await page.getByRole("menuitem", { name: "New folder inside" }).click();
  await page.getByLabel("New folder name").fill("Refunds and chargebacks for every card scheme");
  await page.keyboard.press("Enter");
  const refunds = "refunds-and-chargebacks-for-every-card-scheme";
  await expect(folder("payments").locator(`[data-folder="${refunds}"]`)).toHaveAttribute("data-depth", "1");
  await expect(head(refunds).locator("h3")).toHaveAttribute("title", "Refunds and chargebacks for every card scheme");

  // Drag a doc into the nested folder, then drag that folder to the top.
  await doc(page, "docs/architecture.md").dragTo(head(refunds));
  await expect(folder(refunds).getByTestId("sv-tree-item")).toHaveText([/Architecture|architecture/]);
  const rootBox = (await docs(page).getByTestId("sv-docs-root").boundingBox())!;
  await head(refunds).dragTo(docs(page).getByTestId("sv-docs-root"), { targetPosition: { x: 20, y: rootBox.height - 8 } });
  await expect(folder(refunds)).toHaveAttribute("data-depth", "0");
  // ...and back into Payments.
  await head(refunds).dragTo(head("payments"));
  await expect(folder("payments").locator(`[data-folder="${refunds}"]`)).toBeVisible();

  // Closed folders are remembered across a reload.
  await head("payments").getByRole("button", { name: "Close Payments" }).click();
  await expect(doc(page, "docs/architecture.md")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("sv-rbar-docs").click();
  await expect(head("payments")).toHaveAttribute("aria-expanded", "false");

  // Keyboard: Right opens, Down steps in, F2 renames a folder.
  await head("payments").focus();
  await page.keyboard.press("ArrowRight");
  await expect(head("payments")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  await expect(head(refunds)).toBeFocused();
  await page.keyboard.press("F2");
  await page.getByLabel("Folder name").fill("Refunds");
  await page.keyboard.press("Enter");
  await expect(head(refunds).locator("h3")).toHaveText("Refunds");
  await expect(head(refunds)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(doc(page, "docs/architecture.md")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();
});

// Tony, 22 Nov 2026: add, rename and delete in both trees, explicitly. "+" at the top and on a folder;
// rename by double-click, F2 or right-click; delete asks "Delete 'API'?", with a folder's count and a
// Diagram's links; a right-click menu with Open, Rename, Delete (and New Doc / New Folder on folders).
const menuItems = (page: Page) => page.getByTestId("sv-tree-menu").getByRole("menuitem");

test("Diagrams: right-click to open, rename and delete; deleting a linked Diagram names the link, which goes", async ({ page }) => {
  expect((await page.request.put("/api/views/payments", { data: { id: "payments", name: "Payments", type: "sub-view", modules: [], connections: [] } })).ok()).toBe(true);
  await reset(page, (v) => ((v.modules[2] = { ...v.modules[2]!, linked_view_id: "auth-service" } as never), (v.modules[3] = { ...v.modules[3]!, linked_view_id: "payments" }), v));
  await page.getByTestId("sv-rbar-diagrams").click();
  const pay = row(page, "payments");
  await expect(pay).toHaveAttribute("data-depth", "1");

  // The right-click menu.
  await pay.click({ button: "right" });
  await expect(menuItems(page)).toHaveText(["Open", "Rename", "Delete"]);
  await page.getByRole("menuitem", { name: "Open" }).click();
  await expect(pay).toHaveClass(/is-active/);

  // Rename: right-click, then double-click (Escape keeps the name).
  await pay.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await pay.getByLabel("Name", { exact: true }).fill("Payments flow");
  await page.keyboard.press("Enter");
  await expect(pay).toContainText("Payments flow");
  await expect.poll(async () => (await (await page.request.get("/api/views/payments")).json()).name).toBe("Payments flow");
  await pay.locator(".sv-tree-open").dblclick();
  await pay.getByLabel("Name", { exact: true }).fill("Not this");
  await page.keyboard.press("Escape");
  await expect(pay.locator(".sv-tree-open")).toHaveAttribute("title", "Payments flow");

  // Delete names it and the module that links to it. Cancel keeps both.
  await pay.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete 'Payments flow'?" });
  await expect(dialog.getByTestId("sv-confirm-note")).toHaveText(["Linked from High Level › Orders; the link will be removed."]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pay).toBeVisible();
  expect(await savedLink(page, "orders")).toBe("payments");

  // Delete: gone, and so is the link; restorable from versions.
  await pay.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await dialog.getByTestId("sv-confirm-delete").click();
  await expect(pay).toHaveCount(0);
  expect((await page.request.get("/api/views/payments")).status()).toBe(404);
  await expect.poll(() => savedLink(page, "orders")).toBeUndefined();
  await diagrams(page).getByTestId("sv-tree-deleted").getByRole("button", { name: "Deleted" }).click();
  await expect(diagrams(page).getByTestId("sv-tree-deleted-item")).toContainText(["Payments flow"]);

  // "+" on a folder (Other): a new Diagram, named in place.
  const other = diagrams(page).getByTestId("sv-diagram-other");
  await other.locator(".sv-tree-folder-head").hover();
  await other.getByTestId("sv-tree-add").click();
  await page.getByLabel("Name", { exact: true }).fill("Ledger");
  await page.keyboard.press("Enter");
  await expect(row(page, "new-diagram")).toContainText("Ledger");
});

test("Docs: '+' at the top and on folders, right-click New Doc / New Folder, rename, and delete a folder with its count", async ({ page }) => {
  await open(page);
  await page.getByTestId("sv-rbar-docs").click();
  const folder = (id: string) => docs(page).locator(`[data-testid="sv-tree-folder"][data-folder="${id}"]`);
  const head = (id: string) => folder(id).locator("> .sv-tree-folder-head");
  const named = (name: string) => docs(page).getByTestId("sv-tree-item").filter({ hasText: name });

  // "+" at the top: a doc from a type's template, where its type goes.
  await page.getByTestId("sv-doc-new").click();
  await expect(menuItems(page)).toHaveText(["New PRD", "New MDD", "New Gap", "New Plain doc"]);
  await page.getByRole("menuitem", { name: "New Plain doc" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Release notes");
  await page.keyboard.press("Enter");
  await expect(named("Release notes")).toHaveClass(/is-active/);

  // Right-click a doc: Open, Rename, Delete (and Move to...).
  await named("Release notes").click({ button: "right" });
  await expect(menuItems(page).first()).toHaveText("Open");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Release notes v2");
  await page.keyboard.press("Enter");
  await expect(named("Release notes v2")).toBeVisible();
  // ...and by double-click.
  await named("Release notes v2").locator(".sv-tree-open").dblclick();
  await page.getByLabel("Name", { exact: true }).fill("Changelog");
  await page.keyboard.press("Enter");
  await expect(named("Changelog")).toBeVisible();

  // A folder, then right-click it: New doc and New folder inside it.
  await page.getByTestId("sv-folder-new").click();
  await page.getByLabel("New folder name").fill("Payments");
  await page.keyboard.press("Enter");
  await head("payments").click({ button: "right" });
  await expect(menuItems(page)).toHaveText(["New doc", "New folder inside", "Rename", "Delete"]);
  await page.getByRole("menuitem", { name: "New doc" }).click();
  await page.getByRole("menuitem", { name: "New Plain doc" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Refund rules");
  await page.keyboard.press("Enter");
  await expect(folder("payments").getByTestId("sv-tree-item")).toHaveText([/Refund rules/]);
  await head("payments").click({ button: "right" });
  await page.getByRole("menuitem", { name: "New folder inside" }).click();
  await page.getByLabel("New folder name").fill("Cards");
  await page.keyboard.press("Enter");
  await expect(folder("payments").locator('[data-folder="cards"]')).toBeVisible();
  // "+" on a folder's hover adds inside it.
  await head("cards").hover();
  await head("cards").getByTestId("sv-tree-add").click();
  await page.getByRole("menuitem", { name: "New Plain doc" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Card fees");
  await page.keyboard.press("Enter");
  await expect(folder("cards").getByTestId("sv-tree-item")).toHaveText([/Card fees/]);

  // Delete a folder: it names it and counts what is inside. Cancel keeps it all.
  await head("payments").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete 'Payments'?" });
  await expect(dialog.getByTestId("sv-confirm-note")).toHaveText(["It holds 2 docs and 1 folder; they are deleted too."]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(named("Card fees")).toBeVisible();
  // Delete: the folder and all in it go; the docs are restorable from Deleted.
  await head("payments").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await dialog.getByTestId("sv-confirm-delete").click();
  await expect(folder("payments")).toHaveCount(0);
  await expect(named("Refund rules")).toHaveCount(0);
  await docs(page).getByTestId("sv-tree-deleted").getByRole("button", { name: "Deleted" }).click();
  await expect(docs(page).getByTestId("sv-tree-deleted-item").filter({ hasText: "Card fees" })).toBeVisible();
  await page.getByRole("button", { name: "Restore Refund rules" }).click();
  await expect(named("Refund rules")).toBeVisible();

  // Delete a doc from its right-click: named, Cancel keeps it, Delete removes it.
  await named("Changelog").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete 'Changelog'?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(named("Changelog")).toBeVisible();
  await named("Changelog").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog", { name: "Delete 'Changelog'?" }).getByTestId("sv-confirm-delete").click();
  await expect(named("Changelog")).toHaveCount(0);
});
