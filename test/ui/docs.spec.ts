import { expect, test } from "@playwright/test";
import { writeFixture } from "./fixture.mjs";
import { module, repoFile, reset, writeRepoFile } from "./helpers";

// PRD §5: OpenSpec read as-is, any .md rendered with Mermaid, import, flowchart to draft View.
test.afterEach(() => writeFixture(process.env.SV_UI_ROOT!));

test.describe("docs and pins", () => {
  test("the Docs panel lists OpenSpec specs, changes and archive, and docs/", async ({ page }) => {
    await reset(page);
    await page.getByRole("banner").getByRole("button", { name: "Docs" }).click();
    const panel = page.getByTestId("sv-docs-panel");
    await expect(panel.locator("h3")).toHaveText(["OpenSpec specs", "OpenSpec changes", "Archived changes", "docs/"]);
    await expect(panel.locator("section").nth(0).getByRole("button")).toHaveText(["auth", "orders"]);
    await expect(panel.locator("section").nth(1).getByRole("button")).toHaveText([/add-2fa\s*0\/2 tasks/]);
    await expect(panel.locator("section").nth(2).getByRole("button")).toHaveText([/add-login\s*2026-11-01/]);
  });

  test("a change shows its proposal, tasks and delta specs, with ADDED, MODIFIED and REMOVED marked", async ({ page }) => {
    await reset(page);
    await page.getByRole("banner").getByRole("button", { name: "Docs" }).click();
    await page.getByTestId("sv-docs-panel").getByRole("button", { name: /add-2fa/ }).click();
    const change = page.getByTestId("sv-change");
    await expect(change.locator("h1").first()).toHaveText("Add 2FA");
    await expect(change).toContainText("Tasks 0/2");
    await expect(change.getByTestId("sv-delta-added")).toContainText("Requirement: Second factor");
    await expect(change.getByTestId("sv-delta-modified")).toContainText("ask for a second factor");
    await expect(change.getByTestId("sv-delta-removed")).toContainText("Remember me forever");
    await expect(change.getByTestId("sv-delta-added")).toHaveCSS("background-color", "rgb(236, 253, 245)");
  });

  test("a .md renders with its Mermaid diagrams drawn, and a flowchart becomes a draft View in one click", async ({ page }) => {
    await reset(page);
    await module(page, "Web App").getByTestId("sv-badge-doc").click();
    await page.getByTestId("sv-module-panel").getByRole("button", { name: "docs/architecture.md" }).click();
    const doc = page.getByTestId("sv-doc");
    await expect(doc.locator("h1")).toHaveText("Architecture");
    await expect(doc.getByTestId("sv-mermaid")).toHaveCount(2);
    await expect(doc.getByTestId("sv-mermaid").first().locator("svg")).toBeVisible();
    await expect(doc.getByTestId("sv-mermaid").nth(1).locator("svg")).toBeVisible();
    await expect(doc.getByRole("button", { name: "Make draft View" })).toHaveCount(1); // the sequence diagram has none

    await doc.getByRole("button", { name: "Make draft View" }).click();
    await expect(page.getByTestId("sv-crumbs")).toHaveText("Request path");
    await expect(page.locator(".sv-chip-draft")).toHaveText("draft");
    for (const name of ["Browser", "Edge proxy", "App server", "Store"]) await expect(module(page, name)).toBeVisible();
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
    const views = await (await page.request.get("/api/views")).json();
    expect(views.find((v: { name: string }) => v.name === "Request path")).toMatchObject({ draft: true, modules: 4 });
  });

  test("import an existing folder: it renders as-is beside the canvas", async ({ page }) => {
    writeRepoFile("notes/runbook.md", "# Runbook\n\n```mermaid\ngraph TD\n  a[Alert] --> b[Page]\n```\n");
    await reset(page);
    await page.getByRole("banner").getByRole("button", { name: "Docs" }).click();
    const panel = page.getByTestId("sv-docs-panel");
    await panel.getByLabel("Folder to import").fill("notes");
    await panel.getByRole("button", { name: "Import" }).click();
    await expect(page.getByRole("status")).toContainText("Imported 1 docs from notes/");
    expect(JSON.parse(repoFile(".spatial/pins.json")).sources).toEqual(["notes"]);
    await panel.locator("section").filter({ hasText: "notes/" }).getByRole("button", { name: "runbook.md" }).click();
    await expect(page.getByTestId("sv-doc").getByTestId("sv-mermaid").locator("svg")).toBeVisible();
    expect(repoFile("notes/runbook.md")).toContain("# Runbook"); // never rewritten
  });
});
