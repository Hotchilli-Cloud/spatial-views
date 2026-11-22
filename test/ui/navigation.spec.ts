import { expect, test, type Page } from "@playwright/test";
import { writeFixture } from "./fixture.mjs";
import { module, readViewFile, reset, writeViewFile } from "./helpers";

// Tony, 22 Nov 2026: no way back. The breadcrumb (Project › System Overview › …) is always in the
// top bar, a Back arrow sits beside it, every View and Doc open is a hash route, and Home is on the icon bar.
test.afterEach(() => writeFixture(process.env.SV_UI_ROOT!));
test.describe.configure({ mode: "serial" });

const crumbs = (page: Page) => page.getByTestId("sv-crumbs");
const nav = (page: Page) => page.getByTestId("sv-nav");

/** High Level › Auth Service internals › Billing, by double-click. */
async function drillTwo(page: Page) {
  const inner = readViewFile("auth-service");
  inner.modules[1].linked_view_id = "billing";
  writeViewFile(inner);
  await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
  await expect(page).toHaveURL(/#\/view\/high-level$/);
  await module(page, "Auth Service").dblclick();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await expect(page).toHaveURL(/#\/view\/auth-service$/);
  await module(page, "Token store").dblclick();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals›Billing");
  await expect(page).toHaveURL(/#\/view\/billing$/);
}

async function openArchitectureDoc(page: Page) {
  const bar = page.getByTestId("sv-rbar-project");
  if ((await bar.getAttribute("aria-pressed")) !== "true") await bar.click();
  await page.locator('[data-testid="sv-tree-item"][data-ref="docs/architecture.md"]').click();
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();
}

test("drill down, then the Back arrow, the project crumb and Home take you back up", async ({ page }) => {
  await drillTwo(page);
  await expect(nav(page).getByTestId("sv-crumb-project")).toBeVisible();

  await page.getByTestId("sv-back").click();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await expect(module(page, "Login handler")).toBeVisible();
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page)).toHaveText("High Level");
  await expect(module(page, "Web App")).toBeVisible();
  await expect(page.getByTestId("sv-back")).toBeDisabled();

  // The project crumb is the System Overview, and so is Home on the icon bar.
  await module(page, "Auth Service").dblclick();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await nav(page).getByTestId("sv-crumb-project").click();
  await expect(crumbs(page)).toHaveText("High Level");
  await module(page, "Auth Service").dblclick();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await page.getByTestId("sv-rbar-home").click();
  await expect(crumbs(page)).toHaveText("High Level");
  await expect(page).toHaveURL(/#\/view\/high-level$/);
});

test("open a Doc, the breadcrumb stays, and Back to the View closes it", async ({ page }) => {
  await drillTwo(page);
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");

  await openArchitectureDoc(page);
  await expect(page).toHaveURL(/#\/view\/auth-service\/doc\/docs%2Farchitecture\.md$/);
  await expect(crumbs(page)).toBeVisible();
  await expect(nav(page).getByTestId("sv-crumb-project")).toBeVisible();
  await expect(crumbs(page)).toHaveText(/^High Level›Auth Service internals›Architecture$/);

  const back = page.getByTestId("sv-doc-back");
  await expect(back).toHaveText("Back to Auth Service internals");
  await back.click();
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/view\/auth-service$/);
  await expect(module(page, "Login handler")).toBeVisible();

  // The top-bar arrow leaves a Doc too, and a crumb jumps straight up out of one.
  await openArchitectureDoc(page);
  await page.getByTestId("sv-back").click();
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await openArchitectureDoc(page);
  await crumbs(page).getByRole("button", { name: "High Level" }).click();
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await expect(crumbs(page)).toHaveText("High Level");
});

test("browser back and forward, Alt+Left and Backspace walk the Views and Docs", async ({ page }) => {
  await drillTwo(page);
  await page.goBack();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await expect(module(page, "Login handler")).toBeVisible();
  await page.goBack();
  await expect(crumbs(page)).toHaveText("High Level");
  await page.goForward();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await page.goForward();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals›Billing");

  // A Doc is a place in history too.
  await openArchitectureDoc(page);
  await page.goBack();
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals›Billing");
  await page.goForward();
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();

  // Keys: Alt+Left from the canvas; Backspace outside a text field; never while typing.
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.getByTestId("sv-doc-editor")).toHaveCount(0);
  await page.keyboard.press("Backspace");
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals›Billing");
  await openArchitectureDoc(page);
  await page.getByTestId("sv-doc-source").click();
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("sv-doc-editor")).toBeVisible();

  // A reload keeps the place, and Back still works from there.
  await page.goBack();
  await page.reload();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals›Billing");
  await page.goBack();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
});

test("the breadcrumb is always there: every View, a Doc, the Approvals tab and a pasted link", async ({ page }) => {
  await reset(page);
  await expect(nav(page)).toBeVisible();
  await expect(crumbs(page)).toHaveText("High Level");
  await openArchitectureDoc(page);
  await expect(crumbs(page)).toBeVisible();
  await page.getByRole("button", { name: "Approvals", exact: true }).click();
  await expect(crumbs(page)).toBeVisible();
  await page.getByRole("button", { name: "Approvals", exact: true }).click();

  // A pasted #/view/ link opens with its whole trail.
  await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
  await page.goto("/#/view/auth-service");
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await expect(page.getByTestId("sv-back")).toBeEnabled();
  await page.getByTestId("sv-back").click();
  await expect(crumbs(page)).toHaveText("High Level");
});

test("leaving a View with unsaved changes still asks, by Back and by browser back", async ({ page }) => {
  await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
  await module(page, "Auth Service").dblclick();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  // An unsaved edit: drag a module.
  const box = (await module(page, "Login handler").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 80, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("sv-unsaved")).toBeVisible();

  await page.getByTestId("sv-back").click();
  const ask = page.getByTestId("sv-leave");
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(crumbs(page)).toHaveText("High Level›Auth Service internals");
  await expect(page).toHaveURL(/#\/view\/auth-service$/);

  await page.goBack();
  await expect(ask).toBeVisible();
  await expect(page).toHaveURL(/#\/view\/auth-service$/);
  await ask.getByRole("button", { name: "Don't save" }).click();
  await expect(crumbs(page)).toHaveText("High Level");
  await expect(page.getByTestId("sv-unsaved")).toHaveCount(0);
});
