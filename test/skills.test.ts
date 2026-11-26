import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectWsl, generated, init, readSkills, shellQuote, SKILL_NAMES, skillNames } from "../src/core/skills.js";
import { TOOL_NAMES } from "../src/mcp/server.js";

const skillsDir = join(__dirname, "..", "skills");

describe("the Skills", () => {
  it("are Claude Code skills with a name and a description", async () => {
    const skills = await readSkills(skillsDir);
    expect(skills.map((s) => s.name)).toEqual([...SKILL_NAMES]);
    for (const s of skills) expect(s.description.length).toBeGreaterThan(40);
  });

  it("only name MCP tools that exist", async () => {
    const params = new Set(["from_module", "in_view", "draft_views", "confirm_view", "last_audit_sha", "candidate_paths"]);
    // check-ui uses Microsoft's Playwright MCP, which the user adds themselves.
    const playwright = new Set(["browser_navigate", "browser_resize", "browser_take_screenshot", "browser_snapshot", "browser_emulate_media"]);
    for (const s of await readSkills(skillsDir)) {
      const named = [...s.body.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!).filter((n) => /^[a-z]+_[a-z_]+$/.test(n) && !params.has(n) && !playwright.has(n));
      for (const n of named) expect(TOOL_NAMES as readonly string[], `${s.name} names ${n}`).toContain(n);
    }
  });

  it("the audit Skills follow PRD §9.2", async () => {
    const by = Object.fromEntries((await readSkills(skillsDir)).map((s) => [s.name, s.body]));
    const pre = by["pre-audit"]!;
    for (const t of ["`list_projects`", "`create_project`", "`add_source`", "`scan_source`", "System Overview", "Repo View", "sequence", "`pin`", "`set_lanes`", "`assign_lane`", "onboarding", "`create_gap`", "draft: true", "`record_audit`", "c:\\git\\api", "pre-audit XYZ c:\\git\\1", "`suggest_sources`", "candidate_paths", "ask once", "without a yes"])
      expect(pre, `pre-audit: ${t}`).toContain(t);
    const upd = by["update-state"]!;
    for (const t of ["last_audit_sha", "mtime", "`scan_source`", "file pointers", "state: \"done\"", "draft: true", "changes-", "`record_audit`"])
      expect(upd, `update-state: ${t}`).toContain(t);
    const post = by["post-audit"]!;
    for (const t of ["requirement", "evidence", "**missing**", "audit-report", "coverage", "System Overview", "`create_gap`", "`record_audit`"])
      expect(post.toLowerCase(), `post-audit: ${t}`).toContain(t.toLowerCase());
  });

  it("every Skill starts with list_projects, then use_project, before any other tool", async () => {
    for (const s of await readSkills(skillsDir)) {
      const tools = [...s.body.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1]!).filter((n) => (TOOL_NAMES as readonly string[]).includes(n));
      expect(tools.slice(0, 2), s.name).toEqual(["list_projects", "use_project"]);
    }
  });

  it("every Skill and rule says to stop, not to write an MCP client, when the tools are missing", async () => {
    const files = [
      ...SKILL_NAMES.map((n) => `claude/${n}/SKILL.md`),
      ...skillNames(false).map((n) => `cursor/${n}.mdc`),
      "windsurf/spatial-views.md",
    ];
    for (const f of files) {
      const body = await readFile(join(skillsDir, f), "utf8");
      const at = body.indexOf("If the spatial-views MCP tools are not available, stop");
      expect(at, `${f} has no no-tools note`).toBeGreaterThan(0);
      expect(at, `${f}: the note is not near the top`).toBeLessThan(1200);
      expect(body).toContain("Do not write your own MCP client or call the CLI directly.");
    }
  });

  it("the Cursor rules and the Windsurf file match skills/claude (run `npm run skills` after a change)", async () => {
    for (const [rel, body] of Object.entries(generated(await readSkills(skillsDir, false))))
      expect((await readFile(join(skillsDir, rel), "utf8")).replace(/\r\n/g, "\n"), `skills/${rel} is stale`).toBe(body);
  });
});

