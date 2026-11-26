import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { Human, Screen } from "./browser.js";
import { drawPlatform, must, SOURCES, type Call } from "./platform.js";

/**
 * The demo, as a fixed list of steps. Each step can be played (on screen, at a
 * person's pace: the AI's parts through the MCP server, the person's through
 * Playwright) or seeded (its end state, at once, with no animation), so
 * `--step N` seeds 1..N-1 and plays from N.
 */

export const PROJECT = "Platform";
export const PROJECT_SLUG = "platform";
export const OVERVIEW_ID = "system-overview";
/** The PRD the Docs step opens: the API gateway's, from examples/platform. */
export const PRD_TITLE = "API gateway";

/** The two sides of the demo: the AI (an MCP client on the repo's own server) and the canvas's HTTP API. */
export interface Stage {
  /** Call an MCP tool, as an AI would. */
  ai: Call;
  /** The canvas's local API (what the app itself calls). */
  http: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
  /** examples/platform, copied out: the folders the AI adds as sources. */
  disk: string;
}

/** The window, the person in it, and the pace. */
export interface Show {
  page: Page;
  human: Human;
  screen: Screen;
}

export interface Step {
  /** For the terminal, and the README. */
  title: string;
  /** Put the state this step leaves, at once. */
  seed(s: Stage): Promise<void>;
  /** Play it on screen. */
  play(s: Stage, show: Show): Promise<void>;
}

const AI = "AI · over MCP";
const YOU = "You";

type ViewJson = {
  id: string;
  auto_layout?: boolean;
  modules: { id: string; name: string; x: number; y: number; description?: string }[];
  connections: { id: string; from: string; to: string; label?: string; bends?: { x: number; y: number }[] }[];
};
type VersionRow = { n: number; by: string; summary: string };
type ApprovalRow = { id: string; status: string };

/** Parse the first text block of a tool reply as JSON. */
async function aiJson<T>(s: Stage, tool: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = (await must(s.ai, tool, args)) as { text?: string };
  return JSON.parse((r.text ?? "").split("\n(pending in Approvals")[0]!) as T;
}

const overview = (s: Stage) => s.http<ViewJson>("GET", `/api/views/${OVERVIEW_ID}`);
const connection = (v: ViewJson, from: string, to: string) => v.connections.find((c) => c.from === from && c.to === to);

// ---- What each step does to the data (shared by play and seed) -------------------

/** pre-audit's first move: the project's sources. Each repo becomes a module on the System Overview. */
async function addSources(s: Stage, beat: (repo: boolean) => Promise<void> = async () => {}) {
  await must(s.ai, "use_project", { project: PROJECT_SLUG });
  for (const src of SOURCES) {
    await must(s.ai, "add_source", { path: join(s.disk, src) });
    await beat(src !== "docs");
  }
}

/** The person's edit, as the canvas would save it: Auth moved, a bend on Frontend to API, Products renamed. */
export function humanEdit(v: ViewJson): ViewJson {
  const next = structuredClone(v);
  delete next.auto_layout;
  const auth = next.modules.find((m) => m.id === "auth");
  const api = next.modules.find((m) => m.id === "api");
  if (auth) auth.y += 60;
  const products = next.modules.find((m) => m.id === "products");
  if (products) products.name = "Catalogue";
  const frontend = next.modules.find((m) => m.id === "frontend");
  const c = connection(next, "frontend", "api");
  if (c && frontend && api) c.bends = [{ x: Math.round(api.x + 160), y: Math.round((frontend.y + api.y) / 2) }];
  return next;
}

/**
 * The AI's amendment to the System Overview: a Notifications service (green),
 * Auth renamed Identity (amber), the direct products feed to Pricing retired
 * (red). The View has a person's Save on it, so every write waits in Approvals.
 */
