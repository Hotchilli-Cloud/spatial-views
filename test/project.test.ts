import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitHead, localPath, ProjectStore } from "../src/core/project.js";
import { ProjectSchema } from "../src/core/schema.js";
import { harness, type Harness } from "./mcp-helpers.js";

describe("localPath", () => {
  it("takes Windows and POSIX paths", () => {
    expect(localPath("/p", "c:\\git\\api", "linux")).toBe("/mnt/c/git/api");
    expect(localPath("/p", "D:/work/docs/", "linux")).toBe("/mnt/d/work/docs");
    expect(localPath("/p", "/home/me/api", "linux")).toBe("/home/me/api");
    expect(localPath("/p", "../api", "linux")).toBe("/api");
    expect(localPath("C:\\p", "c:\\git\\api", "win32")).toBe("c:\\git\\api");
    expect(localPath("C:\\p", "..\\api", "win32")).toBe("C:\\api");
    expect(() => localPath("/p", "\\\\server\\share", "linux")).toThrow(/network/);
  });
});

describe("gitHead", () => {
  it("reads a loose ref, a packed ref and a detached HEAD without running git", async () => {
    const r = await mkdtemp(join(tmpdir(), "sv-git-"));
    const sha = "a".repeat(40);
    await mkdir(join(r, ".git/refs/heads"), { recursive: true });
    await writeFile(join(r, ".git/HEAD"), "ref: refs/heads/main\n");
    await writeFile(join(r, ".git/refs/heads/main"), `${sha}\n`);
    expect(await gitHead(r)).toBe(sha);
    await rm(join(r, ".git/refs/heads/main"));
    await writeFile(join(r, ".git/packed-refs"), `# pack-refs\n${"b".repeat(40)} refs/heads/main\n`);
    expect(await gitHead(r)).toBe("b".repeat(40));
    await writeFile(join(r, ".git/HEAD"), `${"c".repeat(40)}\n`);
    expect(await gitHead(r)).toBe("c".repeat(40));
    expect(await gitHead(join(r, "nope"))).toBeUndefined();
    await rm(r, { recursive: true, force: true });
  });
});

