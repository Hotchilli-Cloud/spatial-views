import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page } from "@playwright/test";

/** Read and write a View file on disk, out of process, the way the MCP server does. */
const viewFile = (id: string) => join(process.env.SV_UI_ROOT!, ".spatial", "views", `${id}.json`);
export const readViewFile = (id: string) => JSON.parse(readFileSync(viewFile(id), "utf8"));
export function writeViewFile(view: { id: string }) {
  const tmp = `${viewFile(view.id)}.test.tmp`;
  writeFileSync(tmp, JSON.stringify(view, null, 2));
  renameSync(tmp, viewFile(view.id));
}
/** What open_view (MCP) does: write the hand-off file the canvas follows. */
export function requestOpen(viewId: string) {
  const dir = join(process.env.SV_UI_ROOT!, ".spatial-local");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "open.json.tmp"), JSON.stringify({ view_id: viewId, at: new Date().toISOString() }));
  renameSync(join(dir, "open.json.tmp"), join(dir, "open.json"));
}
export const removeViewFile = (id: string) => rmSync(viewFile(id), { force: true });

export const HIGH_LEVEL = {
  id: "high-level",
  name: "High Level",
  type: "high-level",
  modules: [
    { id: "web", name: "Web App", x: 0, y: 0 },
    { id: "api", name: "API Gateway", x: 260, y: 0 },
    { id: "auth", name: "Auth Service", x: 520, y: -80 },
    { id: "orders", name: "Orders", x: 520, y: 80, linked_view_id: "deleted-view" },
  ],
  connections: [
    { id: "c1", from: "web", to: "api" },
    { id: "c2", from: "api", to: "auth", label: "token" },
    { id: "c3", from: "api", to: "orders" },
  ],
};

const acceptsUnload = new WeakSet<Page>();

/** Human edits are a draft until Save: save them (Ctrl+S) and wait for the store to have them. */
export async function save(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("sv-unsaved")).toBeHidden();
}

/** Put the High Level View back to the fixture (optionally with changes), then open the app. */
export async function reset(page: Page, patch: (v: typeof HIGH_LEVEL) => typeof HIGH_LEVEL = (v) => v) {
  // A test that leaves a draft unsaved: the next page load does not wait on the browser's leave prompt.
  if (!acceptsUnload.has(page)) {
    acceptsUnload.add(page);
    page.on("dialog", (d) => void (d.type() === "beforeunload" ? d.accept() : d.dismiss()));
  }
  const body = patch(structuredClone(HIGH_LEVEL));
  const res = await page.request.put("/api/views/high-level", { data: body });
  expect(res.ok()).toBe(true);
  await page.goto("/");
  await expect(module(page, "Web App")).toBeVisible();
  // Pins and Gaps load just after the View; wait for their badges so clicks don't race a re-render.
  await expect(module(page, "Web App").getByTestId("sv-badge-doc")).toBeVisible();
}

export const module = (page: Page, name: string) =>
  page.locator(".react-flow__node").filter({ has: page.getByText(name, { exact: true }) });

export const linkIcon = (page: Page, name: string) => module(page, name).getByTestId("sv-link-icon");

export async function savedLink(page: Page, moduleId: string): Promise<string | undefined> {
  const v = (await (await page.request.get("/api/views/high-level")).json()) as {
    modules: { id: string; linked_view_id?: string }[];
  };
  return v.modules.find((m) => m.id === moduleId)?.linked_view_id;
}

export const repo = (rel: string) => join(process.env.SV_UI_ROOT!, rel);
export const repoFile = (rel: string) => readFileSync(repo(rel), "utf8");
export const repoHas = (rel: string) => existsSync(repo(rel));
export function writeRepoFile(rel: string, body: string) {
  mkdirSync(dirname(repo(rel)), { recursive: true });
  writeFileSync(repo(rel), body);
}

/** Draw a free-hand lasso through these page points (Lasso must be on). */
export async function drawLasso(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of [...pts.slice(1), pts[0]!]) await page.mouse.move(p.x, p.y, { steps: 6 });
  await page.mouse.up();
}

export async function box(page: Page, name: string) {
  const b = await module(page, name).boundingBox();
  if (!b) throw new Error(`no box for ${name}`);
  return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height };
}

/** A loop round Web App, API Gateway and Auth Service that leaves Orders (under Auth) out. */
export async function lassoTopThree(page: Page) {
  const [web, api, auth] = [await box(page, "Web App"), await box(page, "API Gateway"), await box(page, "Auth Service")];
  await page.getByRole("button", { name: "Lasso" }).click();
  await drawLasso(page, [
    { x: web.l - 12, y: auth.t - 12 },
    { x: auth.r + 12, y: auth.t - 12 },
    { x: auth.r + 12, y: auth.b + 3 },
    { x: api.r + 6, y: auth.b + 3 },
    { x: api.r + 6, y: api.b + 12 },
    { x: web.l - 12, y: api.b + 12 },
  ]);
}
