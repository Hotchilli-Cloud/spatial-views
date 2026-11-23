import { expect, test, type Page } from "@playwright/test";
import { module, readViewFile, removeViewFile, save } from "./helpers";

// Direction, 22 Nov 2026: a layered layout with orthogonal routing, on a "Tidy layout" button; top down, as an architect draws.

const MESSY = {
  id: "messy",
  name: "Messy",
  type: "sub-view",
  modules: [
    { id: "web", name: "Frontend", x: 380, y: 260 },
    { id: "api", name: "API", x: 0, y: 40 },
    { id: "auth", name: "Auth", x: 520, y: -60 },
    { id: "products", name: "Products", x: 60, y: 300 },
    { id: "pricing", name: "Pricing", x: 300, y: 120 },
    { id: "db", name: "Database", x: 640, y: 180 },
  ],
  connections: [
    { id: "c1", from: "web", to: "api", label: "https" },
    { id: "c2", from: "api", to: "auth", label: "verify" },
    { id: "c3", from: "api", to: "products" },
    { id: "c4", from: "api", to: "pricing" },
    { id: "c5", from: "products", to: "db", label: "reads" },
    { id: "c6", from: "pricing", to: "db" },
  ],
};

// The specs share one repo: leave no extra View behind for the next spec.
test.afterEach(() => removeViewFile("messy"));

const shot = async (page: Page, name: string) => {
  if (process.env.SV_SHOTS) await page.locator(".sv-canvas").screenshot({ path: `${process.env.SV_SHOTS}/${name}.png` });
};

test("Tidy layout lays the View out top down with no overlaps; undo puts it back", async ({ page }) => {
  expect((await page.request.put("/api/views/messy", { data: MESSY })).ok()).toBe(true);
  await page.goto("/#/messy");
  await expect(module(page, "Frontend")).toBeVisible();
  await shot(page, "layout-before");

  await page.getByTestId("sv-tidy").click();
  await expect(page.getByRole("status")).toContainText("Tidied");
  // A draft until Save.
  expect(readViewFile("messy").auto_layout).toBeUndefined();
  await save(page);
  const v = readViewFile("messy");
  expect(v.auto_layout).toBe(true);
  const y = (id: string) => v.modules.find((m: { id: string }) => m.id === id).y;
  expect(y("web")).toBeLessThan(y("api"));
  expect(y("api")).toBeLessThan(y("products"));
  expect(y("products")).toBeLessThan(y("db"));

  // Nothing overlaps on screen.
  const boxes = await page.locator(".react-flow__node-module").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
  await page.waitForTimeout(300);
  await shot(page, "layout-after");

  await page.keyboard.press("Control+z");
  await save(page);
  await expect.poll(() => readViewFile("messy").modules[0].x).toBe(380);
});

test("moving a module by hand makes the positions the person's", async ({ page }) => {
  expect((await page.request.put("/api/views/messy", { data: { ...MESSY, auto_layout: true } })).ok()).toBe(true);
  await page.goto("/#/messy");
  const m = module(page, "Auth");
  const b = (await m.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await save(page);
  await expect.poll(() => readViewFile("messy").auto_layout).toBeUndefined();
});
