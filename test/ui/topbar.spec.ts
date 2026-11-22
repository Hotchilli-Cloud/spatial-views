import { expect, test } from "@playwright/test";
import { module, reset } from "./helpers";

// Direction, 22 Nov 2026: by default the top bar is the project selector, the View breadcrumb,
// then Docs, Sources and Approvals; Settings is the cog at the top of the icon bar on the right.
// Lanes, Gaps and the lasso are behind SPATIAL_VIEWS_EXPERIMENTAL=1.

test("the top bar has the project, the breadcrumb, Docs, Sources and Approvals, and nothing else", async ({ page }) => {
  await reset(page);
  const tools = page.locator(".sv-tools button");
  await expect(tools).toHaveText(["Docs", "Sources", /^Approvals/]);
  await expect(page.getByTestId("sv-rbar").getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("sv-crumbs")).toContainText("High Level");
  for (const name of ["Lasso", "Gaps", "Lanes"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  // SV_SHOTS=docs/shots refreshes the picture used in the PR.
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/topbar-default.png` });
});

test("no Gap badges, no lanes, and no Make Gap or Make Feature on a selection", async ({ page }) => {
  await reset(page);
  await expect(page.getByTestId("sv-badge-gap")).toHaveCount(0);
  await expect(page.getByTestId("sv-lane")).toHaveCount(0);
  await module(page, "Web App").click();
  await module(page, "API Gateway").click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("sv-selbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make Gap" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make Feature" })).toHaveCount(0);
  // A module's panel has no Gaps section.
  await module(page, "Auth Service").getByTestId("sv-badge-spec").click();
  await expect(page.getByTestId("sv-module-panel")).toBeVisible();
  await expect(page.getByTestId("sv-module-panel")).not.toContainText("Gaps");
});
