import { expect, test, type Page } from "@playwright/test";
import { HIGH_LEVEL, module, readViewFile, reset } from "./helpers";

// Tony, 22 Nov 2026: versions and restore. Every save is a version; History lists them; a click previews
// one read-only with a diff against now; Restore writes it as a new version; nothing is deleted.

const versions = async (page: Page) =>
  (await (await page.request.get("/api/views/high-level/versions")).json()) as { n: number; by: string; name?: string; summary: string; restored_from?: number }[];

/** Save the View with one module more, the way another client would. */
async function addQueue(page: Page) {
  const body = structuredClone(HIGH_LEVEL) as typeof HIGH_LEVEL;
  body.modules.push({ id: "queue", name: "Queue", x: 780, y: 0 });
  expect((await page.request.put("/api/views/high-level", { data: body })).ok()).toBe(true);
}

test.describe("versions", () => {
  test("History lists versions newest first; a preview leaves the live View alone; Restore adds a version", async ({ page }) => {
    await reset(page);
    await addQueue(page);
    await expect(module(page, "Queue")).toBeVisible();
    const before = await versions(page);
    const [latest, prior] = before;
    expect(latest!.summary).toBe("1 module added");
    expect(latest!.by).toBe("human");

    // The View menu, on the View's name in the breadcrumb.
    await page.getByTestId("sv-view-menu-btn").click();
    await page.getByTestId("sv-view-menu").getByRole("menuitem", { name: "Version history" }).click();
    await expect(page.getByTestId(`sv-version-${latest!.n}`)).toContainText("1 module added");
    const rows = page.getByTestId("sv-versions").locator("li");
    await expect(rows.first()).toHaveAttribute("data-testid", `sv-version-${latest!.n}`);

    // Preview the version before the Queue: read only, with the Queue shown as removed (red).
    await page.getByTestId(`sv-version-${prior!.n}`).locator(".sv-version-pick").click();
    const preview = page.getByTestId("sv-version-canvas");
    await expect(preview).toBeVisible();
    await expect(preview.locator('.sv-module[data-diff="deleted"]')).toContainText("Queue");
    expect(readViewFile("high-level").modules.map((m: { id: string }) => m.id)).toContain("queue");
    expect((await versions(page)).length).toBe(before.length);

    await page.getByTestId("sv-version-restore").click();
    await expect(page.getByTestId("sv-version-preview")).toBeHidden();
    await expect(module(page, "Queue")).toBeHidden();
    const after = await versions(page);
    expect(after.length).toBe(before.length + 1);
    expect(after[0]).toMatchObject({ restored_from: prior!.n, summary: `restored from v${prior!.n}` });
    await expect(page.getByTestId(`sv-version-${after[0]!.n}`)).toContainText(`restored from v${prior!.n}`);
  });

  test("a version can be named from the list", async ({ page }) => {
    await reset(page);
    await page.getByTestId("sv-view-menu-btn").click();
    await page.getByTestId("sv-view-menu").getByRole("menuitem", { name: "Version history" }).click();
    const [top] = await versions(page);
    const row = page.getByTestId(`sv-version-${top!.n}`);
    await row.getByRole("button", { name: `Name v${top!.n}` }).click();
    await row.getByRole("textbox", { name: `Name v${top!.n}` }).fill("before AI tidy");
    await row.getByRole("textbox", { name: `Name v${top!.n}` }).press("Enter");
    await expect(row).toContainText("before AI tidy");
    expect((await versions(page))[0]!.name).toBe("before AI tidy");
  });
});

test("Settings caps the versions each View keeps (named ones always stay)", async ({ page }) => {
  await reset(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByTestId("sv-keep-versions").selectOption("200");
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).keep_versions).toBe(200);
  await page.getByTestId("sv-keep-versions").selectOption("");
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).keep_versions ?? null).toBeNull();
});
