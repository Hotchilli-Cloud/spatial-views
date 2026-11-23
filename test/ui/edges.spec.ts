import { expect, test, type Page } from "@playwright/test";
import { module, readViewFile, reset, save } from "./helpers";

// Direction, 22 Nov 2026: orthogonal edges, bends people add, drag and delete, one label per edge,
// handles on all four sides, no dashed or animated lines by default.

const shot = async (page: Page, name: string) => {
  if (process.env.SV_SHOTS) await page.locator(".sv-canvas").screenshot({ path: `${process.env.SV_SHOTS}/${name}.png` });
};

/** The d attribute of a connection's path, as points. */
async function pathPoints(page: Page, id: string) {
  const d = await page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`).getAttribute("d");
  return [...(d ?? "").matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
}

const orthogonal = (pts: { x: number; y: number }[]) => pts.slice(1).every((b, i) => Math.abs(pts[i]!.x - b.x) < 0.5 || Math.abs(pts[i]!.y - b.y) < 0.5);

/** The middle of a connection's longest segment, on screen. */
async function edgeMiddle(page: Page, id: string) {
  const path = page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`);
  return path.evaluate((el: SVGPathElement) => {
    const len = el.getTotalLength();
    const p = el.getPointAtLength(len / 2);
    const m = el.getScreenCTM()!;
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
  });
}

test.describe("orthogonal edges", () => {
  test("every connection is straight lines and right angles, solid, with an arrow and one label", async ({ page }) => {
    await reset(page);
    for (const id of ["c1", "c2", "c3"]) {
      const pts = await pathPoints(page, id);
      expect(pts.length, id).toBeGreaterThanOrEqual(2);
      expect(orthogonal(pts), `${id}: ${JSON.stringify(pts)}`).toBe(true);
    }
    // One label per edge, never twice.
    await expect(page.getByText("token", { exact: true })).toHaveCount(1);
    await expect(page.getByTestId("sv-edge-label")).toHaveCount(1);
    // No dashed or animated lines.
    await expect(page.locator(".react-flow__edge.animated")).toHaveCount(0);
    for (const dash of await page.locator(".react-flow__edge-path").evaluateAll((els) => els.map((e) => getComputedStyle(e).strokeDasharray)))
      expect(dash).toBe("none");
    expect(await page.locator('.react-flow__edge[data-id="c2"] path.react-flow__edge-path').getAttribute("marker-end")).toContain("url(");
    await shot(page, "orthogonal-edges");
  });

  test("handles on all four sides; the connection leaves on the sides that face each other", async ({ page }) => {
    await reset(page);
    for (const side of ["top", "right", "bottom", "left"])
      await expect(module(page, "Web App").locator(`.react-flow__handle[data-handleid="s-${side}"]`)).toHaveCount(1);
    // Web App is left of API Gateway: right side to left side.
    const pts = await pathPoints(page, "c1");
    const web = (await module(page, "Web App").boundingBox())!;
    const api = (await module(page, "API Gateway").boundingBox())!;
    expect(pts[0]!.x).toBeLessThan(pts[pts.length - 1]!.x);
    expect(web.x + web.width).toBeLessThanOrEqual(api.x);
  });

  test("double-click an edge to add a bend, drag it, double-click it to remove it; all saved in the View", async ({ page }) => {
    await reset(page);
    const mid = await edgeMiddle(page, "c3");
    await page.mouse.dblclick(mid.x, mid.y);
    await save(page);
    await expect.poll(() => readViewFile("high-level").connections.find((c: { id: string }) => c.id === "c3").bends?.length ?? 0).toBeGreaterThan(0);
    const before = readViewFile("high-level").connections.find((c: { id: string }) => c.id === "c3").bends as { x: number; y: number }[];

    // Select the edge: its bends show. Drag one down. (Clear the selection first: the Properties panel
    // the double-click opened may sit over the edge.)
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("sv-props")).toHaveCount(0);
    const at = await edgeMiddle(page, "c3");
    await page.mouse.click(at.x, at.y);
    const bends = page.getByTestId("sv-bend");
    await expect(bends).toHaveCount(before.length);
    const b = (await bends.last().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 5, b.y + 60, { steps: 8 });
    await page.mouse.up();
    await save(page);
    await expect.poll(() => JSON.stringify(readViewFile("high-level").connections.find((c: { id: string }) => c.id === "c3").bends)).not.toBe(JSON.stringify(before));
    expect(orthogonal(await pathPoints(page, "c3"))).toBe(true);
    await shot(page, "edge-bends");

    // Double-click each bend: they go, and the edge is routed automatically again.
    for (let n = await bends.count(); n > 0; n--) {
      await bends.first().dblclick();
      await expect(bends).toHaveCount(n - 1);
    }
    await save(page);
    await expect.poll(() => readViewFile("high-level").connections.find((c: { id: string }) => c.id === "c3").bends).toBeUndefined();
  });

  test("drag a segment sideways", async ({ page }) => {
    await reset(page);
    const mid = await edgeMiddle(page, "c2");
    await page.mouse.click(mid.x, mid.y);
    const grip = page.getByTestId("sv-seg-grip").first();
    await expect(grip).toBeVisible();
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + 40, g.y + g.height / 2, { steps: 8 });
    await page.mouse.up();
    await save(page);
    await expect.poll(() => readViewFile("high-level").connections.find((c: { id: string }) => c.id === "c2").bends?.length ?? 0).toBeGreaterThan(0);
    expect(orthogonal(await pathPoints(page, "c2"))).toBe(true);
  });

  test("drag from a handle to another module to connect them; undo and redo", async ({ page }) => {
    await reset(page);
    const web = module(page, "Web App");
    await web.hover();
    const h = (await web.locator('.react-flow__handle[data-handleid="s-bottom"]').boundingBox())!;
    const auth = (await module(page, "Auth Service").boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(auth.x + 20, auth.y + auth.height / 2, { steps: 10 });
    await page.mouse.move(auth.x + 24, auth.y + auth.height / 2, { steps: 2 });
    await page.mouse.up();
    const has = () => readViewFile("high-level").connections.some((c: { from: string; to: string }) => c.from === "web" && c.to === "auth");
    await expect(page.getByRole("status")).toContainText("Connected");
    await save(page);
    await expect.poll(has).toBe(true);
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("status")).toContainText("Undone");
    await save(page);
    await expect.poll(has).toBe(false);
    await page.keyboard.press("Control+Shift+z");
    await save(page);
    await expect.poll(has).toBe(true);
  });
});
