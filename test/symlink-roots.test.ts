import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { macReal, repoPath, samePath } from "../src/core/paths.js";
import { realInside, rootOf } from "../src/core/scope.js";
import { globalHarness } from "./mcp-helpers.js";
import { tmpdir } from "./tmp.js";

/** Sources given through a symlink, as every /var and /tmp path is on macOS. */
let g: Awaited<ReturnType<typeof globalHarness>>;
let disk: string;
let real: string;
let link: string;

beforeEach(async () => {
  g = await globalHarness();
  disk = await mkdtemp(join(tmpdir(), "sv-link-"));
  real = join(disk, "real");
  link = join(disk, "link");
  await mkdir(join(real, "api"), { recursive: true });
  await mkdir(join(disk, "elsewhere"));
  await writeFile(join(disk, "elsewhere", "secret.md"), "secret\n");
  await writeFile(join(real, "api", "prd.md"), "# PRD\n");
  await symlink(real, link, "junction");
});
afterEach(async () => {
  await g.close();
  await rm(disk, { recursive: true, force: true });
});

describe("a root given through a symlink", () => {
  it("is the same source by either name", async () => {
    await g.data("create_project", { name: "Shop" });
    await g.data("add_source", { path: join(link, "api") });
    await g.data("add_source", { path: join(real, "api") });
    expect((await g.data("list_sources")).map((s: { id: string }) => s.id)).toEqual(["api"]);
    for (const p of [join(link, "api"), join(real, "api")]) {
      expect((await g.data("scan_source", { source_id: p })).source.id).toBe("api");
      expect((await g.call("suggest_sources", { source_id: p })).text).toBe("[]");
    }
  });

  it("holds files by either name, and links in it written with either name; links out are still refused", async () => {
    const root = { id: "api", abs: join(link, "api") };
    const file = join(real, "api", "prd.md");
    await symlink(join(link, "api", "prd.md"), join(real, "api", "a.md"));
    await symlink(file, join(real, "api", "b.md"));
    await symlink(join(disk, "elsewhere", "secret.md"), join(real, "api", "out.md"));
    for (const dir of [link, real]) {
      for (const n of ["prd.md", "a.md", "b.md"]) expect(await realInside(root, join(dir, "api", n))).toBe(file);
      await expect(realInside(root, join(dir, "api", "out.md"))).rejects.toThrow(/outside the project's sources/);
      expect(await rootOf([root], join(dir, "api", "out.md"))).toBeNull();
    }
    expect(await rootOf([root], join(disk, "elsewhere", "secret.md"))).toBeNull();
  });

  it("repoPath takes the real name under a linked root, and refuses outside", () => {
    expect(repoPath(join(link, "api"), join(real, "api", "prd.md"))).toBe("prd.md");
    expect(() => repoPath(join(link, "api"), join(disk, "elsewhere", "secret.md"))).toThrow(/outside the repo/);
  });
});

describe("macOS /private", () => {
  it("is the same path with and without it, on macOS only", () => {
    expect(macReal("/var/folders/x", "darwin")).toBe("/private/var/folders/x");
    expect(macReal("/various", "darwin")).toBe("/various");
    expect(samePath("/tmp/x", "/private/tmp/x", "darwin")).toBe(true);
    expect(samePath("/tmp/x", "/private/tmp/x", "linux")).toBe(false);
  });
});
