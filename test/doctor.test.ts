import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkEntry, doctor } from "../src/core/doctor.js";

// A tiny MCP server on stdio: answers initialize and tools/list (or crashes, for FAKE_MODE=crash).
const FAKE = `
if (process.env.FAKE_MODE === "crash") { console.error("Error: Cannot find module '/gone/index.js'"); process.exit(1); }
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    if (m.method === "initialize") reply({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } });
    if (m.method === "tools/list") reply({ tools: [{ name: "a", inputSchema: { type: "object" } }, { name: "b", inputSchema: { type: "object" } }] });
  }
});
`;

let dir: string;
let fake: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "sv-doctor-"));
  fake = join(dir, "fake.js");
  await writeFile(fake, FAKE);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("spatial-views doctor", () => {
  it("starts the entry as written and lists its tools", async () => {
    expect(await checkEntry({ command: process.execPath, args: [fake] })).toEqual({ ok: true, tools: 2 });
  });

  it("a command that isn't there fails with the absolute-path fix", async () => {
    const r = await checkEntry({ command: "no-such-node-here", args: [] }, { platform: "linux" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/ENOENT/);
    expect(r.fix).toMatch(/absolute path/);
  });

  it("bare npx on Windows gets the cmd /c fix", async () => {
    const r = await checkEntry({ command: "npx.cmd", args: ["-y", "spatial-views"] }, { platform: "win32", timeoutMs: 2000 });
    expect(r.fix).toMatch(/"command": "cmd"/);
  });

  it("a server that exits says why, and one that never answers times out", async () => {
    const crash = await checkEntry({ command: process.execPath, args: [fake], env: { FAKE_MODE: "crash" } });
    expect(crash.error).toMatch(/exited with code 1: Error: Cannot find module/);
    const silent = await checkEntry({ command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] }, { timeoutMs: 300 });
    expect(silent.error).toMatch(/no answer/);
  });

  it("checks every spatial-views entry in the configs it finds, and fails when one fails or none is found", async () => {
    const home = join(dir, "home");
    await mkdir(join(home, ".cursor"), { recursive: true });
    await writeFile(
      join(home, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { "spatial-views": { command: process.execPath, args: [fake] }, other: { command: "x" } } }),
    );
    const good = await doctor({ ides: ["cursor", "claude", "windsurf"], home });
    expect(good.ok).toBe(true);
    expect(good.lines).toEqual([expect.stringMatching(/^OK +cursor spatial-views .*: 2 tools$/)]);
    await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { "spatial-views": { command: "no-such-node-here", args: [] } } }));
    const bad = await doctor({ ides: ["cursor", "claude"], home });
    expect(bad.ok).toBe(false);
    expect(bad.lines.join("\n")).toMatch(/FAIL +claude spatial-views[\s\S]*fix:/);
    expect((await doctor({ ides: ["windsurf"], home })).ok).toBe(false);
  });

  it("in WSL, checks Cursor's Windows-profile config and the WSL-side ~/.cursor/mcp.json", async () => {
    const home = join(dir, "wsl-home");
    const win = join(dir, "wsl-win");
    for (const base of [home, win]) {
      await mkdir(join(base, ".cursor"), { recursive: true });
      await writeFile(join(base, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { "spatial-views": { command: process.execPath, args: [fake] } } }));
    }
    const r = await doctor({ ides: ["cursor"], home, windowsHome: win, wsl: true });
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      expect.stringContaining(join(win, ".cursor", "mcp.json")),
      expect.stringContaining(join(home, ".cursor", "mcp.json")),
    ]);
  });
});
