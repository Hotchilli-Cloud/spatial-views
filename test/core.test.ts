import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mermaidBlocks } from "../src/core/docs.js";
import { addFeature, addModule, connect, removeModule } from "../src/core/edit.js";
import { layout, parseFlowchart } from "../src/core/mermaid.js";
import { deltaOps, gapStateFor, taskProgress } from "../src/core/openspec.js";
import { repoPath } from "../src/core/paths.js";
import { GapSchema, jsonSchemas, PinsFileSchema, type View } from "../src/core/schema.js";
import { Spatial } from "../src/core/storage.js";
import { cdata } from "../src/core/xml.js";

const empty = (): View => ({ id: "v", name: "V", type: "sub-view", modules: [], connections: [] });

describe("JSON Schema", () => {
  it("the published schema/ files match the schema in code (run `npm run schema` after a change)", async () => {
    for (const [name, schema] of Object.entries(jsonSchemas())) {
      const file = JSON.parse(await readFile(join(__dirname, "..", "schema", `${name}.schema.json`), "utf8"));
      expect(file, `schema/${name}.schema.json is stale`).toEqual(schema);
    }
  });

  it("describes what is required", () => {
    const s = jsonSchemas() as Record<string, { required?: string[] }>;
    expect(s.view!.required).toEqual(["id", "name"]);
    expect(s.gap!.required).toEqual(["id", "title", "view_id"]);
  });
});

describe("stores", () => {
  it("Gaps and pins round-trip through .spatial/, and a pin is kept once", async () => {
    const root = await mkdtemp(join(tmpdir(), "sv-core-"));
    const sp = new Spatial(root);
    const gap = GapSchema.parse({ id: "g1", title: "G", view_id: "v" });
    await sp.gaps.save(gap);
    expect(await sp.gaps.all()).toEqual([{ ...gap, intent: "", module_ids: [], state: "open" }]);
    expect(await sp.pins.add({ path: "a.md", kind: "view", view_id: "v" })).toBe(true);
    expect(await sp.pins.add({ path: "a.md", kind: "view", view_id: "v" })).toBe(false);
    expect(await sp.pins.remove({ path: "a.md", kind: "view", view_id: "v" })).toBe(1);
    expect(PinsFileSchema.parse(JSON.parse(await readFile(sp.pins.file, "utf8")))).toEqual({ sources: [], pins: [] });
    await sp.gaps.remove("g1");
    expect(await sp.gaps.all()).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });

  it("repoPath keeps paths inside the repo, forward-slashed", () => {
    expect(repoPath("/r", "docs//a.md")).toBe("docs/a.md");
    expect(repoPath("/r", "/r/docs/a.md")).toBe("docs/a.md");
    expect(() => repoPath("/r", "/etc/passwd")).toThrow(/outside/);
    expect(() => repoPath("/r", "docs/../../x")).toThrow(/outside/);
  });
});

describe("drawing", () => {
  it("removing a module drops its connections and its place in Features", () => {
    let v = addModule(empty(), { name: "A" }).view;
    v = addModule(v, { name: "B" }).view;
    v = connect(v, "A", "B").view;
    v = addFeature(v, "Pair", ["a", "B"]).view;
    const out = removeModule(v, "a");
    expect(out.connections).toEqual([]);
    expect(out.features).toEqual([{ id: "pair", name: "Pair", module_ids: ["b"] }]);
    expect(v.modules).toHaveLength(2);
  });
});

describe("Mermaid", () => {
  it("reads node shapes, labels, chains, & groups and edge labels, and skips the rest", () => {
    const flow = parseFlowchart(
      [
        "graph TD",
        "  %% a comment",
        '  A["Web app"] --> B((Gateway)) --> C{Auth?}',
        "  C -- yes --> D[(Users DB)]",
        "  C -.->|no| E>Reject]",
        "  B & C --> F([Logs]):::warn",
        "  subgraph inner",
        "  G[[Worker]] ==> F",
        "  end",
        "  style A fill:#fff",
        "  click A callback",
      ].join("\n"),
    )!;
    expect(flow.direction).toBe("TB");
    expect(flow.nodes).toEqual([
      { id: "A", label: "Web app" },
      { id: "B", label: "Gateway" },
      { id: "C", label: "Auth?" },
      { id: "D", label: "Users DB" },
      { id: "E", label: "Reject" },
      { id: "F", label: "Logs" },
      { id: "G", label: "Worker" },
    ]);
    expect(flow.edges).toEqual([
      { from: "A", to: "B" },
      { from: "B", to: "C" },
      { from: "C", to: "D", label: "yes" },
      { from: "C", to: "E", label: "no" },
      { from: "B", to: "F" },
      { from: "C", to: "F" },
      { from: "G", to: "F" },
    ]);
    const pos = layout(flow);
    expect(pos.get("A")!.y).toBeLessThan(pos.get("B")!.y);
    expect(pos.get("B")!.y).toBeLessThan(pos.get("C")!.y);
  });

  it("is not fooled by sequence diagrams, and survives cycles", () => {
    expect(parseFlowchart("sequenceDiagram\n A->>B: hi")).toBeNull();
    const loop = parseFlowchart("flowchart LR\n a --> b --> a")!;
    expect(layout(loop).size).toBe(2);
  });

  it("finds ```mermaid blocks with the heading above them", () => {
    const md = "# T\n## Flow\n```mermaid\nflowchart LR\nA-->B\n```\n```js\nx\n```\n```mermaid\nsequenceDiagram\n```\n";
    expect(mermaidBlocks(md)).toEqual([
      { index: 1, code: "flowchart LR\nA-->B", title: "Flow", flowchart: true },
      { index: 2, code: "sequenceDiagram", title: "Flow", flowchart: false },
    ]);
  });
});

describe("OpenSpec", () => {
  it("maps change states to Gap states, and leaves cancelled alone", () => {
    expect(gapStateFor("proposed", "open")).toBe("open");
    expect(gapStateFor("applied", "open")).toBe("building");
    expect(gapStateFor("archived", "building")).toBe("done");
    expect(gapStateFor("archived", "cancelled")).toBe("cancelled");
    expect(gapStateFor("missing", "building")).toBe("building");
  });

  it("counts tasks and reads delta operations", () => {
    expect(taskProgress("- [x] a\n- [ ] b\n  - [X] c\ntext")).toEqual({ done: 2, total: 3 });
    expect(deltaOps("## ADDED Requirements\n### Requirement: x\n## REMOVED Requirements\n")).toEqual(["ADDED", "REMOVED"]);
  });
});

describe("XML", () => {
  it("keeps CDATA well formed", () => {
    expect(cdata("a]]>b")).toBe("<![CDATA[a]]]]><![CDATA[>b]]>");
  });
});
