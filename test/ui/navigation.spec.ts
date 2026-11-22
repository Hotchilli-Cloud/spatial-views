import { expect, test, type Page } from "@playwright/test";
import { writeFixture } from "./fixture.mjs";
import { module, readViewFile, reset, writeViewFile } from "./helpers";

// Tony, 22 Nov 2026: no way back. A Back arrow sits beside the breadcrumb, the breadcrumb comes
// from the links (not click history), and every View open is a hash route browser back can walk.
test.afterEach(() => writeFixture(process.env.SV_UI_ROOT!));
test.describe.configure({ mode: "serial" });

const crumbs = (page: Page) => page.getByTestId("sv-crumbs");

/** High Level › Auth Service internals › Billing, by double-click. */
async function drillTwo(page: Page) {
  const inner = readViewFile("auth-service");
  inner.modules[1].linked_view_id = "billing";
  writeViewFile(inner);
  await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
  await expect(page).toHaveURL(/#\/view\/high-level$/);
  await module(page, "Auth Service").dblclick();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await expect(page).toHaveURL(/#\/view\/auth-service$/);
  await module(page, "Token store").dblclick();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);
  await expect(page).toHaveURL(/#\/view\/billing$/);
}

test("drill down, then the Back arrow takes you back up", async ({ page }) => {
  await drillTwo(page);
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await expect(module(page, "Login handler")).toBeVisible();
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level"]);
  await expect(module(page, "Web App")).toBeVisible();
});

test("browser back and forward, Alt+Left and Backspace walk the Views; a reload keeps the place", async ({ page }) => {
  await drillTwo(page);
  await page.goBack();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await page.goBack();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level"]);
  await page.goForward();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await page.goForward();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);

  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await page.keyboard.press("Alt+ArrowRight");
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);
  await page.keyboard.press("Backspace");
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);

  await page.reload();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await page.goForward();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);
  await page.goBack();
  await page.goBack();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level"]);
});

test("a pasted link gets its whole trail from the links, and Back goes up it", async ({ page }) => {
  await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
  await page.goto("/#/view/auth-service");
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
  await expect(page.getByTestId("sv-back")).toBeEnabled();
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level"]);
});
