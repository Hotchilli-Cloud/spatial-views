import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The real CLI, built into a temp folder, run as its own process: the exit code is the thing under test.
const repo = join(__dirname, "..");
let build: string;
let home: string;
let cli: string;

beforeAll(async () => {
  build = await mkdtemp(join(tmpdir(), "sv-cli-build-"));
  home = await mkdtemp(join(tmpdir(), "sv-cli-home-"));
  execFileSync(process.execPath, [join(repo, "node_modules/typescript/bin/tsc"), "-p", join(repo, "tsconfig.node.json"), "--outDir", join(build, "dist")]);
  await writeFile(join(build, "package.json"), JSON.stringify({ type: "module" }));
  await symlink(join(repo, "node_modules"), join(build, "node_modules"), "dir");
  await symlink(join(repo, "skills"), join(build, "skills"), "dir");
  cli = join(build, "dist/cli/index.js");
}, 180_000);
afterAll(async () => {
  await rm(build, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

/** Run the CLI in the temp HOME. `leakedChannel` sets NODE_CHANNEL_FD with fd 3 not open (a pm2 shell). */
function run(args: string[], leakedChannel: boolean, stdin = ""): Promise<{ code: number | null; signal: string | null; err: string }> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    SPATIAL_VIEWS_HOME: join(home, ".spatial-views"),
    SPATIAL_VIEWS_WIN_HOME: join(home, "win"), // in WSL, never ask cmd.exe or touch the real Windows profile
  };
  delete env.NODE_CHANNEL_FD;
  if (leakedChannel) env.NODE_CHANNEL_FD = "3";
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [cli, ...args], { env, cwd: home, stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    p.stdout.resume();
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("exit", (code, signal) => resolve({ code, signal, err }));
    p.stdin.end(stdin);
  });
}

describe("the CLI exits cleanly", () => {
  for (const leaked of [false, true]) {
    const how = leaked ? " (with a leaked NODE_CHANNEL_FD)" : "";
    it(`setup in a temp HOME exits 0${how}`, async () => {
      const r = await run(["setup", "--force"], leaked);
      expect(r, r.err).toMatchObject({ code: 0, signal: null });
      expect(await readdir(join(home, ".claude/skills"))).not.toHaveLength(0);
    }, 30_000);

    it(`mcp --global exits 0 when stdin closes${how}`, async () => {
      const r = await run(["mcp", "--global"], leaked);
      expect(r, r.err).toMatchObject({ code: 0, signal: null });
    }, 30_000);
  }
});

describe("unknown commands and a busy port", () => {
  it("an unknown command is an error (exit 2) that names the commands, not the canvas", async () => {
    const r = await run(["stup"], false);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/unknown command "stup"/);
    expect(r.err).toMatch(/setup, doctor/);
  }, 30_000);

  it("a port in use says so, and the port to try", async () => {
    const { createServer } = await import("node:net");
    const busy = createServer();
    await new Promise<void>((ok) => busy.listen(0, "127.0.0.1", ok));
    const port = (busy.address() as { port: number }).port;
    try {
      const r = await run(["--port", String(port)], false);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(new RegExp(`port ${port} is in use[\\s\\S]*--port ${port + 1}`));
    } finally {
      busy.close();
    }
  }, 30_000);
});
