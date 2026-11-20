import { expect, test } from "@playwright/test";
import { linkIcon, module, reset, savedLink } from "./helpers";

// The M0 Done-when flow, step by step. Steps land here as their tasks do.
test.describe("Done-when flow", () => {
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
    expect(await savedLink(page, "auth")).toBe("auth-service");

    await module(page, "Auth Service").dblclick();
    await expect(crumbs).toHaveText("High Level›Auth Service internals");
    await expect(module(page, "Login handler")).toBeVisible();

    await crumbs.getByRole("button", { name: "High Level" }).click();
    await expect(crumbs).toHaveText("High Level");
    await expect(module(page, "Auth Service")).toBeVisible();
  });
});
