import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkProperties, createDocType, createType, fillTemplate, findType, loadDocTypes, loadToolbox, loadTypes, parseDocType, parseType } from "../src/core/types.js";
import { harness, type Harness } from "./mcp-helpers.js";

const DEFAULTS = ["service", "frontend", "api", "database", "queue", "external", "auth"];
const DOC_DEFAULTS = ["prd", "sdd", "mdd", "feature", "adr", "runbook", "plain"];

describe("module types and the Toolbox (YAML)", () => {
  let data: string;
  beforeEach(async () => (data = await mkdtemp(join(tmpdir(), "sv-types-"))));
  afterEach(() => rm(data, { recursive: true, force: true }));

  it("ships good defaults: Service, Frontend, API, Database, Queue, External, Auth", async () => {
    const types = await loadTypes(null);
    expect(types.map((t) => t.id).sort()).toEqual([...DEFAULTS].sort());
    for (const t of types) {
      expect(t.icon, t.id).toMatch(/^[a-z][a-z-]*$/);
      expect(t.size.w).toBeGreaterThanOrEqual(120);
      expect(t.properties.length, t.id).toBeGreaterThan(0);
    }
    expect(findType(types, "Database")).toMatchObject({ icon: "database", color: "amber" });
  });

  it("the default Toolbox groups every default type once: Services, Data, Messaging, External, Docs", async () => {
    const tb = await loadToolbox(null);
    expect(tb.groups.map((g) => [g.name, g.icon])).toEqual([
      ["Services", "server"],
      ["Data", "database"],
      ["Messaging", "message-square"],
      ["External", "globe"],
      ["Docs", "file-text"],
    ]);
    expect(tb.groups.flatMap((g) => g.types.map((t) => t.id)).sort()).toEqual([...DEFAULTS].sort());
    expect(tb.groups.at(-1)!.docs.map((d) => d.name)).toEqual(["PRD", "SDD", "MDD", "Feature doc", "ADR", "Runbook", "Plain doc"]);
  });

  it("ships doc types with a lucide icon and a markdown template", async () => {
    const docs = await loadDocTypes(null);
    expect(docs.map((d) => d.id).sort()).toEqual([...DOC_DEFAULTS].sort());
    for (const d of docs) {
      expect(d.icon, d.id).toMatch(/^[a-z][a-z-]*$/);
      expect(d.template, d.id).toMatch(/^# \{\{title\}\}/);
    }
    expect(docs.find((d) => d.id === "adr")!.folder).toBe("docs/adr");
    expect(parseDocType("name: Note\n", "note")).toMatchObject({ id: "note", icon: "file-text", folder: "docs", title: "{{module}} {{type}}" });
    expect(() => parseDocType("name: X\nfolder: ../out\n", "x")).toThrow();
    expect(fillTemplate("# {{title}} for {{ module }} {{nope}}", { title: "T", module: "M" })).toBe("# T for M {{nope}}");
  });

  it("a project's doc types go in Docs unless toolbox.yaml puts them in a group", async () => {
    await createDocType(data, { name: "Threat model", icon: "shield-alert", template: "# {{title}}\n\n## Threats\n" });
    let tb = await loadToolbox(data);
    expect(tb.groups.find((g) => g.name === "Docs")!.docs.map((d) => d.id)).toContain("threat-model");
    await createDocType(data, { id: "threat-model", name: "Threat model", group: "Security" });
    tb = await loadToolbox(data);
    expect(tb.groups.find((g) => g.name === "Security")).toMatchObject({ icon: "shapes", docs: [expect.objectContaining({ id: "threat-model" })] });
    expect(tb.groups.find((g) => g.name === "Docs")!.docs.map((d) => d.id)).not.toContain("threat-model");
    // The project's toolbox.yaml was made from the default one, so its groups are all still there.
    expect(tb.groups.map((g) => g.name)).toEqual(["Services", "Data", "Messaging", "External", "Docs", "Security"]);
  });

  it("a project adds its own types and overrides a default by id; types in no group go under Custom", async () => {
    await mkdir(join(data, "types"), { recursive: true });
    await writeFile(join(data, "types", "cache.yaml"), "name: Cache\nicon: zap\ncolor: red\nproperties:\n  - { name: ttl, type: number, default: 60 }\n");
    await writeFile(join(data, "types", "database.yaml"), "name: Store\ncolor: teal\n");
    await writeFile(join(data, "types", "broken.yaml"), "name: [unclosed\n");
    const tb = await loadToolbox(data);
    expect(tb.types.find((t) => t.id === "database")).toMatchObject({ name: "Store", color: "teal", icon: "box" });
    expect(tb.groups.find((g) => g.name === "Custom")).toMatchObject({ icon: "shapes", types: [expect.objectContaining({ id: "cache", name: "Cache" })] });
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
    expect(tb.groups.find((g) => g.name === "Data")!.types.map((x) => x.id)).toEqual(["database", "object-store"]);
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

  it("list_types has the doc types; create_doc makes a doc from its template and pins it to the module", async () => {
    h = await harness();
    const tb = await h.data("list_types");
    expect(tb.docs.map((d: { id: string }) => d.id)).toContain("prd");
    await h.call("add_module", { view: "high-level", name: "Payments", type: "service", layout: "keep" });

    const made = await h.data("create_doc", { type: "PRD", module: "Payments", view: "high-level" });
    expect(made).toMatchObject({ path: "docs/payments-prd.md", type: "prd", title: "Payments PRD", pin: { kind: "module", view_id: "high-level" } });
    const text = await readFile(join(h.spatial.root, "docs/payments-prd.md"), "utf8");
    expect(text).toMatch(/^# Payments PRD\n\n## Problem/);
    const pins = await h.data("list_pins", { module: "Payments" });
    expect(pins.map((p: { path: string }) => p.path)).toEqual(["docs/payments-prd.md"]);

    // Never overwritten: the second one gets -2. An ADR goes in docs/adr. A View alone gets a View pin.
    expect((await h.data("create_doc", { type: "prd", module: "Payments" })).path).toBe("docs/payments-prd-2.md");
    expect((await h.data("create_doc", { type: "adr", module: "Payments", title: "Use Stripe" })).path).toBe("docs/adr/use-stripe.md");
    expect((await h.data("create_doc", { type: "plain", view: "high-level" })).pin).toMatchObject({ kind: "view", view_id: "high-level" });
    expect((await h.call("create_doc", { type: "prd", path: "docs/payments-prd.md" })).isError).toBe(true);
    expect((await h.call("create_doc", { type: "nope" })).isError).toBe(true);

    // A project doc type, through create_type.
    await h.data("create_type", { kind: "doc", name: "Postmortem", template: "# {{title}}\n\nDate: {{date}}\n" });
    expect((await h.data("create_doc", { type: "postmortem", title: "Outage" })).path).toBe("docs/outage.md");
    expect((await h.call("create_type", { kind: "doc", name: "Bad", size: { w: 100, h: 40 } })).isError).toBe(true);
  });
});
