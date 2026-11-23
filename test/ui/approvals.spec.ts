import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { module, repoFile, reset, writeRepoFile } from "./helpers";

/** SV_SHOTS=<dir> saves the review screens as PNGs (for the PR); off by default. */
const shot = async (page: Page, name: string) => {
  if (process.env.SV_SHOTS) await page.screenshot({ path: join(process.env.SV_SHOTS, `${name}.png`), fullPage: false });
};

// Approvals: the AI's changes as a picture diff. The MCP server is another
// process that writes .spatial/approvals/<id>.json, so these tests write the
// approval file directly, then review it on the canvas.

const APPROVALS = join(process.env.SV_UI_ROOT!, ".spatial", "approvals");
const DOC = "docs/architecture.md";

type V = { id: string; name: string; modules: { id: string; name: string; x: number; y: number; description?: string }[]; connections: { id: string; from: string; to: string; label?: string }[] };

/** An Approval item on the live High Level View: Queue new, Auth amended, Orders deleted; and a doc edit. */
async function writeApproval(page: Page, id = "a_ui") {
  const before = (await (await page.request.get("/api/views/high-level")).json()) as V;
  const after: V = structuredClone(before);
  after.modules = after.modules.filter((m) => m.id !== "orders");
  after.connections = after.connections.filter((c) => c.to !== "orders");
  const auth = after.modules.find((m) => m.id === "auth")!;
  auth.name = "Auth";
  auth.description = "Sessions and tokens";
  after.modules.push({ id: "queue", name: "Queue", x: 780, y: 0 });
  after.connections.push({ id: "c4", from: "api", to: "queue", label: "orders" });
  const doc = repoFile(DOC);
  const at = new Date().toISOString();
  const p = {
    id,
    title: "Claude Code: 1 amended View, 1 amended Doc",
    author: "claude-code",
    created: at,
    status: "pending",
    changes: [
      { id: "c1", target: "view", ref: "high-level", op: "update", before, after, tools: ["add_module"], at },
      {
        id: "c2",
        target: "doc",
        ref: DOC,
        op: "update",
        before: doc,
        after: doc.replace("## Request path", "## The request path").replace("## Login\n", "## Login\n\nOrders go on a queue.\n"),
        tools: ["save_report"],
        at,
      },
    ],
  };
  writeRepoFile(`.spatial/approvals/${id}.json`, JSON.stringify(p, null, 2));
  return p;
}

const css = (l: Locator, prop: string) => l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

