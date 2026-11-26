import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "./tmp.js";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { walk } from "./fs-snapshot.js";
import { globalHarness } from "./mcp-helpers.js";

/**
 * `pre-audit platform examples/platform/api`: only the API gateway is given.
 * suggest_sources on it must find frontend, auth, products and pricing (base
 * URLs) with their folders, and never the decoys, which sit both next to the
 * platform and, here, right next to the api. Nothing inside a decoy may be read,
 * stat'ed or listed.
 */

const touched = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const names = ["readFile", "readdir", "lstat", "stat", "realpath", "open", "opendir", "access", "readlink", "watch"] as const;
  const wrapped: Record<string, unknown> = {};
  for (const n of names) {
    const fn = (real as Record<string, any>)[n];
    wrapped[n] = (p: unknown, ...rest: unknown[]) => (touched.push(String(p)), fn(p, ...rest));
  }
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});

const EXAMPLES = join(__dirname, "..", "examples");
const DECOYS = ["other-billing", "other-notes"];
let h: Awaited<ReturnType<typeof globalHarness>>;
let disk: string;
let shop: string;
const REPOS = ["frontend", "api", "auth", "products", "pricing"];
let suggestions: { name: string; evidence: { file: string; line: number; text: string }[]; candidate_paths: string[] }[];

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", "-c", "commit.gpgsign=false", ...args], { cwd }).toString().trim();

beforeAll(async () => {
  disk = mkdtempSync(join(tmpdir(), "sv-suggest-"));
  shop = join(disk, "platform");
  cpSync(join(EXAMPLES, "platform"), shop, { recursive: true });
  for (const d of DECOYS) {
    cpSync(join(EXAMPLES, d), join(disk, d), { recursive: true });
    cpSync(join(EXAMPLES, d), join(shop, d), { recursive: true });
  }
  for (const r of REPOS) {
    git(join(shop, r), "init", "-q");
    git(join(shop, r), "add", ".");
    git(join(shop, r), "commit", "-qm", "initial");
  }
  h = await globalHarness();
});

afterAll(async () => {
  await h.close();
  rmSync(disk, { recursive: true, force: true });
});

describe("pre-audit platform examples/platform/api: suggest_sources", () => {
  it("refuses with no project, and for a folder that is not a source", async () => {
    expect((await h.call("suggest_sources", { source_id: join(shop, "frontend") })).text).toBe("pick a project: list_projects, then use_project");
    await h.data("create_project", { name: "platform" });
    await h.data("add_source", { path: join(shop, "api") });
    const r = await h.call("suggest_sources", { source_id: join(shop, "frontend") });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/is not a source of platform\. Allowed: api \(/);
  });

  it("suggests frontend, auth, products and pricing (base URLs), with their folders", async () => {
    suggestions = await h.data("suggest_sources", { source_id: "api" });
    const withFolder = suggestions.filter((s) => s.candidate_paths.length);
    expect(withFolder.map((s) => s.name).sort()).toEqual(["auth", "frontend", "pricing", "products"]);
    const by = Object.fromEntries(suggestions.map((s) => [s.name, s]));
    for (const n of ["frontend", "auth", "products", "pricing"]) expect(by[n]!.candidate_paths).toEqual([join(shop, n)]);
    expect(by.auth!.evidence).toContainEqual({ file: "src/server.js", line: 9, text: 'const AUTH_URL = process.env.AUTH_URL ?? "http://auth:4001";' });
    expect(by.frontend!.evidence).toContainEqual(expect.objectContaining({ file: "src/server.js", text: expect.stringContaining("http://frontend:8080") }));
  });

  it("never suggests a decoy, the api itself, or infrastructure", () => {
    const all = JSON.stringify(suggestions);
    expect(all).not.toMatch(/billing|notes/);
    for (const n of ["api", "amqp", "database", "localhost", "pg"]) expect(suggestions.map((s) => s.name)).not.toContain(n);
  });

  it("adds nothing by itself: the project still has only the api", async () => {
    expect((await h.data("list_sources")).map((s: { id: string }) => s.id)).toEqual(["api"]);
  });

  it("once added, the suggested folders are sources and are not suggested again", async () => {
    for (const s of suggestions.filter((x) => x.candidate_paths.length)) await h.data("add_source", { path: s.candidate_paths[0] });
    expect((await h.data("list_sources")).map((s: { id: string }) => s.id).sort()).toEqual(["api", "auth", "frontend", "pricing", "products"]);
    const again = await h.data("suggest_sources", { source_id: "api" });
    expect(again.filter((s: { candidate_paths: string[] }) => s.candidate_paths.length)).toEqual([]);
  });

  it("never touched inside a decoy, and listed only the shop's folder", () => {
    const inside = touched.filter((p) => DECOYS.some((d) => resolve(p).startsWith(join(disk, d)) || resolve(p).startsWith(join(shop, d))));
    expect(inside).toEqual([]);
    // The folder above the shop (where the outer decoys sit) is never listed either.
    expect(touched.filter((p) => resolve(p) === disk)).toEqual([]);
    expect(touched.some((p) => resolve(p) === shop)).toBe(true);
  });

  it("never wrote to a source", () => {
    expect(git(join(shop, "api"), "status", "--porcelain")).toBe("");
    expect(walk(disk).filter((e) => e.path.split("/").pop()!.startsWith(".spatial")).map((e) => e.path)).toEqual([]);
  });
});