async function propose(s: Stage, beat: () => Promise<void> = async () => {}) {
  await must(s.ai, "use_project", { project: PROJECT_SLUG });
  await must(s.ai, "add_module", {
    view: OVERVIEW_ID,
    name: "Notifications",
    type: "service",
    description: "Tells a customer when their quote is ready.",
  });
  await beat();
  await must(s.ai, "connect", { view: OVERVIEW_ID, from: "pricing", to: "Notifications", label: "quote ready" });
  await beat();
  await must(s.ai, "update_module", { module: "auth", in_view: OVERVIEW_ID, name: "Identity", description: "Sign-in, short-lived tokens and JWKS." });
  await beat();
  const v = await aiJson<ViewJson>(s, "get_view", { view: OVERVIEW_ID, format: "json" });
  const feed = connection(v, "products", "pricing");
  if (feed) await must(s.ai, "remove", { view: OVERVIEW_ID, connection: feed.id });
  await beat();
}

const pendingApproval = async (s: Stage) => (await s.http<ApprovalRow[]>("GET", "/api/approvals")).find((p) => p.status === "pending");

/**
 * The PRD in the project's Specs (the Docs tree): made from the PRD template,
 * as New PRD does, with the API gateway's PRD from examples/platform as its
 * text. Set up rather than shown: MCP create_doc puts a home project's docs in
 * its reports, which the Docs tree leaves out.
 */
