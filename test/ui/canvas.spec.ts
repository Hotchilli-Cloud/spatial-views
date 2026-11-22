import { expect, test } from "@playwright/test";
import { writeFixture } from "./fixture.mjs";
import { lassoTopThree, module, readViewFile, repoFile, repoHas, reset, save, writeViewFile } from "./helpers";

// PRD §4 (drill-down, lasso), §6 (Gaps panel by Milestone), badges.
test.afterEach(() => writeFixture(process.env.SV_UI_ROOT!));

const crumbs = (page: import("@playwright/test").Page) => page.getByTestId("sv-crumbs");

test.describe("drill-down", () => {
  test("three levels down and back up by breadcrumb; the trail survives a reload", async ({ page }) => {
    const inner = readViewFile("auth-service");
    inner.modules[1].linked_view_id = "billing";
    writeViewFile(inner);
    await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));

    await module(page, "Auth Service").dblclick();
    await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
    await module(page, "Token store").dblclick();
    await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);
    await expect(page).toHaveURL(/#\/view\/billing$/);

    await page.reload();
    await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals", "Billing"]);
    await crumbs(page).getByRole("button", { name: "Auth Service internals" }).click();
    await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
    await expect(module(page, "Login handler")).toBeVisible();
    await crumbs(page).getByRole("button", { name: "High Level" }).click();
    await expect(module(page, "Web App")).toBeVisible();
  });
});

test.describe("lasso", () => {
  test("lasso three modules into a Feature", async ({ page }) => {
    await reset(page);
    await lassoTopThree(page);
    const bar = page.getByTestId("sv-selbar");
    await expect(bar).toContainText("3 selected");
    await bar.getByRole("button", { name: "Make Feature" }).click();
    const dialog = page.getByRole("dialog", { name: /New Feature from 3 modules/ });
    await dialog.getByLabel("Name").fill("Front door");
    await dialog.getByRole("button", { name: "Make Feature" }).click();
    await expect(page.getByRole("status")).toContainText("Feature “Front door” made");
    await save(page);
    expect(readViewFile("high-level").features).toEqual([
      { id: "front-door", name: "Front door", module_ids: ["web", "api", "auth"] },
    ]);
    await expect(bar).toBeHidden();
  });

  test("lasso three modules into a Gap, which makes its OpenSpec change", async ({ page }) => {
    await reset(page);
    await lassoTopThree(page);
    await page.getByTestId("sv-selbar").getByRole("button", { name: "Make Gap" }).click();
    const dialog = page.getByRole("dialog", { name: /New Gap from 3 modules/ });
    await dialog.getByLabel("Title").fill("Add rate limiting");
    await dialog.getByLabel("Intent").fill("Stop abuse at the edge");
    await dialog.getByLabel("Milestone").fill("M0");
    await dialog.getByRole("button", { name: "Make Gap" }).click();

    await expect(page.getByRole("status")).toContainText("with OpenSpec change add-rate-limiting");
    expect(JSON.parse(repoFile(".spatial/gaps/add-rate-limiting.json"))).toMatchObject({
      view_id: "high-level",
      module_ids: ["web", "api", "auth"],
      milestone: "M0",
      openspec_change: "add-rate-limiting",
    });
    expect(repoHas("openspec/changes/add-rate-limiting/proposal.md")).toBe(true);
    const panel = page.getByTestId("sv-gaps-panel");
    await expect(panel.getByTestId("sv-gap-row").filter({ hasText: "Add rate limiting" })).toHaveClass(/is-active/);
    for (const name of ["Web App", "API Gateway", "Auth Service"])
      await expect(module(page, name).getByTestId("sv-module")).toHaveAttribute("data-highlight", "true");
    await expect(module(page, "Orders").getByTestId("sv-module")).not.toHaveAttribute("data-highlight", "true");
  });
});