describe("spatial-views init", () => {
  let root: string;
  beforeEach(async () => (root = await mkdtemp(join(tmpdir(), "sv-init-"))));
  afterEach(() => rm(root, { recursive: true, force: true }));

  const launch = ["npx", "-y", "spatial-views"];
  const all = { cursor: true, claude: true, windsurf: true };

  it("writes the skills, rules and MCP config, keeping other servers", async () => {
    await mkdir(join(root, ".cursor"), { recursive: true });
    await writeFile(join(root, ".cursor/mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    const log = await init({ root, skillsDir, launch, targets: all });
    expect(log.some((l) => l.includes("mcp_config.json"))).toBe(true);
    const cursor = JSON.parse(await readFile(join(root, ".cursor/mcp.json"), "utf8"));
    expect(cursor.mcpServers).toEqual({
      other: { command: "x" },
      "spatial-views": { command: "npx", args: ["-y", "spatial-views", "mcp", "--dir", "${workspaceFolder}"] },
    });
    const claude = JSON.parse(await readFile(join(root, ".mcp.json"), "utf8"));
    expect(claude.mcpServers["spatial-views"]).toEqual({ command: "npx", args: ["-y", "spatial-views", "mcp"] });
    for (const n of SKILL_NAMES) {
      expect(await readFile(join(root, `.claude/skills/${n}/SKILL.md`), "utf8")).toContain(`name: ${n}`);
      expect(await readFile(join(root, `.cursor/rules/${n}.mdc`), "utf8")).toContain("alwaysApply: false");
    }
    expect(await readFile(join(root, ".windsurf/rules/spatial-views.md"), "utf8")).toMatch(/^---\ntrigger: model_decision\n/);
  });

  it("keeps files that are there unless --force, and only does the targets asked for", async () => {
    await mkdir(join(root, ".cursor/rules"), { recursive: true });
    await writeFile(join(root, ".cursor/rules/build-gap.mdc"), "mine");
    await init({ root, skillsDir, launch, targets: { cursor: true, claude: false, windsurf: false } });
    expect(await readFile(join(root, ".cursor/rules/build-gap.mdc"), "utf8")).toBe("mine");
    await expect(readFile(join(root, ".mcp.json"), "utf8")).rejects.toThrow();
    await init({ root, skillsDir, launch, targets: { cursor: true, claude: false, windsurf: false }, force: true });
    expect(await readFile(join(root, ".cursor/rules/build-gap.mdc"), "utf8")).not.toBe("mine");
  });

  it("writes the WSL form of .cursor/mcp.json when in WSL, with the path shell-quoted", async () => {
    const dir = join(root, "it's a repo");
    await mkdir(dir, { recursive: true });
    const log = await init({ root: dir, skillsDir, launch, targets: { cursor: true, claude: false, windsurf: false }, wsl: true });
    const cursor = JSON.parse(await readFile(join(dir, ".cursor/mcp.json"), "utf8"));
    expect(cursor.mcpServers["spatial-views"]).toEqual({
      command: "wsl",
      args: ["bash", "-lc", `npx -y spatial-views mcp --dir '${dir.replace(/'/g, "'\\''")}'`],
    });
    expect(log.filter((l) => l.includes("WSL"))).toHaveLength(1);
  });

  it("writes the plain form when not in WSL", async () => {
    const log = await init({ root, skillsDir, launch, targets: { cursor: true, claude: false, windsurf: false }, wsl: false });
    const cursor = JSON.parse(await readFile(join(root, ".cursor/mcp.json"), "utf8"));
    expect(cursor.mcpServers["spatial-views"]).toEqual({ command: "npx", args: ["-y", "spatial-views", "mcp", "--dir", "${workspaceFolder}"] });
    expect(log.some((l) => l.includes("WSL"))).toBe(false);
  });
});

describe("WSL", () => {
  it("is found from WSL_DISTRO_NAME or a Microsoft /proc/version", () => {
    expect(detectWsl({ WSL_DISTRO_NAME: "Ubuntu" }, "")).toBe(true);
    expect(detectWsl({}, "Linux version 6.6.87.2-microsoft-standard-WSL2")).toBe(true);
    expect(detectWsl({}, "Linux version 6.8.0-45-generic (buildd@lcy02)")).toBe(false);
  });

  it("shell-quotes only what needs it", () => {
    expect(shellQuote("/home/tony/repo")).toBe("/home/tony/repo");
    expect(shellQuote("/home/tony/my repo")).toBe("'/home/tony/my repo'");
    expect(shellQuote("/a/it's")).toBe("'/a/it'\\''s'");
    expect(shellQuote("$(rm -rf ~)")).toBe("'$(rm -rf ~)'");
  });
});
