import { expect, test } from "@playwright/test";
import { module, readViewFile, removeViewFile, save } from "./helpers";

const LANES = {
  id: "work-split",
  name: "Work split",
  type: "high-level",
  lanes: [
    { id: "a", label: "Engineer A" },
    { id: "b", label: "Engineer B" },
  ],
  modules: [
    { id: "web", name: "Shop web", x: 0, y: 70, lane: "a" },
    { id: "api", name: "Shop api", x: 260, y: 70, lane: "a" },
    { id: "worker", name: "Shop worker", x: 260, y: 270, lane: "b" },
  ],
  connections: [
    { id: "c1", from: "web", to: "api" },
    { id: "c2", from: "api", to: "worker", label: "order.created" },
  ],
};

const SEQUENCE = {
  id: "checkout-seq",
  name: "Checkout sequence",
  type: "sub-view",
  kind: "sequence",
  modules: [
    { id: "web", name: "Web", x: 0, y: 0 },
    { id: "api", name: "Api", x: 0, y: 0 },
    { id: "worker", name: "Worker", x: 0, y: 0 },
  ],
  connections: [],
  messages: [
    { id: "m1", from: "web", to: "api", text: "POST /orders" },
    { id: "m2", from: "api", to: "worker", text: "order.created", kind: "async" },
    { id: "m3", from: "api", to: "web", text: "201 Created", kind: "reply" },
  ],
};

test.describe("swim lanes and sequence Views", () => {
  test.afterAll(() => {
    removeViewFile(LANES.id);
    removeViewFile(SEQUENCE.id);
  });

  test("lanes are horizontal bands, and a cross-lane connection is a dependency", async ({ page }) => {
    expect((await page.request.put(`/api/views/${LANES.id}`, { data: LANES })).ok()).toBe(true);
    await page.goto(`/#/${LANES.id}`);
    await expect(module(page, "Shop web")).toBeVisible();
    const lanes = page.getByTestId("sv-lane");
    await expect(lanes).toHaveCount(2);
    await expect(lanes.nth(0)).toContainText("Engineer A");
    await expect(lanes.nth(1)).toContainText("Engineer B");
    const [a, b] = [await lanes.nth(0).boundingBox(), await lanes.nth(1).boundingBox()];
    expect(b!.y).toBeGreaterThan(a!.y + a!.height - 2);
    expect(Math.abs(a!.width - b!.width)).toBeLessThan(1);
    const web = (await module(page, "Shop web").boundingBox())!;
    expect(web.y).toBeGreaterThan(a!.y);
    expect(web.y + web.height).toBeLessThan(a!.y + a!.height);
    await expect(page.locator(".react-flow__edge.sv-edge-dep")).toHaveCount(1);
    await expect(page.locator(".react-flow__edge")).toHaveCount(2);

    // Drag Shop web down into Engineer B's band: it moves to that lane.
    await page.mouse.move(web.x + web.width / 2, web.y + web.height / 2);
    await page.mouse.down();
    await page.mouse.move(web.x + web.width / 2, b!.y + b!.height / 2, { steps: 10 });
    await page.mouse.up();
    await save(page);
    await expect.poll(() => readViewFile(LANES.id).modules[0].lane).toBe("b");
    await expect(page.locator(".react-flow__edge.sv-edge-dep")).toHaveCount(2);
  });

  test("Settings adds and removes a View's lanes", async ({ page }) => {
    const plain = { ...LANES, lanes: undefined, modules: LANES.modules.map(({ lane: _l, ...m }) => m) };
    expect((await page.request.put(`/api/views/${LANES.id}`, { data: plain })).ok()).toBe(true);
    await page.goto(`/#/${LANES.id}`);
    await expect(module(page, "Shop web")).toBeVisible();
    await expect(page.getByTestId("sv-lane")).toHaveCount(0);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const box = page.getByTestId("sv-lanes-settings");
    for (const name of ["Team A", "Team B"]) {
      await box.getByLabel("Lane name").fill(name);
      await box.getByRole("button", { name: "Add lane" }).click();
      await expect(box).toContainText(name);
    }
    await save(page);
    await expect.poll(() => readViewFile(LANES.id).lanes?.map((l: { label: string }) => l.label)).toEqual(["Team A", "Team B"]);
    await expect(page.getByTestId("sv-lane")).toHaveCount(2);
    await box.getByRole("button", { name: "Remove lane Team A" }).click();
    await save(page);
    await expect.poll(() => readViewFile(LANES.id).lanes?.map((l: { label: string }) => l.label)).toEqual(["Team B"]);
    await expect(page.getByTestId("sv-lane")).toHaveCount(1);
  });

  test("a sequence View draws participants, lifelines and ordered messages", async ({ page }) => {
    expect((await page.request.put(`/api/views/${SEQUENCE.id}`, { data: SEQUENCE })).ok()).toBe(true);
    await page.goto(`/#/${SEQUENCE.id}`);
    await expect(module(page, "Web")).toBeVisible();
    await expect(page.getByTestId("sv-lifeline")).toHaveCount(3);
    const boxes = await Promise.all(["Web", "Api", "Worker"].map(async (n) => (await module(page, n).boundingBox())!));
    const [w, a, k] = boxes as [(typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0]];
    expect(w.x).toBeLessThan(a.x);
    expect(a.x).toBeLessThan(k.x);
    expect(Math.abs(w.y - k.y)).toBeLessThan(1);
    await expect(page.locator(".react-flow__edge.sv-msg")).toHaveCount(3);
    await expect(page.locator(".react-flow__edge.sv-msg-async")).toHaveCount(1);
    await expect(page.locator(".react-flow__edge.sv-msg-reply")).toHaveCount(1);
    const texts = await page.locator(".react-flow__edge-text").allTextContents();
    expect(texts).toEqual(["1. POST /orders", "2. order.created", "3. 201 Created"]);
    const ys = await Promise.all(
      ["1. POST /orders", "2. order.created", "3. 201 Created"].map(async (t) => (await page.getByText(t, { exact: true }).boundingBox())!.y),
    );
    expect(ys[0]).toBeLessThan(ys[1]!);
    expect(ys[1]).toBeLessThan(ys[2]!);
  });
});
