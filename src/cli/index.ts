#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/server.js";
import { createApiHandler } from "../core/api.js";
import { homeDir, Session } from "../core/home.js";
import { homedir } from "node:os";
import { doctor } from "../core/doctor.js";
import { resolveLaunch } from "../core/launch.js";
import { findWindowsHome, IDES, setup, type Ide } from "../core/setup.js";
import { ViewWatcher } from "../core/watch.js";
import { VERSION } from "../core/version.js";
import { jsonSchemas } from "../core/schema.js";
import { detectWsl, init, writeGenerated } from "../core/skills.js";

const HELP = `spatial-views ${VERSION}

Usage:
  npx spatial-views setup      install once: add spatial-views to the global MCP config of Cursor,
                               Claude Code and Windsurf (the WSL form when in WSL), and the Skills
                               to ~/.claude/skills (--cursor / --claude / --windsurf for some;
                               --force replaces; --dry-run shows what it would write)
  npx spatial-views doctor     start each spatial-views entry in the IDE configs exactly as written,
                               run MCP initialize and tools/list, and print OK or the fix.
                               Exits non-zero on any failure (--timeout <seconds>, default 60)
  npx spatial-views            open the canvas on http://127.0.0.1:4317: your projects, or the repo
                               in --dir (or here, when it has .spatial/)
  npx spatial-views mcp        run the MCP server on stdio. --global: no project until use_project
                               (what setup writes). Without it: the repo in --dir, or here
  npx spatial-views init       one repo as its own project: the Skills and MCP config in this repo
                               (--cursor / --claude / --windsurf for one; --force)
  npx spatial-views schema     write the JSON Schemas for the data files to ./schema

Options:
  --port <n>                   canvas port (default 4317)
  --dir <path>                 a single-repo project to open
  --help, --version

Projects live in ${homeDir()} (SPATIAL_VIEWS_HOME to move it).`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

async function writeSchemas(outDir: string): Promise<void> {
  await mkdir(outDir, { recursive: true });
  for (const [name, schema] of Object.entries(jsonSchemas())) {
    const file = join(outDir, `${name}.schema.json`);
    await writeFile(file, JSON.stringify(schema, null, 2) + "\n", "utf8");
    console.log(`wrote ${file}`);
  }
}

async function runMcp(root: string, global: boolean): Promise<void> {
  await createServer(global ? { global: true } : { root }).connect(new StdioServerTransport());
}

function runApp(port: number, session: Session, label: string): void {
  const appDir = fileURLToPath(new URL("../app/", import.meta.url));
  const api = createApiHandler(session, (sp) => ViewWatcher.forData(sp.dataDir, sp.localDir));
  const server = createHttpServer(async (req, res) => {
    if (await api(req, res)) return;
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    const file = normalize(join(appDir, urlPath === "/" ? "index.html" : urlPath));
    if (!file.startsWith(appDir.endsWith(sep) ? appDir : appDir + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Spatial Views on http://127.0.0.1:${port} (${label})`);
  });
}

const args = process.argv.slice(2);
const dirAt = args.indexOf("--dir");
const dirGiven = dirAt >= 0 && !!args[dirAt + 1];
const root = resolve(dirGiven ? args[dirAt + 1]! : process.cwd());
const self = fileURLToPath(import.meta.url);
// What an IDE runs, absolute: cmd /c npx on Windows, else node plus this file or npx-cli.js.
const resolved = resolveLaunch({ platform: process.platform, execPath: process.execPath, cli: self });
const launch = resolved.argv;
if (args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
} else if (args.includes("--version")) {
  console.log(VERSION);
} else if (args[0] === "init") {
  const pick = ["--cursor", "--claude", "--windsurf"].filter((f) => args.includes(f));
  const all = pick.length === 0;
  const log = await init({
    root,
    skillsDir: fileURLToPath(new URL("../../skills/", import.meta.url)),
    launch,
    targets: { cursor: all || pick.includes("--cursor"), claude: all || pick.includes("--claude"), windsurf: all || pick.includes("--windsurf") },
    force: args.includes("--force"),
    wsl: detectWsl(),
  });
  console.log(log.join("\n"));
} else if (args[0] === "setup") {
  const pick = IDES.filter((i) => args.includes(`--${i}`));
  const wsl = detectWsl();
  const log = await setup({
    launch,
    ides: pick.length ? pick : (IDES as Ide[]),
    env: resolved.env,
    wsl,
    windowsHome: wsl ? await findWindowsHome() : null,
    skillsDir: fileURLToPath(new URL("../../skills/", import.meta.url)),
    force: args.includes("--force"),
    dryRun: args.includes("--dry-run"),
  });
  console.log(log.join("\n"));
} else if (args[0] === "doctor") {
  const pick = IDES.filter((i) => args.includes(`--${i}`));
  const wsl = detectWsl();
  const t = args.indexOf("--timeout");
  const secs = t >= 0 ? Number(args[t + 1]) : 60;
  const r = await doctor({
    ides: pick.length ? pick : IDES,
    home: homedir(),
    wsl,
    windowsHome: wsl ? await findWindowsHome() : null,
    timeoutMs: (Number.isFinite(secs) && secs > 0 ? secs : 60) * 1000,
  });
  console.log(r.lines.join("\n"));
  process.exitCode = r.ok ? 0 : 1;
} else if (args[0] === "skills") {
  // For this repo: rebuild skills/cursor and skills/windsurf from skills/claude.
  for (const f of await writeGenerated(fileURLToPath(new URL("../../skills/", import.meta.url)))) console.log(`wrote skills/${f}`);
} else if (args[0] === "schema") {
  const o = args.indexOf("--out");
  await writeSchemas(resolve(o >= 0 && args[o + 1] ? args[o + 1]! : "schema"));
} else if (args[0] === "mcp") {
  await runMcp(root, args.includes("--global"));
} else {
  const i = args.indexOf("--port");
  const port = i >= 0 ? Number(args[i + 1]) : 4317;
  // A repo given with --dir, or one here with .spatial/ (0.1.0, init), opens as its own project;
  // anywhere else the canvas starts on your projects.
  const repo = !args.includes("--global") && (dirGiven || (await stat(join(root, ".spatial")).catch(() => null))?.isDirectory());
  const session = new Session(repo ? { repo: root } : {});
  runApp(Number.isInteger(port) && port > 0 ? port : 4317, session, repo ? `repo: ${root}` : `projects: ${homeDir()}`);
}