export async function ensurePrd(s: Stage, readExample: (rel: string) => Promise<string>): Promise<string> {
  const tree = await s.http<{ items: { kind: string; ref: string; name: string; doc_type?: string }[] }>("GET", "/api/tree");
  const have = tree.items.find((i) => i.kind === "doc" && i.doc_type === "prd" && i.name.toLowerCase() === PRD_TITLE.toLowerCase());
  if (have) return have.ref;
  const made = await s.http<{ ref: string }>("POST", "/api/tree/new-doc", { type: "prd", title: PRD_TITLE });
  const text = (await readExample("docs/api/PRD.md")).replace(/^# .*$/m, `# ${PRD_TITLE}`);
  await s.http("PUT", `/api/doc?path=${encodeURIComponent(made.ref)}`, { text });
  return made.ref;
}

/** The version to restore in step 7: the person's Save, from before the AI's change went live. */
async function restoreTarget(s: Stage): Promise<VersionRow | undefined> {
  const rows = await s.http<VersionRow[]>("GET", `/api/views/${OVERVIEW_ID}/versions`);
  return rows.find((r) => r.by === "human") ?? rows[1];
}

// ---- On screen -------------------------------------------------------------------

const moduleNode = (page: Page, name: string) =>
  page.locator(".react-flow__node").filter({ has: page.getByText(name, { exact: true }) }).first();

/** A beat for the AI's drawing: let the change arrive, fit the View, hold. */
const settle = (show: Show, hold: number) => async () => {
  await show.human.pause(260);
  await show.screen.fit();
  await show.human.pause(hold);
};

/** A point along a connection's path (0: its start, 1: its end), on screen. */
async function edgePoint(page: Page, id: string, at: number) {
  return page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`).first().evaluate((el, at) => {
    // An SVG path (no DOM types on the Node side).
    const path = el as unknown as {
      getTotalLength(): number;
      getPointAtLength(n: number): { x: number; y: number };
      getScreenCTM(): { a: number; d: number; e: number; f: number } | null;
    };
    const p = path.getPointAtLength(path.getTotalLength() * at);
    const m = path.getScreenCTM()!;
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
  }, at);
}

/** The bend handle nearest a point (a double-click can add more than one). */
async function nearestBend(page: Page, p: { x: number; y: number }) {
  const all = await page.getByTestId("sv-bend").all();
  let best: { i: number; d: number } | null = null;
  for (const [i, b] of all.entries()) {
    const box = await b.boundingBox();
    if (!box) continue;
    const d = Math.hypot(box.x + box.width / 2 - p.x, box.y + box.height / 2 - p.y);
    if (!best || d < best.d) best = { i, d };
  }
  return best ? all[best.i]! : null;
}

export function steps(readExample: (rel: string) => Promise<string>): Step[] {
  return [
    {
      title: "Projects: an empty start, then a new project",
      async seed(s) {
        await s.http("POST", "/api/projects", { name: PROJECT });
      },
      async play(_s, { page, human, screen }) {
        await screen.caption("A fresh install: no projects yet.", "Spatial Views");
        await human.pause(1800);
        await screen.caption("Start a project for the platform.", YOU);
        await human.click(page.getByRole("textbox").first());
        await human.type(PROJECT);
        await human.pause(300);
        await human.click(page.getByRole("button", { name: "Create" }));
        await page.getByTestId("sv-crumbs").waitFor();
        await human.pause(900);
      },
    },
    {
      title: "pre-audit draws the System Overview over MCP",
      async seed(s) {
        await addSources(s);
        await drawPlatform(s.ai);
        await must(s.ai, "record_audit", { kind: "pre-audit" });
      },
      async play(s, show) {
        const { screen, human } = show;
        await screen.caption("pre-audit reads the platform's five repos, and adds each one as a module.", AI);
        await human.pause(900);
        await addSources(s, async (repo) => {
          if (repo) await settle(show, 650)();
        });
        await screen.caption("It names and types each module, then connects them: the System Overview.", AI);
        await human.pause(600);
        let said = false;
        await drawPlatform(s.ai, async (kind) => {
          if (kind === "details") {
            if (!said) await screen.caption("Then a Sub View for each area, with its PRD and SDD pinned.", AI);
            said = true;
            return;
          }
          await settle(show, kind === "module" ? 450 : 650)();
        });
        await must(s.ai, "record_audit", { kind: "pre-audit" });
        await settle(show, 1400)();
      },
    },
    {
      title: "Drill into the API, then back",
      async seed() {},
      async play(_s, { page, human, screen }) {
        await screen.caption("Double-click a module to go into its Sub View.", YOU);
        await human.dblclick(moduleNode(page, "API"));
        await page.getByTestId("sv-crumbs").getByText("API", { exact: true }).waitFor();
        await human.pause(600);
        await screen.fit();
        await human.pause(2600);
        await screen.caption("And back up to the System Overview.", YOU);
        await human.click(page.getByTestId("sv-crumbs").getByRole("button", { name: "System Overview" }));
        await moduleNode(page, "Frontend").waitFor();
        await human.pause(1200);
      },
    },
    {
      title: "A person's edit: drag, bend, rename, Save",
      async seed(s) {
        await s.http("PUT", `/api/views/${OVERVIEW_ID}`, humanEdit(await overview(s)));
      },
      async play(s, { page, human, screen }) {
        await screen.caption("Arrange it by hand: drag a module…", YOU);
        await human.pause(500);
        await human.drag(moduleNode(page, "Auth"), { x: -40, y: 90 }, { dx: 30 });
        await human.pause(700);
        await screen.shot("step-4a-dragged");

        await screen.caption("…double-click a connection to bend it, and drag the bend…", YOU);
        const c = connection(await overview(s), "frontend", "api");
        if (c) {
          // A third of the way down, clear of the label.
          const at = await edgePoint(page, c.id, 0.3);
          await human.dblclick(at);
          if (!(await page.getByTestId("sv-bend").count())) await human.click(at);
          const bend = await nearestBend(page, at);
          if (bend) await human.drag(bend, { x: 160, y: 0 });
          await human.pause(500);
          await screen.shot("step-4b-bend");
          // Let go of the connection, so its Properties close.
          await human.click({ x: 260, y: 200 });
        }
        await human.pause(500);

        await screen.caption("…rename a module, and Save.", YOU);
        await human.click(moduleNode(page, "Products"), { dx: 40 });
        const name = page.getByTestId("sv-prop-name");
        await human.click(name);
        await human.press("Control+a");
        await human.type("Catalogue");
        await human.press("Enter");
        await human.pause(600);
        await screen.shot("step-4c-renamed");
        await human.click(page.getByTestId("sv-save"));
        await page.getByTestId("sv-unsaved").waitFor({ state: "hidden" });
        await human.click({ x: 260, y: 200 });
        await human.pause(1200);
      },
    },
    {
      title: "The AI amends the View; Approvals; Approve",
      async seed(s) {
        await propose(s);
        const p = await pendingApproval(s);
        if (p) await s.http("POST", `/api/approvals/${encodeURIComponent(p.id)}/approve`, {});
      },
      async play(s, show) {
        const { page, human, screen } = show;
        await screen.caption("The AI proposes a change. It waits for a person to approve it.", AI);
        await human.pause(900);
        await propose(s, settle(show, 900));
        await human.pause(800);
        await screen.shot("step-5a-proposed");
        await screen.dismissToast();
        await screen.caption("Approvals: green added, amber amended, red removed.", YOU);
        await human.click(page.getByRole("button", { name: /^Approvals/ }));
        await page.getByTestId("sv-review").waitFor();
        await human.pause(1800);
        await screen.shot("step-5b-review");
        const amended = page.getByTestId("sv-diff-after").locator('.sv-module[data-diff="amended"]').first();
        if (await amended.count()) {
          await human.click(amended);
          await human.pause(1800);
          await screen.shot("step-5c-amended");
        }
        await screen.caption("Approve, and it goes live.", YOU);
        await human.click(page.getByRole("button", { name: /^Approve( all)?$/ }).first());
        await page.getByTestId("sv-approval-status").getByText("approved").waitFor();
        await human.pause(1200);
        await human.click(page.getByRole("button", { name: "Close approvals", exact: true }));
        await moduleNode(page, "Notifications").waitFor();
        await screen.dismissToast();
        await screen.fit();
        await human.pause(1600);
      },
    },
    {
      title: "The Docs tree: open a PRD",
      async seed(s) {
        await ensurePrd(s, readExample);
      },
      async play(s, { page, human, screen }) {
        const ref = await ensurePrd(s, readExample);
        await screen.caption("The Docs tree: the project's specs, beside the picture.", YOU);
        await human.click(page.getByTestId("sv-rbar-docs"));
        const item = page.getByTestId("sv-docs-tree").locator(`[data-testid="sv-tree-item"][data-ref="${ref}"]`);
        await item.waitFor();
        await human.pause(900);
        await screen.caption("Open the API gateway's PRD.", YOU);
        await human.click(item.locator(".sv-tree-open").first());
        await page.getByTestId("sv-doc-editor").waitFor();
        await human.pause(1400);
        await screen.shot("step-6a-prd");
        await screen.caption("Close it, and the picture has the room again.", YOU);
        await human.click(page.getByRole("button", { name: "Close the doc", exact: true }));
        await human.click(page.getByRole("button", { name: "Close the Docs panel", exact: true }));
        await human.pause(600);
        await screen.fit();
        await human.pause(1200);
      },
    },
    {
      title: "Version history, then restore",
      async seed() {},
      async play(s, { page, human, screen }) {
        await screen.caption("Every save is a version. Open the View's history…", YOU);
        await human.pause(500);
        await human.click(page.getByTestId("sv-view-menu-btn"));
        await human.click(page.getByTestId("sv-view-menu").getByRole("menuitem", { name: "Version history" }));
        await page.getByTestId("sv-versions").waitFor();
        await human.pause(1200);
        await screen.shot("step-7a-history");
        const target = await restoreTarget(s);
        if (!target) return;
        await screen.caption("…preview the one from before the AI's change…", YOU);
        await human.click(page.getByTestId(`sv-version-${target.n}`).locator(".sv-version-pick"));
        await page.getByTestId("sv-version-canvas").waitFor();
        await human.pause(2600);
        await screen.shot("step-7b-preview");
        await screen.caption("…and restore it. It comes back as a new version: nothing is lost.", YOU);
        await human.click(page.getByTestId("sv-version-restore"));
        await page.getByTestId("sv-version-preview").waitFor({ state: "hidden" });
        await screen.fit();
        await human.pause(2400);
      },
    },
  ];
}

/** How many steps there are (for --step), without building them. */
export const STEP_COUNT = 7;
