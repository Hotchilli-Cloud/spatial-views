import { expect, test, type Page } from "@playwright/test";
import { HIGH_LEVEL, linkIcon, module, readViewFile, removeViewFile, requestOpen, reset, save, savedLink, writeViewFile } from "./helpers";

// Tony, 22 Nov 2026: human edits are a local draft until Save. AI changes (MCP) save at once.
// Leaving with unsaved changes asks Save / Don't save / Cancel; an AI change over a draft is never merged.

const withLink = (v: typeof HIGH_LEVEL) => ((v.modules[2]!.linked_view_id = "auth-service"), v);
/** Rename API Gateway in the Properties panel: a human edit. */
const rename = async (page: Page, name: string) => {
  await module(page, "API Gateway").click();
  await page.getByTestId("sv-prop-name").fill(name);
  await page.getByTestId("sv-prop-name").press("Enter");
  await expect(module(page, name)).toBeVisible();
};
const stored = () => readViewFile("high-level").modules[1].name;
const crumbs = (page: Page) => page.getByTestId("sv-crumbs").locator(".sv-crumb");
const unsaved = (page: Page) => page.getByTestId("sv-unsaved");
const leave = (page: Page) => page.getByTestId("sv-leave");

test.describe("save model", () => {
  test("an edit is a draft: nothing reaches the store until Save", async ({ page }) => {
    await reset(page);
    await expect(unsaved(page)).toBeHidden();
    await rename(page, "Draft name");
    await expect(unsaved(page)).toContainText("Unsaved changes");
    await page.waitForTimeout(400);
    expect(stored()).toBe("API Gateway");

    await page.getByTestId("sv-save").click();
    await expect(unsaved(page)).toBeHidden();
    expect(stored()).toBe("Draft name");
  });

  test("Ctrl+S saves, even from a field being typed in", async ({ page }) => {
    await reset(page);
    await module(page, "API Gateway").click();
    await page.getByTestId("sv-prop-name").fill("Typed then saved");
    await page.keyboard.press("Control+s");
    await expect(unsaved(page)).toBeHidden();
    await expect.poll(stored).toBe("Typed then saved");
  });

  test("Discard throws the draft away", async ({ page }) => {
    await reset(page);
    await rename(page, "Gone");
    await page.getByTestId("sv-discard").click();
    await expect(unsaved(page)).toBeHidden();
    await expect(module(page, "API Gateway")).toBeVisible();
    expect(stored()).toBe("API Gateway");
  });

  test("drilling down with unsaved changes asks; Cancel stays with the draft", async ({ page }) => {
    await reset(page, withLink);
    await rename(page, "Kept");
    await module(page, "Auth Service").dblclick();
    await expect(leave(page)).toBeVisible();
    await leave(page).getByRole("button", { name: "Cancel" }).click();
    await expect(leave(page)).toBeHidden();
    await expect(crumbs(page)).toHaveText(["High Level"]);
    await expect(module(page, "Kept")).toBeVisible();
    await expect(unsaved(page)).toBeVisible();
  });

  test("Don't save discards the draft and goes", async ({ page }) => {
    await reset(page, withLink);
    await rename(page, "Thrown away");
    await module(page, "Auth Service").dblclick();
    await leave(page).getByRole("button", { name: "Don't save" }).click();
    await expect(crumbs(page)).toHaveText(["High Level", "Auth Service internals"]);
    await expect(module(page, "Login handler")).toBeVisible();
    expect(stored()).toBe("API Gateway");
    await page.getByTestId("sv-crumbs").getByRole("button", { name: "High Level" }).click();
    await expect(module(page, "Web App")).toBeVisible();
    await expect(unsaved(page)).toBeHidden();
  });

  test("Save in the leave prompt saves, then goes", async ({ page }) => {
    await reset(page, withLink);
    await rename(page, "Saved on leave");
    await module(page, "Auth Service").dblclick();
    await leave(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(crumbs(page)).toHaveText(["High Level", "Auth Service internals"]);
    expect(stored()).toBe("Saved on leave");
  });

  test("open_view (the AI) with unsaved changes asks too", async ({ page }) => {
    await reset(page, withLink);
    await rename(page, "Mine");
    requestOpen("auth-service");
    await expect(leave(page)).toBeVisible({ timeout: 5000 });
    await leave(page).getByRole("button", { name: "Cancel" }).click();
    await expect(crumbs(page)).toHaveText(["High Level"]);
    await expect(module(page, "Mine")).toBeVisible();
  });

  test("closing or reloading the tab with unsaved changes gets the browser's prompt", async ({ page }) => {
    await reset(page);
    await rename(page, "Unload");
    const asked = new Promise<string>((r) => page.once("dialog", (d) => r(d.type())));
    await page.reload().catch(() => undefined);
    expect(await asked).toBe("beforeunload");
    expect(stored()).toBe("API Gateway");
  });

  test("an AI change while a draft is open: View changed by AI; Reload takes the AI's and loses the draft", async ({ page }) => {
    await reset(page);
    await rename(page, "Human draft");
    const v = readViewFile("high-level");
    v.modules[0].name = "AI Web";
    writeViewFile(v);
    const banner = page.getByTestId("sv-conflict");
    await expect(banner).toContainText("View changed by AI", { timeout: 5000 });
    // Never merged: the draft is still on screen.
    await expect(module(page, "Human draft")).toBeVisible();
    await expect(module(page, "Web App")).toBeVisible();
    // Save is refused until the person picks.
    await page.keyboard.press("Control+s");
    await expect(page.getByRole("status")).toContainText("View changed by AI");
    expect(stored()).toBe("API Gateway");

    await banner.getByRole("button", { name: "Reload" }).click();
    await expect(banner).toBeHidden();
    await expect(module(page, "AI Web")).toBeVisible();
    await expect(module(page, "API Gateway")).toBeVisible();
    await expect(unsaved(page)).toBeHidden();
  });

  test("an AI change while a draft is open: Save over it replaces the AI's change", async ({ page }) => {
    await reset(page);
    await rename(page, "Human wins");
    const v = readViewFile("high-level");
    v.modules[0].name = "AI Web";
    writeViewFile(v);
    const banner = page.getByTestId("sv-conflict");
    await expect(banner).toBeVisible({ timeout: 5000 });
    await banner.getByRole("button", { name: "Save over it" }).click();
    await expect(banner).toBeHidden();
    await expect(unsaved(page)).toBeHidden();
    const after = readViewFile("high-level");
    expect(after.modules[1].name).toBe("Human wins");
    expect(after.modules[0].name).toBe("Web App");
  });

  test("an AI change with no draft open just shows", async ({ page }) => {
    await reset(page);
    const v = readViewFile("high-level");
    v.modules[0].name = "AI Web";
    writeViewFile(v);
    await expect(module(page, "AI Web")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("sv-conflict")).toHaveCount(0);
  });

  test("a new Sub View is a draft too, and a link to it is not missing", async ({ page }) => {
    await reset(page);
    await module(page, "Web App").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Link to view…" }).click();
    await page.getByRole("option", { name: /New sub-view/ }).click();
    await expect(linkIcon(page, "Web App")).not.toHaveClass(/sv-link-missing/);
    await save(page);
    await expect(linkIcon(page, "Web App")).toHaveAttribute("title", "Web App");
    // Other specs count the Views in the link picker.
    removeViewFile((await savedLink(page, "web"))!);
  });
});
