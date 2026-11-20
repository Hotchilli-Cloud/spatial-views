import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

/** Put the High Level View back to the fixture (optionally with changes), then open the app. */
export async function reset(page: Page, patch: (v: typeof HIGH_LEVEL) => typeof HIGH_LEVEL = (v) => v) {
  const body = patch(structuredClone(HIGH_LEVEL));
  const res = await page.request.put("/api/views/high-level", { data: body });
  expect(res.ok()).toBe(true);
  await page.goto("/");
  await expect(module(page, "Web App")).toBeVisible();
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