test.describe("Gaps panel", () => {
  test("groups Gaps by Milestone, and a Gap highlights its modules, on its own View", async ({ page }) => {
    await reset(page, (v) => ((v.modules[2]!.linked_view_id = "auth-service"), v));
    await page.getByRole("button", { name: "Gaps" }).click();
    const panel = page.getByTestId("sv-gaps-panel");
    await expect(panel.locator("h3")).toHaveText(["M0", "M1", "No milestone"]);
    await expect(panel.locator("section").nth(0).getByTestId("sv-gap-row")).toHaveText([/Fix checkout.*building/]);
    await expect(panel.locator("section").nth(1).getByTestId("sv-gap-row")).toHaveText([/Add 2FA/, /Token rotation.*Auth Service internals/]);

    await panel.getByRole("button", { name: /Fix checkout/ }).click();
    await expect(module(page, "Orders").getByTestId("sv-module")).toHaveAttribute("data-highlight", "true");
    await expect(module(page, "API Gateway").getByTestId("sv-module")).toHaveAttribute("data-highlight", "true");
    await expect(module(page, "Web App").getByTestId("sv-module")).not.toHaveAttribute("data-highlight", "true");

    await panel.getByRole("button", { name: /Token rotation/ }).click();
    await expect(crumbs(page).locator(".sv-crumb")).toHaveText(["High Level", "Auth Service internals"]);
    await expect(module(page, "Token store").getByTestId("sv-module")).toHaveAttribute("data-highlight", "true");
  });

  test("a Gap made over MCP shows up in the open panel", async ({ page }) => {
    await reset(page);
    await page.getByRole("button", { name: "Gaps" }).click();
    const { writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    writeFileSync(
      join(process.env.SV_UI_ROOT!, ".spatial/gaps/live-one.json"),
      JSON.stringify({ id: "live-one", title: "Live one", view_id: "high-level", module_ids: ["web"], milestone: "M0" }),
    );
    await expect(page.getByTestId("sv-gaps-panel").getByRole("button", { name: /Live one/ })).toBeVisible({ timeout: 5000 });
  });
});

test.describe("badges", () => {
  test("modules carry badges for specs, docs, open Gaps and history; a badge opens them beside the canvas", async ({ page }) => {
    await reset(page);
    const auth = module(page, "Auth Service");
    await expect(auth.getByTestId("sv-badge-spec")).toHaveAccessibleName("2 specs");
    await expect(auth.getByTestId("sv-badge-gap")).toHaveAccessibleName("1 open Gap");
    await expect(auth.getByTestId("sv-badge-history")).toHaveAccessibleName("1 archived change");
    await expect(module(page, "Web App").getByTestId("sv-badge-doc")).toHaveAccessibleName("1 doc");
    await expect(module(page, "API Gateway").getByTestId("sv-badge-gap")).toHaveAccessibleName("1 open Gap");
    await expect(module(page, "API Gateway").getByTestId("sv-badge-spec")).toHaveCount(0);

    await auth.getByTestId("sv-badge-spec").click();
    const panel = page.getByTestId("sv-module-panel");
    await expect(page.getByTestId("sv-panel").locator("h2")).toHaveText("Auth Service");
    await expect(panel.locator("section").nth(0).getByRole("button")).toHaveText(["specs/auth/spec.md", "changes/add-2fa"]);
    await expect(panel.getByRole("button", { name: /Add 2FA/ })).toBeVisible();
    await panel.getByTestId("sv-history-row").click();
    await expect(page.getByTestId("sv-change")).toContainText("archived 2026-11-01");
    await page.getByTestId("sv-panel").getByRole("button", { name: "Back" }).click();
    await panel.getByRole("button", { name: "specs/auth/spec.md" }).click();
    await expect(page.getByTestId("sv-doc").locator("h3")).toHaveText("Requirement: Password login");
  });

  test("a pin added over MCP adds a badge live", async ({ page }) => {
    await reset(page);
    await expect(module(page, "API Gateway").getByTestId("sv-badge-doc")).toHaveCount(0);
    const pins = JSON.parse(repoFile(".spatial/pins.json"));
    pins.pins.push({ path: "docs/architecture.md", kind: "module", view_id: "high-level", module_id: "api" });
    const { writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    writeFileSync(join(process.env.SV_UI_ROOT!, ".spatial/pins.json"), JSON.stringify(pins));
    await expect(module(page, "API Gateway").getByTestId("sv-badge-doc")).toBeVisible({ timeout: 5000 });
  });
});
