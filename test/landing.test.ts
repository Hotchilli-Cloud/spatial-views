import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { landingView } from "../src/core/context.js";
import { Home, Workspace } from "../src/core/home.js";
import type { View } from "../src/core/schema.js";
import { homeOf } from "../src/app/nav.js";
import { harness, type Harness } from "./mcp-helpers.js";

// fix/navigation (Tony, 22 Nov 2026): Platform opened on API (the View saved last), Shop on System
// Overview. Opening or switching to a project ALWAYS lands on its root View, never the newest one.
const view = (id: string, type: View["type"], links: string[] = []): View =>
  ({ id, name: id, type, modules: links.map((l, i) => ({ id: `${id}-m${i}`, name: l, x: 0, y: 0, linked_view_id: l })), connections: [] }) as unknown as View;

describe("landingView", () => {
  const platform = [view("api-repo", "repo"), view("seq-login", "high-level"), view("system-overview", "high-level", ["api-repo"])];
  it("is root_view_id, else system-overview, whatever was saved last or sorts first", () => {
    expect(landingView(platform)?.id).toBe("system-overview");
    expect(landingView(platform, "api-repo")?.id).toBe("api-repo");
    expect(landingView(platform, "gone")?.id).toBe("system-overview");
  });
  it("without a System Overview: the View no other View links to", () => {
    const vs = [view("api-repo", "repo"), view("router", "sub-view"), view("top", "sub-view", ["api-repo", "router"])];
    expect(landingView(vs)?.id).toBe("top");
    expect(landingView([])).toBeNull();
  });
  it("Platform as Tony had it: the overview has another id, API was saved last; root_view_id wins", () => {
    const vs = [view("api-repo", "repo", ["router"]), view("platform-overview", "sub-view", ["api-repo"]), view("router", "sub-view")];
    expect(homeOf(vs)?.id).toBe("api-repo"); // the old landing: the first View there is
    expect(landingView(vs)?.id).toBe("platform-overview");
    expect(landingView(vs, "platform-overview")?.id).toBe("platform-overview");
  });
  it("the app's homeOf honours the server's root id", () => {
    expect(homeOf([{ id: "api-repo" }, { id: "main" }], "main")?.id).toBe("main");
    expect(homeOf([{ id: "api-repo" }, { id: "system-overview" }], null)?.id).toBe("system-overview");
  });
});

describe("opening a project", () => {
  let dir: string | undefined;
  let h: Harness | undefined;
  afterEach(async () => {
    await h?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
    h = dir = undefined;
  });

  it("create_project stores root_view_id; a Sub View saved last does not move the landing", async () => {
    dir = await mkdtemp(join(tmpdir(), "sv-land-"));
    const home = new Home(dir);
    const ws = await home.create("Platform");
    const pj = JSON.parse(await readFile(join(home.projectDir("platform"), "project.json"), "utf8"));
    expect(pj.root_view_id).toBe("system-overview");
    const so = (await ws.spatial.views.get("system-overview"))!;
    await ws.spatial.views.save({ ...so, modules: [{ id: "api", name: "API", x: 0, y: 0, linked_view_id: "api-repo" }] });
    await ws.spatial.views.save({ id: "api-repo", name: "API", type: "repo", modules: [], connections: [] });
    await ws.spatial.views.save({ id: "aaa-sub", name: "Router", type: "sub-view", modules: [], connections: [] });
    // Reopen the project: it lands on the System Overview.
    const again = home.open(await home.find("platform"));
    expect((await again.landing())?.id).toBe("system-overview");
  });

  it("a pre-audit sets root_view_id to the System Overview", async () => {
    h = await harness();
    await h.data("record_audit", { kind: "pre-audit" });
    expect((await h.data("get_project")).root_view_id).toBe("high-level");
    await h.spatial.views.save({ id: "aaa-sub", name: "Sub", type: "sub-view", modules: [], connections: [] });
    expect((await Workspace.repo(h.root).landing())?.id).toBe("high-level");
  });
});
