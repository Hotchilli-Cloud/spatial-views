import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalStore } from "../src/core/approvals.js";
import { experimental, flags } from "../src/core/flags.js";
import { readSkills, skillNames, skillText } from "../src/core/skills.js";
import { createServer, EXPERIMENTAL_TOOLS, TOOL_NAMES, toolNames } from "../src/mcp/server.js";
import { harness, type Harness } from "./mcp-helpers.js";

// Direction, 22 Nov 2026: lanes, Gaps, Features and the work split are behind SPATIAL_VIEWS_EXPERIMENTAL=1, off by default.

const skillsDir = join(__dirname, "..", "skills");
const OFF = {} as NodeJS.ProcessEnv;

describe("the experimental flag", () => {
  it("is off unless SPATIAL_VIEWS_EXPERIMENTAL=1", () => {
    expect(experimental(OFF)).toBe(false);
    expect(experimental({ SPATIAL_VIEWS_EXPERIMENTAL: "0" })).toBe(false);
    expect(experimental({ SPATIAL_VIEWS_EXPERIMENTAL: "1" })).toBe(true);
    expect(flags(OFF)).toEqual({ experimental: false });
  });

  it("without it, the Gap and lane tools are not served", async () => {
    expect(toolNames(false)).toEqual(TOOL_NAMES.filter((t) => !EXPERIMENTAL_TOOLS.includes(t)));
    for (const t of ["create_gap", "list_gaps", "update_gap", "get_context", "set_lanes", "assign_lane"]) expect(toolNames(false)).not.toContain(t);
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createServer({ global: true, experimental: false }).connect(s);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(c);
    const served = (await client.listTools()).tools.map((t) => t.name);
    expect(served.sort()).toEqual(toolNames(false).sort());
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    expect(prompts).toEqual(skillNames(false));
    expect(prompts).not.toContain("gap-from-view");
    await client.close();
  });

  it("without it, the Skills have no Gap Skills, no work split and no drift Gaps, and their steps run 1, 2, 3", async () => {
    expect(skillNames(false)).toEqual(["draw-system", "pre-audit", "update-state", "post-audit"]);
    const off = Object.fromEntries((await readSkills(skillsDir, false)).map((s) => [s.name, s]));
    for (const s of Object.values(off)) {
      for (const t of ["set_lanes", "assign_lane", "create_gap", "update_gap", "list_gaps", "<!--", "description_experimental"])
        expect(s.body, `${s.name}: ${t}`).not.toContain(t);
      expect(s.description.toLowerCase(), s.name).not.toMatch(/lane|gap/);
      // Each "## Steps" list is numbered with no holes.
      const steps = s.body.split("## Steps")[1]!.split("\n## ")[0]!;
      const nums = [...steps.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
      expect(nums, s.name).toEqual(nums.map((_, i) => i + 1));
    }
    // pre-audit draws the System Overview, the Sub Views, and pins the docs: nothing else.
    const pre = off["pre-audit"]!.body;
    for (const t of ["`update_module`", "`create_view`", "Sub View", "`pin`", "`record_audit`", "`list_types`"]) expect(pre, t).toContain(t);
    for (const t of ["save_report", "suggest_sources", "add_message", "onboarding", "kind: \"sequence\""]) expect(pre, t).not.toContain(t);
    // With the flag, the full Skills come back as written.
    const on = Object.fromEntries((await readSkills(skillsDir, true)).map((s) => [s.name, s]));
    expect(pre).toContain("No swim lanes, no sequence Views");
    expect(on["pre-audit"]!.body).toContain("`set_lanes`");
    // Direction, 22 Nov 2026: lanes and sequence Views only when the person asks, even with the flag.
    expect(on["pre-audit"]!.body).toContain("Work split, only when the person asks for it.");
    expect(on["pre-audit"]!.body).toContain("Sequence Views only when the person asks");
    expect(on["pre-audit"]!.description).toContain("swim lanes");
    expect(on["post-audit"]!.body).toContain("`create_gap`");
    expect(on["pre-audit"]!.body).toContain("`suggest_sources`");
  });

  it("keeps a plain Skill as it is", () => {
    const md = "---\nname: x\ndescription: y\n---\n\n## Steps\n1. a\n2. b\n";
    expect(skillText(md, false)).toBe(md);
    expect(skillText(md, true)).toBe(md);
  });

  it("the canvas reads it from GET /api/flags", async () => {
    const h = await harness();
    try {
      const { createApiHandler } = await import("../src/core/api.js");
      const handle = createApiHandler(h.spatial);
      let body = "";
      const res = { writeHead: () => res, end: (b: string) => (body = b) } as never;
      expect(await handle({ url: "/api/flags", method: "GET", headers: { host: "127.0.0.1" } } as never, res)).toBe(true);
      expect(JSON.parse(body)).toEqual({ experimental: true }); // vitest.config.ts turns it on for the suite
    } finally {
      await h.close();
    }
  });
});

describe("an audit that changed nothing makes no Approval", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("a report alone is written straight to reports/, with no Approval", async () => {
    h = await harness({ approvals: true, experimental: false });
    const r = await h.call("save_report", { name: "audit-report", markdown: "# Audit\n\nNothing changed." });
    expect(r.isError).toBe(false);
    expect(r.text).not.toContain("pending in Approvals");
    expect(await new ApprovalStore(h.spatial.dataDir).list()).toEqual([]);
    expect(await readFile(join(h.spatial.dataDir, "reports", "audit-report.md"), "utf8")).toContain("Nothing changed.");
    expect((await h.data("list_approvals", {})).length).toBe(0);
  });

  it("after real changes, the changes wait in an Approval; the new report goes straight to reports/", async () => {
    h = await harness({ approvals: true, experimental: false });
    await h.call("add_module", { view: "High Level", name: "Queue" });
    const r = await h.call("save_report", { name: "changes-2026-11-22", markdown: "# Changes\n" });
    expect(r.isError).toBe(false);
    expect(await readFile(join(h.spatial.dataDir, "reports", "changes-2026-11-22.md"), "utf8")).toContain("# Changes");
    // The View's change waits, and so does the report's pin on that approved View (one draft each).
    const list = await new ApprovalStore(h.spatial.dataDir).list();
    expect(list.map((p) => p.changes.map((c) => c.target)).flat().sort()).toEqual(["pins", "view"]);
  });
});
