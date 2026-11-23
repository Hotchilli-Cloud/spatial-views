import { expect, test } from "@playwright/test";
import { HIGH_LEVEL, linkIcon, module, reset, save, savedLink } from "./helpers";

const linkAuth = (v: typeof HIGH_LEVEL) => {
  v.modules[2]!.linked_view_id = "auth-service";
  return v;
};

test.describe("module to sub-view links", () => {
  test("link a module to a sub-view and drill down, with breadcrumbs back up", async ({ page }) => {
    await reset(page);
    const crumbs = page.getByTestId("sv-crumbs");
    await expect(crumbs).toHaveText("High Level");

    await module(page, "Auth Service").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Link to view…" }).click();
    const picker = page.getByRole("dialog", { name: /Link Auth Service/ });
    await expect(picker.getByRole("option")).toHaveCount(3); // + New sub-view, Auth Service internals, Billing
    await picker.getByPlaceholder("Search views").fill("internals");
    await expect(picker.getByRole("option")).toHaveCount(2);
    await picker.getByPlaceholder("Search views").press("Enter");

    await expect(picker).toBeHidden();
    await expect(linkIcon(page, "Auth Service")).toHaveAttribute("title", "Auth Service internals");
    await save(page);
    expect(await savedLink(page, "auth")).toBe("auth-service");

    await module(page, "Auth Service").dblclick();
    await expect(crumbs.locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
    await expect(module(page, "Login handler")).toBeVisible();

    await crumbs.getByRole("button", { name: "High Level" }).click();
    await expect(crumbs).toHaveText("High Level");
    await expect(module(page, "Auth Service")).toBeVisible();
  });

  test("a linked module offers Open, Change and Remove; Change link picks another View", async ({ page }) => {
    await reset(page, linkAuth);
    await module(page, "Auth Service").click({ button: "right" });
    const menu = page.getByTestId("sv-menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["Open linked view", "Change link…", "Remove link"]);

    await menu.getByRole("menuitem", { name: "Change link…" }).click();
    const picker = page.getByRole("dialog");
    await expect(picker.locator(".is-current")).toContainText("Auth Service internals");
    await picker.getByRole("option", { name: /Billing/ }).click();
    await expect(linkIcon(page, "Auth Service")).toHaveAttribute("title", "Billing");
    await save(page);
    expect(await savedLink(page, "auth")).toBe("billing");

    await module(page, "Auth Service").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open linked view" }).click();
    await expect(page.getByTestId("sv-crumbs").locator(".sv-crumb")).toHaveText(["High Level", "Billing"]);
  });

  test("Remove link can be undone from the toast and with Ctrl+Z", async ({ page }) => {
    await reset(page, linkAuth);
    await module(page, "Auth Service").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove link" }).click();
    await expect(linkIcon(page, "Auth Service")).toHaveCount(0);
    // A draft until Save.
    expect(await savedLink(page, "auth")).toBe("auth-service");

    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(linkIcon(page, "Auth Service")).toHaveAttribute("title", "Auth Service internals");
    await expect(page.getByTestId("sv-unsaved")).toBeHidden();

    await module(page, "Auth Service").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove link" }).click();
    await expect(linkIcon(page, "Auth Service")).toHaveCount(0);
    await save(page);
    expect(await savedLink(page, "auth")).toBeUndefined();
    // Undo after Save works in this session; the next Save keeps it.
    await page.keyboard.press("Control+z");
    await expect(linkIcon(page, "Auth Service")).toBeVisible();
    await save(page);
    expect(await savedLink(page, "auth")).toBe("auth-service");
  });

  test("a link to a missing View is red and offers Remove link", async ({ page }) => {
    await reset(page);
    const icon = linkIcon(page, "Orders");
    await expect(icon).toHaveClass(/sv-link-missing/);
    await expect(icon).toHaveAttribute("title", "Linked view not found (deleted-view)");

    await module(page, "Orders").dblclick();
    await expect(page.getByRole("status")).toContainText("Linked view not found");
    await expect(page.getByTestId("sv-crumbs")).toHaveText("High Level");

    await module(page, "Orders").click({ button: "right" });
    await expect(page.getByTestId("sv-menu")).toContainText("Linked view not found");
    await page.getByRole("menuitem", { name: "Remove link" }).click();
    await expect(icon).toHaveCount(0);
    await save(page);
    expect(await savedLink(page, "orders")).toBeUndefined();
  });

  test("+ New sub-view creates an empty View named after the module and links it", async ({ page }) => {
    await reset(page);
    await module(page, "Web App").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Link to view…" }).click();
    await page.getByRole("option", { name: /New sub-view/ }).click();

    await expect(linkIcon(page, "Web App")).toHaveAttribute("title", "Web App");
    // The Sub View is saved with the View, on Save.
    expect(await savedLink(page, "web")).toBeUndefined();
    await save(page);
    const id = await savedLink(page, "web");
    expect(id).toMatch(/^web-app/);
    const child = await (await page.request.get(`/api/views/${id}`)).json();
    expect(child).toMatchObject({ name: "Web App", type: "sub-view", modules: [], connections: [] });

    await module(page, "Web App").dblclick();
    await expect(page.getByTestId("sv-crumbs").locator(".sv-crumb")).toHaveText(["High Level", "Web App"]);
    await expect(page.locator(".react-flow__node")).toHaveCount(0);
  });
});