function rgb(s: string): [number, number, number] {
  const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(s);
  if (!m) throw new Error(`not a colour: ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = rgb(c).map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
function hue(c: string): number {
  const [r, g, b] = rgb(c).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

// The theme tokens in styles.css: strong borders, pastel fills.
const EXPECT = {
  light: { added: "rgb(22, 163, 74)", amended: "rgb(217, 119, 6)", deleted: "rgb(220, 38, 38)" },
  dark: { added: "rgb(63, 191, 111)", amended: "rgb(240, 149, 58)", deleted: "rgb(239, 91, 91)" },
};
const FILL = {
  light: { added: "rgb(236, 253, 245)", amended: "rgb(255, 241, 224)", deleted: "rgb(254, 242, 242)" },
  dark: { added: "rgb(21, 41, 30)", amended: "rgb(51, 36, 26)", deleted: "rgb(50, 26, 26)" },
};

/** Every diff colour on the review screen, in one theme. */
async function checkColours(page: Page, theme: "light" | "dark") {
  const after = page.getByTestId("sv-diff-after");
  const before = page.getByTestId("sv-diff-before");
  const card = (side: Locator, status: string) => side.locator(`.sv-module[data-diff="${status}"]`);
  const canvasBg = await css(after.locator(".react-flow"), "background-color");

  for (const [side, status] of [[after, "added"], [after, "amended"], [before, "deleted"]] as const) {
    const el = card(side, status);
    await expect(el).toHaveCount(1);
    const fill = await css(el, "background-color");
    const border = await css(el, "border-top-color");
    const ink = await css(el, "color");
    expect(fill, `${status} fill (${theme})`).toBe(FILL[theme][status]);
    expect(border, `${status} border (${theme})`).toBe(EXPECT[theme][status]);
    // Readable text on the pastel, and a border that stands out on the canvas.
    expect(contrast(ink, fill), `${status} text on fill`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(border, canvasBg), `${status} border on the ${theme} canvas`).toBeGreaterThanOrEqual(3);
  }
  // Each side draws the amended module as it is on that side.
  await expect(card(before, "amended")).toHaveText("Auth Service");
  await expect(card(after, "amended")).toHaveText("Auth");
  // Amber is orange-amber, not gold (gold/yellow sits at hue 45-60).
  const amber = await css(card(after, "amended"), "border-top-color");
  expect(hue(amber)).toBeGreaterThan(10);
  expect(hue(amber)).toBeLessThan(35);
  // Deleted: faded and struck through.
  const del = card(before, "deleted");
  expect(Number(await css(del, "opacity"))).toBeLessThan(1);
  expect(await css(del.locator(".sv-module-name"), "text-decoration-line")).toContain("line-through");
  await expect(del).toContainText("Orders");

  // Connections take the same colours.
  expect(await css(after.locator(".react-flow__edge.sv-edge-added .react-flow__edge-path"), "stroke")).toBe(EXPECT[theme].added);
  expect(await css(before.locator(".react-flow__edge.sv-edge-deleted .react-flow__edge-path"), "stroke")).toBe(EXPECT[theme].deleted);

  // The doc: rendered, words coloured, no raw +/- lines.
  const doc = page.getByTestId("sv-docdiff");
  const changed = doc.locator('[data-status="amended"]').first();
  await expect(changed).toContainText("The request path");
  expect(await css(changed, "background-color")).toBe(FILL[theme].amended);
  const ins = changed.locator("ins.sv-span-added");
  const del2 = changed.locator("del.sv-span-deleted");
  expect(await css(ins, "background-color")).toBe(FILL[theme].added);
  expect(contrast(await css(ins, "color"), FILL[theme].added)).toBeGreaterThanOrEqual(4.5);
  expect(await css(del2, "text-decoration-line")).toContain("line-through");
  const added = doc.locator('[data-status="added"]').filter({ hasText: "Orders go on a queue." });
  expect(await css(added, "background-color")).toBe(FILL[theme].added);
  for (const t of await doc.locator(".sv-dl").allInnerTexts()) expect(t).not.toMatch(/^[+-] /);
  await expect(doc.locator(".sv-dl-h2").first()).toBeVisible();
}

test.describe("Approvals", () => {
  test.beforeEach(() => rmSync(APPROVALS, { recursive: true, force: true }));
  test.afterAll(() => rmSync(APPROVALS, { recursive: true, force: true }));

  test("review: before and after in green, amber and red, in light and dark", async ({ page }) => {
    await reset(page);
    await writeApproval(page);
    await page.reload();
    await expect(page.getByTestId("sv-pending")).toHaveText("1");
    await page.getByRole("button", { name: /^Approvals/ }).click();
    await expect(page.getByTestId("sv-review")).toBeVisible();
    await expect(page.getByTestId("sv-approval-row")).toHaveText(/Claude Code: 1 amended View, 1 amended Doc/);
    await expect(page.getByRole("heading", { name: "Claude Code: 1 amended View, 1 amended Doc" })).toBeVisible();
    await expect(page.getByTestId("sv-approval-status")).toHaveText("pending");
    // No send step anywhere: it is already waiting.
    await expect(page.getByRole("button", { name: /send|submit/i })).toHaveCount(0);

    await checkColours(page, "light");
    await shot(page, "approvals-review-light");

    // Clicking the amber module says what changed.
    await page.getByTestId("sv-diff-after").locator('.sv-module[data-diff="amended"]').click();
    const what = page.getByTestId("sv-module-changes");
    await expect(what).toContainText("name");
    await expect(what.locator("del")).toContainText("Auth Service");
    await expect(what.locator("ins").first()).toContainText("Auth");
    await expect(what).toContainText("Sessions and tokens");
    await what.scrollIntoViewIfNeeded();
    await shot(page, "approvals-amended-fields");

    // Overlay: one picture with all three.
    await page.getByRole("button", { name: "Overlay" }).click();
    const overlay = page.getByTestId("sv-diff-overlay");
    for (const s of ["added", "amended", "deleted"]) await expect(overlay.locator(`.sv-module[data-diff="${s}"]`)).toHaveCount(1);
    await shot(page, "approvals-overlay");
    await page.getByRole("button", { name: "Side by side" }).click();

    // Dark, through the Settings panel, then back to the review.
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("radio", { name: "Dark" }).click();
    await page.getByRole("button", { name: /^Approvals/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await checkColours(page, "dark");
    await page.getByTestId("sv-review").locator(".sv-review-main").evaluate((el) => el.scrollTo(0, 0));
    await shot(page, "approvals-review-dark");
    await page.getByTestId("sv-docdiff").scrollIntoViewIfNeeded();
    await shot(page, "approvals-doc-dark");
    await page.evaluate(() => localStorage.removeItem("sv-theme"));
  });

  test("approve all applies it; per-change deny leaves that change out", async ({ page }) => {
    await reset(page);
    const doc = repoFile(DOC);
    await writeApproval(page);
    await page.goto("/");
    await page.getByRole("button", { name: /^Approvals/ }).click();
    const docChange = page.locator(`[data-testid="sv-change"][data-ref="${DOC}"]`);
    await docChange.getByRole("button", { name: "Deny" }).click();
    await expect(docChange).toHaveClass(/is-denied/);
    await page.getByRole("button", { name: "Approve 1 of 2" }).click();
    await expect(page.getByTestId("sv-approval-status")).toHaveText("approved");

    const live = (await (await page.request.get("/api/views/high-level")).json()) as V;
    expect(live.modules.map((m) => m.name)).toEqual(["Web App", "API Gateway", "Auth", "Queue"]);
    expect(repoFile(DOC)).toBe(doc);
    await page.getByRole("button", { name: "Close approvals" }).click();
    await expect(module(page, "Queue")).toBeVisible();
  });

  test("deny leaves the View as it was", async ({ page }) => {
    await reset(page);
    const was = await (await page.request.get("/api/views/high-level")).json();
    await writeApproval(page);
    await page.goto("/");
    await page.getByRole("button", { name: /^Approvals/ }).click();
    await page.getByRole("button", { name: "Deny all" }).click();
    await expect(page.getByTestId("sv-approval-status")).toHaveText("denied");
    expect(await (await page.request.get("/api/views/high-level")).json()).toEqual(was);
  });

  test("a draft: one diff from base to head, its revisions, and a stale approve says reload", async ({ page }) => {
    await reset(page);
    const base = (await (await page.request.get("/api/views/high-level")).json()) as V;
    const at = new Date().toISOString();
    /** The draft as the MCP server writes it: one change (base to head), a revision per AI write. */
    const draft = (names: string[]) => {
      const head: V = structuredClone(base);
      names.forEach((name, i) => head.modules.push({ id: name.toLowerCase(), name, x: 780, y: i * 100 }));
      return {
        id: "a_draft",
        n: 7,
        title: "Claude Code: amended View High Level",
        author: "claude-code",
        created: at,
        status: "pending",
        base_version: 1,
        revisions: names.map((_, i) => ({ n: i + 1, at, by: "claude-code", summary: "1 module added", tool: "add_module" })),
        changes: [{ id: "c1", target: "view", ref: "high-level", op: "update", before: base, after: head, tools: names.map(() => "add_module"), at }],
      };
    };
    writeRepoFile(".spatial/approvals/a_draft.json", JSON.stringify(draft(["Queue", "Worker"]), null, 2));
    await page.goto("/");
    await page.getByRole("button", { name: /^Approvals/ }).click();
    await expect(page.getByRole("heading", { name: "#7 Claude Code: amended View High Level" })).toBeVisible();
    await expect(page.getByTestId("sv-review").locator(".sv-review-head")).toContainText("from v1 · 2 revisions");
    // One diff, decided as a whole.
    await expect(page.getByTestId("sv-change")).toHaveCount(1);
    await expect(page.getByTestId("sv-diff-after").locator('.sv-module[data-diff="added"]')).toHaveCount(2);
    // The revisions, folded away until asked for.
    const revs = page.getByTestId("sv-revisions");
    await expect(revs.getByTestId("sv-revision").first()).toBeHidden();
    await revs.locator("summary").click();
    await expect(revs.getByTestId("sv-revision")).toHaveCount(2);
    await shot(page, "approvals-draft");

    // The AI amends it while the person has it open.
    writeRepoFile(".spatial/approvals/a_draft.json", JSON.stringify(draft(["Queue", "Worker", "Cache"]), null, 2));
    await expect(page.getByTestId("sv-approval-stale")).toHaveText(/Updated since you opened it: reload diff/, { timeout: 5000 });
    // Still the head that was shown.
    await expect(page.getByTestId("sv-diff-after").locator('.sv-module[data-diff="added"]')).toHaveCount(2);
    await shot(page, "approvals-draft-stale");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByTestId("sv-approval-status")).toHaveText("pending");
    expect(((await (await page.request.get("/api/views/high-level")).json()) as V).modules.map((m) => m.name)).not.toContain("Queue");

    await page.getByTestId("sv-approval-reload").click();
    await expect(page.getByTestId("sv-approval-stale")).toHaveCount(0);
    await expect(page.getByTestId("sv-diff-after").locator('.sv-module[data-diff="added"]')).toHaveCount(3);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByTestId("sv-approval-status")).toHaveText("approved");
    const live = (await (await page.request.get("/api/views/high-level")).json()) as V;
    expect(live.modules.map((m) => m.name)).toEqual([...base.modules.map((m) => m.name), "Queue", "Worker", "Cache"]);
  });

  test("follow mode: the canvas shows the AI's change as it happens, with a toast", async ({ page }) => {
    await reset(page);
    await writeApproval(page, "a_follow");
    const follow = page.getByTestId("sv-follow-canvas");
    await expect(follow).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole("status")).toContainText("Pending in Approvals");
    await expect(follow.locator('.sv-module[data-diff="added"]')).toContainText("Queue");
    await expect(follow.locator('.sv-module[data-diff="amended"]')).toContainText("Auth");
    await expect(follow.locator('.sv-module[data-diff="deleted"]')).toContainText("Orders");
    await shot(page, "approvals-follow");
    // The live View is untouched.
    const live = (await (await page.request.get("/api/views/high-level")).json()) as V;
    expect(live.modules.map((m) => m.id)).toEqual(["web", "api", "auth", "orders"]);
    await page.getByRole("button", { name: "Back to the live View" }).click();
    await expect(follow).toHaveCount(0);
    await expect(module(page, "Orders")).toBeVisible();
  });
});