describe("project tools", () => {
  let h: Harness;
  let outside: string;
  const exists = (p: string) => stat(p).then(() => true, () => false);

  beforeEach(async () => {
    h = await harness();
    outside = await mkdtemp(join(tmpdir(), "sv-src-"));
    await mkdir(join(outside, "api/.git/refs/heads"), { recursive: true });
    await writeFile(join(outside, "api/.git/HEAD"), "ref: refs/heads/main\n");
    await writeFile(join(outside, "api/.git/refs/heads/main"), `${"1".repeat(40)}\n`);
    await writeFile(join(outside, "api/server.ts"), "export {};\n");
    await mkdir(join(outside, "docs"));
    await writeFile(join(outside, "docs/prd.md"), "# PRD\n");
    await mkdir(join(outside, "diagrams"));
  });
  afterEach(async () => {
    await h.close();
    await rm(outside, { recursive: true, force: true });
  });

  it("create_project writes project.json once, and get_project reads it", async () => {
    expect((await h.call("get_project")).isError).toBe(true);
    const p = await h.data("create_project", { name: "shop" });
    expect(p).toMatchObject({ name: "shop", sources: [], audits: [] });
    expect(ProjectSchema.parse(JSON.parse(await readFile(join(h.root, ".spatial/project.json"), "utf8")))).toEqual(p);
    expect(await exists(join(h.root, ".spatial/reports"))).toBe(true);
    expect((await h.call("create_project", { name: "again" })).isError).toBe(true);
    expect(await h.data("get_project")).toEqual(p);
  });

  it("add_source detects the kind, dedupes, and refuses missing folders and the project itself", async () => {
    await h.call("create_project", { name: "shop" });
    const api = await h.data("add_source", { path: join(outside, "api") });
    expect(api).toMatchObject({ added: true, source: { id: "api", kind: "repo" } });
    expect((await h.data("add_source", { path: join(outside, "docs") })).source.kind).toBe("docs");
    expect((await h.data("add_source", { path: join(outside, "diagrams") })).source.kind).toBe("diagrams");
    expect((await h.data("add_source", { path: join(outside, "api") + "/" })).added).toBe(false);
    expect((await h.data("add_source", { path: join(outside, "docs"), kind: "diagrams" })).added).toBe(false);
    expect((await h.call("add_source", { path: join(outside, "missing") })).isError).toBe(true);
    expect((await h.call("add_source", { path: h.root })).isError).toBe(true);
    await mkdir(join(h.root, "inner"));
    expect((await h.call("add_source", { path: join(h.root, "inner") })).isError).toBe(true);
    await mkdir(join(outside, "more"));
    expect((await h.call("add_source", { path: join(outside, "more"), id: "bad id" })).isError).toBe(true);
    expect((await h.data("list_sources")).map((s: { id: string }) => s.id)).toEqual(["api", "docs", "diagrams"]);
    expect(await h.data("list_sources", { kind: "repo" })).toHaveLength(1);
  });

  it("two folders with the same name get different ids", async () => {
    await h.call("create_project", { name: "shop" });
    await mkdir(join(outside, "other/api"), { recursive: true });
    await h.call("add_source", { path: join(outside, "api") });
    expect((await h.data("add_source", { path: join(outside, "other/api") })).source.id).toBe("api-2");
  });

  it("record_audit sets last_audit_sha from git, from shas, or the time", async () => {
    await h.call("create_project", { name: "shop" });
    await h.call("add_source", { path: join(outside, "api") });
    await h.call("add_source", { path: join(outside, "docs") });
    const r = await h.data("record_audit", { kind: "pre-audit" });
    expect(r.audit.kind).toBe("pre-audit");
    const [api, docs] = r.sources;
    expect(api.last_audit_sha).toBe("1".repeat(40));
    expect(docs.last_audit_sha).toBe(r.audit.at);
    const r2 = await h.data("record_audit", { kind: "update-state", sources: ["api"], shas: { api: "f".repeat(40) } });
    expect(r2.sources).toHaveLength(1);
    expect(r2.sources[0].last_audit_sha).toBe("f".repeat(40));
    const p = await h.data("get_project");
    expect(p.audits.map((a: { kind: string }) => a.kind)).toEqual(["pre-audit", "update-state"]);
    expect((await h.call("record_audit", { kind: "post-audit", sources: ["nope"] })).isError).toBe(true);
    expect((await h.call("record_audit", { kind: "bogus" })).isError).toBe(true);
  });

  it("save_report writes into .spatial/reports and pins it to High Level", async () => {
    await h.call("create_project", { name: "shop" });
    const r = await h.call("save_report", { name: "onboarding", markdown: "# Shop\n\nStart at api." });
    expect(r.text).toContain("pinned to View High Level");
    expect(await readFile(join(h.root, ".spatial/reports/onboarding.md"), "utf8")).toBe("# Shop\n\nStart at api.\n");
    expect(await h.data("list_pins", { path: ".spatial/reports/onboarding.md" })).toEqual([
      { path: ".spatial/reports/onboarding.md", kind: "view", view_id: "high-level" },
    ]);
    await h.call("save_report", { name: "audit-report.md", markdown: "x", view: "API internals" });
    expect(await h.data("list_pins", { view: "api-internals" })).toHaveLength(1);
    for (const bad of ["../escape", "a/b", "..", ""]) expect((await h.call("save_report", { name: bad, markdown: "x" })).isError).toBe(true);
    expect(await readdir(join(h.root, ".spatial/reports"))).toEqual(["audit-report.md", "onboarding.md"]);
    const a = await h.data("record_audit", { kind: "post-audit", report: "audit-report" });
    expect(a.audit.report).toBe(".spatial/reports/audit-report.md");
  });

  it("never writes to a source", async () => {
    await h.call("create_project", { name: "shop" });
    const before = execFileSync("find", [outside, "-type", "f"]).toString();
    await h.call("add_source", { path: join(outside, "api") });
    await h.call("record_audit", { kind: "pre-audit" });
    expect(execFileSync("find", [outside, "-type", "f"]).toString()).toBe(before);
  });
});

describe("ProjectStore", () => {
  it("reads sources given as Windows paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "sv-proj-"));
    const s = new ProjectStore(root);
    await s.create("x");
    const p = await s.get();
    p.sources.push({ id: "api", kind: "repo", path: "c:\\git\\api", added: p.created });
    await s.save(p);
    expect(s.sourcePath((await s.source("api"))!)).toBe(process.platform === "win32" ? "c:\\git\\api" : "/mnt/c/git/api");
    await rm(root, { recursive: true, force: true });
  });
});
