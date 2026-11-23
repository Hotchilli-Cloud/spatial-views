import { expect, test, type Page } from "@playwright/test";
import { module, readViewFile, repoFile, reset, save } from "./helpers";

// Direction, 22 Nov 2026: a Properties panel for the selected module or edge (live and undoable),
// alignment guides and multi-select move. Tony, later the same day: it slides out from the right, to
// the left of the Toolbox bar, when something is selected, and closes when nothing is.

const mod = (id: string) => readViewFile("high-level").modules.find((m: { id: string }) => m.id === id);
const conn = (id: string) => readViewFile("high-level").connections.find((c: { id: string }) => c.id === id);
const panel = (page: Page) => page.getByTestId("sv-props");

test.describe("Properties panel", () => {
  test("it slides out left of the Toolbox bar when something is selected, and closes when nothing is", async ({ page }) => {
    await reset(page);
    await expect(module(page, "Auth Service")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    const canvasBefore = (await page.locator(".sv-canvas").boundingBox())!;

    await module(page, "Auth Service").click();
    await expect(panel(page).getByRole("heading", { name: "Auth Service" })).toBeVisible();
    await page.waitForTimeout(300);
    const box = (await panel(page).boundingBox())!;
    const bar = (await page.getByTestId("sv-toolbox").boundingBox())!;
    expect(Math.abs(box.x + box.width - bar.x)).toBeLessThanOrEqual(1); // right next to the bar, on its left
    // Over the canvas: the canvas does not shrink or move.
    expect(await page.locator(".sv-canvas").boundingBox()).toEqual(canvasBefore);
    if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/properties-open.png` });

    // Click empty canvas: nothing selected, the panel closes.
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(panel(page)).toHaveCount(0);

    // Its × clears the selection too.
    await module(page, "Auth Service").click();
    await expect(panel(page)).toBeVisible();
    await panel(page).getByRole("button", { name: "Close properties" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  });

  test("a module's name, type, description and typed properties apply as you type, and undo in one step", async ({ page }) => {
    await reset(page);
    await module(page, "Auth Service").click();
    await expect(panel(page).getByRole("heading", { name: "Auth Service" })).toBeVisible();

    const name = page.getByTestId("sv-prop-name");
    await name.fill("Identity");
    await expect(module(page, "Identity")).toBeVisible(); // live, before leaving the field
    await save(page);
    await expect.poll(() => mod("auth").name).toBe("Identity");
    await name.press("Enter");

    await page.getByTestId("sv-prop-type").selectOption("auth");
    await save(page);
    await expect.poll(() => mod("auth").type).toBe("auth");
    await expect(module(page, "Identity").locator(".sv-type-icon svg")).toHaveCount(1);
    await page.getByTestId("sv-prop-provider").selectOption("Auth0");
    await page.getByTestId("sv-prop-mfa").check();
    await save(page);
    await expect.poll(() => mod("auth").properties).toEqual({ provider: "Auth0", mfa: true });

    await page.getByTestId("sv-prop-description").fill("Sign-in and tokens");
    await page.getByTestId("sv-prop-description").blur();
    await save(page);
    await expect.poll(() => mod("auth").description).toBe("Sign-in and tokens");
    if (process.env.SV_SHOTS) await page.screenshot({ path: `${process.env.SV_SHOTS}/properties-module.png` });

    // Undo, step by step: description, mfa, provider, type, then the whole name in one step.
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    for (let i = 0; i < 4; i++) await page.keyboard.press("Control+z");
    await save(page);
    await expect.poll(() => mod("auth").type).toBeUndefined();
    expect(mod("auth").name).toBe("Identity");
    await page.keyboard.press("Control+z");
    await save(page);
    await expect.poll(() => mod("auth").name).toBe("Auth Service");
  });

  test("file pointers and pinned docs; a pin can be undone", async ({ page }) => {
    await reset(page);
    await module(page, "Orders").click();
    await page.getByLabel("Add a file").fill("src/orders/service.ts");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await save(page);
    await expect.poll(() => mod("orders").files).toEqual(["src/orders/service.ts"]);
    await panel(page).getByRole("button", { name: "Remove src/orders/service.ts" }).click();
    await save(page);
    await expect.poll(() => mod("orders").files).toBeUndefined();

    await page.getByLabel("Pin a doc").selectOption("docs/architecture.md");
    await panel(page).getByRole("button", { name: "Pin", exact: true }).click();
    const pinned = () =>
      JSON.parse(repoFile(".spatial/pins.json")).pins.some(
        (p: { path: string; module_id?: string }) => p.path === "docs/architecture.md" && p.module_id === "orders",
      );
    await save(page);
    await expect.poll(pinned).toBe(true);
    await expect(page.getByTestId("sv-prop-docs")).toContainText("docs/architecture.md");
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await page.keyboard.press("Control+z");
    await save(page);
    await expect.poll(pinned).toBe(false);
  });

  test("a connection's label is edited in the panel and shown once; reset its route; delete it", async ({ page }) => {
    await reset(page);
    await page.getByTestId("sv-edge-label").click({ force: true }).catch(() => undefined);
    const path = page.locator('.react-flow__edge[data-id="c3"] path.react-flow__edge-path');
    // A quarter of the way along: the label sits mid-segment, so keep clear of it.
    const at = await path.evaluate((el: SVGPathElement) => {
      const p = el.getPointAtLength(el.getTotalLength() / 4);
      const m = el.getScreenCTM()!;
      return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
    });
    await page.mouse.dblclick(at.x, at.y); // a bend
    await page.mouse.click(at.x, at.y);
    await expect(panel(page).getByRole("heading", { name: "Connection" })).toBeVisible();
    await expect(panel(page)).toContainText("API Gateway → Orders");
    await page.getByTestId("sv-prop-label").fill("orders API");
    await page.getByTestId("sv-prop-label").press("Enter");
    await save(page);
    await expect.poll(() => conn("c3").label).toBe("orders API");
    await expect(page.getByText("orders API", { exact: true })).toHaveCount(1);
    await panel(page).getByRole("button", { name: "Reset route" }).click();
    await save(page);
    await expect.poll(() => conn("c3").bends).toBeUndefined();
    await panel(page).getByRole("button", { name: "Delete connection" }).click();
    await save(page);
    await expect.poll(() => conn("c3")).toBeUndefined();
  });
});

test.describe("moving modules", () => {
  test("alignment guides show while dragging, and the module lines up", async ({ page }) => {
    await reset(page);
    const web = (await module(page, "Web App").boundingBox())!;
    const api = (await module(page, "API Gateway").boundingBox())!;
    // Drag API Gateway down a little and back, ending 3px off Web App's top edge: it snaps level.
    await page.mouse.move(api.x + api.width / 2, api.y + api.height / 2);
    await page.mouse.down();
    await page.mouse.move(api.x + api.width / 2, api.y + api.height / 2 + 60, { steps: 6 });
    await page.mouse.move(api.x + api.width / 2, api.y + api.height / 2 + 3, { steps: 6 });
    await expect(page.getByTestId("sv-guide").first()).toBeVisible();
    await page.mouse.up();
    await expect(page.getByTestId("sv-guide")).toHaveCount(0);
    await save(page);
    await expect.poll(() => mod("api").y).toBe(mod("web").y);
    expect(web.y).toBeCloseTo((await module(page, "API Gateway").boundingBox())!.y, 0);
  });

  test("shift-click several modules and drag them together", async ({ page }) => {
    await reset(page);
    await module(page, "Auth Service").click();
    await module(page, "Orders").click({ modifiers: ["Shift"] });
    const before = [mod("auth"), mod("orders")].map((m) => ({ x: m.x, y: m.y }));
    const b = (await module(page, "Orders").boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await save(page);
    await expect.poll(() => mod("auth").x).not.toBe(before[0]!.x);
    const dx = mod("auth").x - before[0]!.x;
    expect(mod("orders").x - before[1]!.x).toBe(dx);
    expect(mod("orders").y - before[1]!.y).toBe(mod("auth").y - before[0]!.y);
    // Several selected: the panel lines them up.
    await expect(panel(page).getByRole("heading", { name: "2 modules" })).toBeVisible();
    await panel(page).getByRole("button", { name: "Left", exact: true }).click();
    await save(page);
    await expect.poll(() => mod("orders").x).toBe(mod("auth").x);
  });
});
