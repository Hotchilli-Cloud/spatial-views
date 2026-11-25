import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configPath, mcpEntry, setup, wslPath } from "../src/core/setup.js";
import { SKILL_NAMES } from "../src/core/skills.js";
import { createServer } from "../src/mcp/server.js";

const skillsDir = join(__dirname, "..", "skills");
const launch = ["npx", "-y", "spatial-views"];
const nativeLaunch = ["/usr/bin/node", "/home/me/sv/dist/cli/index.js"];
const read = async (f: string) => JSON.parse(await readFile(f, "utf8"));
let home: string;
let win: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sv-setup-home-"));
  win = await mkdtemp(join(tmpdir(), "sv-setup-win-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(win, { recursive: true, force: true });
});

describe("npx spatial-views setup", () => {
  it("adds one global entry per IDE (mcp --global), keeping what else is there, and the Claude Code Skills", async () => {
    await writeFile(join(home, ".claude.json"), JSON.stringify({ numStartups: 3, mcpServers: { other: { command: "x" } } }));
    await setup({ launch, ides: ["cursor", "claude", "windsurf"], home, skillsDir });
    const plain = { command: "npx", args: ["-y", "spatial-views", "mcp", "--global"] };
    expect((await read(join(home, ".cursor/mcp.json"))).mcpServers["spatial-views"]).toEqual(plain);
    expect((await read(join(home, ".codeium/windsurf/mcp_config.json"))).mcpServers["spatial-views"]).toEqual(plain);
    const claude = await read(join(home, ".claude.json"));
    expect(claude).toEqual({ numStartups: 3, mcpServers: { other: { command: "x" }, "spatial-views": plain } });
    expect((await readdir(join(home, ".claude/skills"))).sort()).toEqual([...SKILL_NAMES].sort());
    // Nothing per-repo: only the IDE config files and the Skills.
    expect((await readdir(home)).sort()).toEqual([".claude", ".claude.json", ".codeium", ".cursor"]);
  });

  it("in WSL, Cursor and Windsurf get an absolute-node entry (Remote mode) and spatial-views-win (wsl bash -lc); Claude Code stays plain", async () => {
    const log = await setup({ launch: nativeLaunch, ides: ["cursor", "claude", "windsurf"], home, windowsHome: win, wsl: true });
    const native = { command: "/usr/bin/node", args: ["/home/me/sv/dist/cli/index.js", "mcp", "--global"] };
    const viaWsl = { command: "wsl", args: ["bash", "-lc", "/usr/bin/node /home/me/sv/dist/cli/index.js mcp --global"] };
    for (const ide of ["cursor", "windsurf"] as const) {
      const servers = (await read(configPath(ide, win))).mcpServers;
      expect(servers["spatial-views"]).toEqual(native);
      expect(servers["spatial-views-win"]).toEqual(viaWsl);
    }
    const claude = (await read(configPath("claude", home))).mcpServers;
    expect(claude["spatial-views"]).toEqual(native);
    expect(claude["spatial-views-win"]).toBeUndefined();
    // Cursor in WSL Remote mode also reads the WSL-side ~/.cursor/mcp.json: the Linux form only.
    expect((await read(configPath("cursor", home))).mcpServers).toEqual({ "spatial-views": native });
    // Windsurf has no WSL-side copy.
    await expect(readFile(configPath("windsurf", home), "utf8")).rejects.toThrow();
    expect(log[0]).toMatch(/^WSL found/);
    // Twice: all three Cursor entries already set up, nothing rewritten.
    const again = await setup({ launch: nativeLaunch, ides: ["cursor"], home, windowsHome: win, wsl: true });
    expect(again.filter((l) => l.startsWith("ok "))).toHaveLength(3);
  });

  it("in WSL, replaces an old wsl-form spatial-views entry only with --force, and still adds spatial-views-win", async () => {
    const f = configPath("cursor", win);
    const old = { command: "wsl", args: ["bash", "-lc", "npx -y spatial-views mcp --global"] };
    await mkdir(join(win, ".cursor"), { recursive: true });
    await writeFile(f, JSON.stringify({ mcpServers: { "spatial-views": old } }));
    const log = await setup({ launch: nativeLaunch, ides: ["cursor"], home, windowsHome: win, wsl: true });
    expect(log.join("\n")).toMatch(/kept {5}spatial-views in/);
    expect((await read(f)).mcpServers).toEqual({ "spatial-views": old, "spatial-views-win": mcpEntry(nativeLaunch, true) });
    await setup({ launch: nativeLaunch, ides: ["cursor"], home, windowsHome: win, wsl: true, force: true });
    expect((await read(f)).mcpServers["spatial-views"].command).toBe("/usr/bin/node");
  });

  it("in WSL with no Windows profile found, says what to add by hand; only Cursor's WSL-side file is written", async () => {
    const log = await setup({ launch, ides: ["cursor", "windsurf"], home, windowsHome: null, wsl: true });
    expect(log.join("\n")).toMatch(/skipped  cursor: the Windows profile was not found .*SPATIAL_VIEWS_WIN_HOME/);
    expect(log.join("\n")).toMatch(/skipped  windsurf: the Windows profile was not found/);
    expect(await readdir(home)).toEqual([".cursor"]);
    expect(Object.keys((await read(configPath("cursor", home))).mcpServers)).toEqual(["spatial-views"]);
  });

  it("runs twice cleanly, keeps someone else's entry unless --force, and --dry-run writes nothing", async () => {
    await setup({ launch, ides: ["cursor"], home });
    expect((await setup({ launch, ides: ["cursor"], home }))[0]).toMatch(/^ok .*already set up/);
    const f = join(home, ".cursor/mcp.json");
    await writeFile(f, JSON.stringify({ mcpServers: { "spatial-views": { command: "node", args: ["old", "mcp", "--dir", "/r"] } } }));
    expect((await setup({ launch, ides: ["cursor"], home }))[0]).toMatch(/^kept/);
    expect((await read(f)).mcpServers["spatial-views"].command).toBe("node");
    const before = await readFile(f, "utf8");
    expect((await setup({ launch, ides: ["cursor"], home, force: true, dryRun: true }))[0]).toMatch(/^would replace/);
    expect(await readFile(f, "utf8")).toBe(before);
    await setup({ launch, ides: ["cursor"], home, force: true });
    expect((await read(f)).mcpServers["spatial-views"].args).toContain("--global");
  });

  it("leaves a config that is not valid JSON alone", async () => {
    await mkdir(join(home, ".cursor"));
    await writeFile(join(home, ".cursor/mcp.json"), "{ nope");
    expect((await setup({ launch, ides: ["cursor"], home }))[0]).toMatch(/^skipped .*not valid JSON/);
    expect(await readFile(join(home, ".cursor/mcp.json"), "utf8")).toBe("{ nope");
  });

  it("writes the entry's env (PATH for the npx form), and puts it in front of the command in the wsl form", async () => {
    const env = { PATH: "/home/me/.nvm/versions/node/v22/bin:/usr/bin:/bin" };
    const npxLaunch = ["/home/me/.nvm/versions/node/v22/bin/node", "/home/me/.nvm/versions/node/v22/lib/node_modules/npm/bin/npx-cli.js", "-y", "spatial-views"];
    await setup({ launch: npxLaunch, env, ides: ["cursor"], home, windowsHome: win, wsl: true });
    const servers = (await read(configPath("cursor", win))).mcpServers;
    expect(servers["spatial-views"]).toEqual({ command: npxLaunch[0], args: [...npxLaunch.slice(1), "mcp", "--global"], env });
    expect(servers["spatial-views-win"].args[2]).toBe(`PATH=${env.PATH} ${npxLaunch.join(" ")} mcp --global`);
  });

  it("on Windows, writes cmd /c npx (never bare npx) under %USERPROFILE%", async () => {
    await setup({ launch: ["cmd", "/c", "npx", "-y", "spatial-views"], ides: ["cursor", "claude"], home });
    const want = { command: "cmd", args: ["/c", "npx", "-y", "spatial-views", "mcp", "--global"] };
    expect((await read(join(home, ".cursor/mcp.json"))).mcpServers["spatial-views"]).toEqual(want);
    expect((await read(join(home, ".claude.json"))).mcpServers["spatial-views"]).toEqual(want);
  });

  it("maps Windows paths for WSL, and quotes a launch path with spaces", () => {
    expect(wslPath("C:\\Users\\Tony")).toBe("/mnt/c/Users/Tony");
    expect(wslPath("/home/x")).toBeNull();
    expect(mcpEntry(["node", "/home/me/my clone/dist/cli/index.js"], true).args[2]).toBe("node '/home/me/my clone/dist/cli/index.js' mcp --global");
  });
});

describe("the Skills as MCP prompts", () => {
  it("lists every Skill, and a prompt carries the Skill and the request", async () => {
    const [c, s] = InMemoryTransport.createLinkedPair();
    const h = await mkdtemp(join(tmpdir(), "sv-home-"));
    await createServer({ global: true, home: h }).connect(s);
    const client = new Client({ name: "t", version: "0" });
    await client.connect(c);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual([...SKILL_NAMES]);
    const p = await client.getPrompt({ name: "pre-audit", arguments: { args: "shop /src/api" } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("`list_projects`");
    expect(text.endsWith("Run: pre-audit shop /src/api")).toBe(true);
    await client.close();
    await rm(h, { recursive: true, force: true });
  });
});
