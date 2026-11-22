import { expect, test } from "@playwright/test";
import { module, readViewFile, removeViewFile, save } from "./helpers";

// Direction, 22 Nov 2026: a Toolbox on the left from toolbox.yaml, module types from types/*.yaml.

const TYPED = {
  id: "typed",
  name: "Typed",
  type: "sub-view",
  modules: [
    { id: "web", name: "Web App", type: "frontend", x: 0, y: 0 },
    { id: "api", name: "API Gateway", type: "api", x: 0, y: 0 },
    { id: "auth", name: "Auth", type: "auth", x: 0, y: 0 },
    { id: "orders", name: "Orders", type: "service", x: 0, y: 0 },
    { id: "events", name: "Order events", type: "queue", x: 0, y: 0 },
    { id: "db", name: "Orders DB", type: "database", x: 0, y: 0 },
    { id: "stripe", name: "Stripe", type: "external", x: 0, y: 0 },
  ],
  connections: [
    { id: "c1", from: "web", to: "api", label: "https" },
    { id: "c2", from: "api", to: "auth", label: "verify" },
    { id: "c3", from: "api", to: "orders" },
    { id: "c4", from: "orders", to: "db", label: "SQL" },
    { id: "c5", from: "orders", to: "events", label: "order.placed" },
    { id: "c6", from: "orders", to: "stripe", label: "charge" },
  ],
};

test.afterEach(() => removeViewFile("typed"));

test("the Toolbox lists the types in their groups; drag one onto the canvas to add a module of that type", async ({ page }) => {
  expect((await page.request.put("/api/views/typed", { data: TYPED })).ok()).toBe(true);
  await page.goto("/#/typed");
  await expect(module(page, "Web App")).toBeVisible();
  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");

  const box = page.getByTestId("sv-toolbox");
  await expect(box.getByRole("heading", { level: 3 })).toHaveText(["Architecture", "Data", "Around it", "Docs"]);
  // Docs: the doc types of the project's spec format (Spatial Views Spec by default).
  await expect(box.getByTestId("sv-tool-doc")).toHaveText(["PRD", "MDD", "Gap", "Plain doc"]);
  await expect(box.getByTestId("sv-tool-item")).toHaveText(["Users", "Frontend", "Gateway", "API", "Service", "Auth", "Worker", "Database", "Queue", "External", "Doc"]);
  // Typed modules carry their type's icon.
  await expect(module(page, "Orders DB").locator(".sv-module")).toHaveAttribute("data-type", "Database");
  await expect(module(page, "Orders DB").locator(".sv-type-icon svg")).toHaveCount(1);
  await page.waitForTimeout(300);
  if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/toolbox-typed.png` });

  // Drag Database onto empty canvas.
  const canvas = (await page.locator(".sv-canvas").boundingBox())!;
  await box.locator('[data-type="database"]').dragTo(page.locator(".react-flow__pane"), {
    targetPosition: { x: canvas.width / 2, y: canvas.height - 60 },
  });
  await save(page);
  await expect.poll(() => readViewFile("typed").modules.length).toBe(8);
  const added = readViewFile("typed").modules.at(-1);
  expect(added).toMatchObject({ name: "Database", type: "database" });
  expect(readViewFile("typed").auto_layout).toBeUndefined(); // placed by a person
  await expect(module(page, "Database").locator(".sv-type-icon svg")).toHaveCount(1);

  // Click a type: it goes in the middle of the View, with a name not used yet.
  await box.locator('[data-type="database"]').click();
  await save(page);
  await expect.poll(() => readViewFile("typed").modules.at(-1)?.name).toBe("Database 2");
});
