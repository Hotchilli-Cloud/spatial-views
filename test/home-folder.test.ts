import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiHandler } from "../src/core/api.js";
import { ensureHome, homeDir, migrateHome, Session } from "../src/core/home.js";
import { folderCommand } from "../src/core/open-folder.js";
import { loadToolbox, userToolboxDir } from "../src/core/types.js";
import { ViewWatcher } from "../src/core/watch.js";

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "sv-home-"));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("the home folder (~/SpatialViews)", () => {
  it("is visible: <home>/SpatialViews, SPATIAL_VIEWS_HOME overrides it", () => {
    expect(homeDir({}, base)).toBe(join(base, "SpatialViews"));
    expect(homeDir({ SPATIAL_VIEWS_HOME: join(base, "x") }, base)).toBe(join(base, "x"));
  });

  it("moves an old ~/.spatial-views to ~/SpatialViews, projects and all", async () => {
    await mkdir(join(base, ".spatial-views", "projects", "shop"), { recursive: true });
    await writeFile(join(base, ".spatial-views", "projects.json"), '{"projects":[]}');
    const m = await migrateHome({}, base);
    expect(m).toMatchObject({ moved: true, to: join(base, "SpatialViews") });
    expect(await readdir(join(base, "SpatialViews", "projects"))).toEqual(["shop"]);
    expect(await readdir(base)).toEqual(["SpatialViews"]);
    expect(await migrateHome({}, base)).toMatchObject({ moved: false, reason: "no-legacy" });
  });

  it("leaves both alone when ~/SpatialViews is there already, or SPATIAL_VIEWS_HOME is set", async () => {
    await mkdir(join(base, ".spatial-views"));
    await mkdir(join(base, "SpatialViews"));
    expect(await migrateHome({}, base)).toMatchObject({ moved: false, reason: "both-exist" });
    await rm(join(base, "SpatialViews"), { recursive: true });
    expect(await migrateHome({ SPATIAL_VIEWS_HOME: join(base, "y") }, base)).toMatchObject({ moved: false, reason: "override" });
    expect((await readdir(base)).sort()).toEqual([".spatial-views"]);
  });

  it("first run makes toolboxes/ with a README and an example toolbox that loads; never brings a deleted example back", async () => {
    const home = join(base, "SpatialViews");
    await ensureHome(home);
    const dir = userToolboxDir(home);
    expect((await readdir(dir)).sort()).toEqual(["README.md", "my-toolbox.yaml"]);
    expect(await readFile(join(dir, "README.md"), "utf8")).toMatch(/SPATIAL_VIEWS_HOME/);
    const tb = await loadToolbox(null, { user: dir });
    expect(tb.errors).toEqual([]);
    expect(tb.toolboxes.find((t) => t.id === "my-toolbox")).toMatchObject({ source: "user", name: "My toolbox" });
    await rm(join(dir, "my-toolbox.yaml"));
    expect(await ensureHome(home)).toEqual([]);
    expect(await readdir(dir)).toEqual(["README.md"]);
  });

  it("a new or changed YAML in the user folder is a live `types` event; bad YAML names the file and line", async () => {
    const home = join(base, "SpatialViews");
    await ensureHome(home);
    const data = join(base, "data");
    await mkdir(data);
    const w = ViewWatcher.forData(data, join(data, ".local"), 50, userToolboxDir(home));
    await w.whenReady();
    const seen: string[] = [];
    w.subscribe((e) => e.type === "types" && seen.push(e.id));
    await writeFile(join(userToolboxDir(home), "mine.yaml"), "name: Mine\ntypes:\n  - id: mine-a\n    name: [oops\n");
    await w.rescan();
    w.close();
    expect(seen).toContain("mine");
    const errs = (await loadToolbox(null, { user: userToolboxDir(home) })).errors;
    expect(errs[0]).toMatchObject({ file: join(userToolboxDir(home), "mine.yaml") });
    expect(errs[0]!.line).toBeGreaterThan(0);
  });

  it("opens the folder per platform", () => {
    expect(folderCommand("C:\\Users\\t\\SpatialViews\\toolboxes", "win32", false)[0]).toBe("explorer.exe");
    expect(folderCommand("/Users/t/SpatialViews/toolboxes", "darwin", false)).toEqual(["open", ["/Users/t/SpatialViews/toolboxes"]]);
    expect(folderCommand("/home/t/SpatialViews/toolboxes", "linux", false)).toEqual(["xdg-open", ["/home/t/SpatialViews/toolboxes"]]);
    expect(folderCommand("/home/t/SpatialViews/toolboxes", "linux", true)[0]).toBe("explorer.exe");
  });
});

describe("POST /api/toolbox/open-folder", () => {
  let http: Server;
  afterEach(() => new Promise<void>((r) => http.close(() => r())));

  it("makes the folder if missing and opens it, with no project active", async () => {
    const home = join(base, "SpatialViews");
    const opened: string[] = [];
    const api = createApiHandler(new Session({ home }), undefined, { openFolder: async (d) => void opened.push(d) });
    http = createServer(async (req, res) => {
      if (!(await api(req, res))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/toolbox/open-folder`;
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ dir: userToolboxDir(home) });
    expect(opened).toEqual([userToolboxDir(home)]);
    expect(await readdir(userToolboxDir(home))).toContain("README.md");
  });
});
