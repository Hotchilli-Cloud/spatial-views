import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkProperties, createType, findType, loadToolbox, loadTypes, parseType } from "../src/core/types.js";
import { harness, type Harness } from "./mcp-helpers.js";

const DEFAULTS = ["users", "frontend", "gateway", "api", "service", "auth", "worker", "queue", "database", "external", "doc"];

describe("module types and the Toolbox (YAML)", () => {
  let data: string;
  beforeEach(async () => (data = await mkdtemp(join(tmpdir(), "sv-types-"))));
  afterEach(() => rm(data, { recursive: true, force: true }));

  it("ships good defaults: Service, Frontend, API, Database, Queue, External, Auth, Doc", async () => {
    const types = await loadTypes(null);
    expect(types.map((t) => t.id).sort()).toEqual([...DEFAULTS].sort());
    for (const t of types) {
      expect(t.icon, t.id).toMatch(/^[a-z][a-z-]*$/);
      expect(t.size.w).toBeGreaterThanOrEqual(120);
      expect(t.properties.length, t.id).toBeGreaterThan(0);
    }
    expect(findType(types, "Database")).toMatchObject({ icon: "database", color: "amber" });
  });

  it("each default type has its tier, top to bottom; externals go to the right", async () => {
    const types = await loadTypes(null);
    const tier = Object.fromEntries(types.map((t) => [t.id, t.tier]));
    expect(tier).toMatchObject({ users: 0, frontend: 1, gateway: 2, api: 3, service: 4, auth: 4, worker: 5, queue: 5, database: 6 });
    expect(findType(types, "external")).toMatchObject({ side: "right" });
    expect(findType(types, "external").tier).toBeUndefined();
    expect(() => parseType("name: X\ntier: 9\n", "x")).toThrow();
    expect(() => parseType("name: X\nside: left\n", "x")).toThrow();
  });

  it("the default Toolbox groups every default type once", async () => {
    const tb = await loadToolbox(null);
    expect(tb.groups.map((g) => g.name)).toEqual(["Architecture", "Data", "Around it"]);
    expect(tb.groups.flatMap((g) => g.types.map((t) => t.id)).sort()).toEqual([...DEFAULTS].sort());
  });

  it("a project adds its own types and overrides a default by id; types in no group go under Custom", async () => {
    await mkdir(join(data, "types"), { recursive: true });
    await writeFile(join(data, "types", "cache.yaml"), "name: Cache\nicon: zap\ncolor: red\nproperties:\n  - { name: ttl, type: number, default: 60 }\n");
    await writeFile(join(data, "types", "database.yaml"), "name: Store\ncolor: teal\n");
    await writeFile(join(data, "types", "broken.yaml"), "name: [unclosed\n");
    const tb = await loadToolbox(data);
    expect(tb.types.find((t) => t.id === "database")).toMatchObject({ name: "Store", color: "teal", icon: "box" });
    expect(tb.groups.at(-1)).toMatchObject({ name: "Custom", types: [expect.objectContaining({ id: "cache", name: "Cache" })] });
    expect(tb.types.some((t) => t.id === "broken")).toBe(false);
  });

  it("parses a type with defaults filled in", () => {
    expect(parseType("name: Thing\n", "thing")).toEqual({ id: "thing", name: "Thing", icon: "box", color: "slate", size: { w: 170, h: 48 }, properties: [] });
    expect(() => parseType("name: X\ncolor: gold\n", "x")).toThrow();
  });

  it("create_type writes types/<id>.yaml and puts it in a Toolbox group", async () => {
    const t = await createType(data, { name: "Object Store", icon: "archive", color: "cyan", group: "Data", properties: [{ name: "bucket", type: "string" }] });
    expect(t.id).toBe("object-store");
    expect(parse(await readFile(join(data, "types", "object-store.yaml"), "utf8"))).toMatchObject({ name: "Object Store", icon: "archive" });
    const tb = await loadToolbox(data);
    expect(tb.groups.find((g) => g.name === "Data")!.types.map((x) => x.id)).toEqual(["database", "queue", "object-store"]);
  });

  it("checks property values against the type", async () => {
    const db = findType(await loadTypes(null), "database");
    expect(checkProperties(db, { engine: "MySQL", managed: "false", note: 3 })).toEqual({ engine: "MySQL", managed: false, note: "3" });
    expect(() => checkProperties(db, { engine: "Oracle 7" })).toThrow(/one of/);
    expect(() => checkProperties(db, { managed: "maybe" })).toThrow(/true or false/);
  });
});

describe("types through MCP", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("list_types, create_type, and add_module / update_module with a type and properties", async () => {
    h = await harness();
    const tb = await h.data("list_types");
    expect(tb.types.map((t: { id: string }) => t.id)).toContain("database");
    const made = await h.data("create_type", { name: "Cache", icon: "zap", color: "red", group: "Data" });
    expect(made.id).toBe("cache");
    expect((await h.data("list_types")).groups.find((g: { name: string }) => g.name === "Data").types.map((t: { id: string }) => t.id)).toContain("cache");

    await h.call("add_module", { view: "high-level", name: "Orders DB", type: "Database", properties: { engine: "MySQL" }, layout: "keep" });
    let m = (await h.spatial.views.get("high-level")).modules.find((x) => x.name === "Orders DB")!;
    expect(m).toMatchObject({ type: "database", properties: { engine: "MySQL" } });
    expect((await h.call("add_module", { view: "high-level", name: "X", type: "nope" })).isError).toBe(true);
    expect((await h.call("add_module", { view: "high-level", name: "Y", type: "database", properties: { engine: "Oracle 7" } })).isError).toBe(true);

    await h.call("update_module", { module: "Orders DB", properties: { managed: false } });
    m = (await h.spatial.views.get("high-level")).modules.find((x) => x.name === "Orders DB")!;
    expect(m.properties).toEqual({ engine: "MySQL", managed: false });
    await h.call("update_module", { module: "Orders DB", type: "cache" });
    expect((await h.spatial.views.get("high-level")).modules.find((x) => x.name === "Orders DB")!.type).toBe("cache");
    expect((await h.call("get_view", { view: "high-level" })).text).toContain('Type="cache"');
  });
});
