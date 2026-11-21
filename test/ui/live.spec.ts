import { expect, test } from "@playwright/test";
import { HIGH_LEVEL, module, readViewFile, removeViewFile, requestOpen, reset, writeViewFile } from "./helpers";

// PRD §4 "Live": what the AI does through MCP shows on the canvas straight away.
// The MCP server is a separate process that writes .spatial/views/*.json, so
// these tests write the file on disk directly and expect no page reload.
test.describe("Live updates", () => {
  test("a module added on disk appears on the open canvas without a reload", async ({ page }) => {
    await reset(page);
    let reloads = 0;
    page.on("load", () => reloads++);

    const v = readViewFile("high-level");
    v.modules.push({ id: "billing", name: "Billing API", x: 260, y: 160 });
    v.connections.push({ id: "c9", from: "api", to: "billing" });
    writeViewFile(v);

    await expect(module(page, "Billing API")).toBeVisible({ timeout: 5000 });
    await expect(page.locator(".react-flow__edge")).toHaveCount(4);
    expect(reloads).toBe(0);
  });

  test("a renamed module updates in place", async ({ page }) => {
    await reset(page);
    const v = readViewFile("high-level");
    v.modules[0].name = "Web Client";
    writeViewFile(v);
    await expect(module(page, "Web Client")).toBeVisible({ timeout: 5000 });
    await expect(module(page, "Web App")).toHaveCount(0);
  });

  test("a new View shows up in the link picker", async ({ page }) => {
    await reset(page);
    writeViewFile({ id: "payments", name: "Payments", type: "repo", modules: [], connections: [] } as never);
    await module(page, "Web App").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Link to view…" }).click();
    await expect(page.getByRole("option", { name: /Payments/ })).toBeVisible({ timeout: 5000 });
  });

  test.afterAll(() => removeViewFile("payments")); // other specs count the picker's options
});

test.describe("open_view", () => {
  test("the canvas opens the View that open_view asked for, with breadcrumbs", async ({ page }) => {
    await reset(page, (v: typeof HIGH_LEVEL) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
    requestOpen("auth-service");
    await expect(page.getByTestId("sv-crumbs").locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"], { timeout: 5000 });
    await expect(module(page, "Login handler")).toBeVisible();
  });
});
