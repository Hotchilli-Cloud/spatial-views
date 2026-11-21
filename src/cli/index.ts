#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/server.js";
import { createApiHandler } from "../core/api.js";
import { Spatial } from "../core/storage.js";
import { ViewWatcher } from "../core/watch.js";
import { VERSION } from "../core/version.js";
import { jsonSchemas } from "../core/schema.js";
import { detectWsl, init, writeGenerated } from "../core/skills.js";
import { ProjectStore } from "../core/project.js";

const HELP = `spatial-views ${VERSION}

Usage:
  npx spatial-views            open the canvas on http://127.0.0.1:4317 for the current repo
  npx spatial-views mcp        run the MCP server on stdio (for Cursor, Claude Code, Windsurf)
  npx spatial-views new <name> create a project folder <name>/ with .spatial/project.json; then add
                               its sources (repos, docs, diagrams) with the pre-audit Skill
  npx spatial-views init       add the Skills and MCP config for Cursor, Claude Code and Windsurf
                               to this repo (--cursor / --claude / --windsurf for one; --force)
  npx spatial-views schema     write the JSON Schemas for .spatial/ files to ./schema

Options:
  --port <n>                   canvas port (default 4317)
  --dir <path>                 the repo to open (default: the current directory)
  --help, --version`;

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

async function runMcp(root: string): Promise<void> {
  await createServer({ root }).connect(new StdioServerTransport());
}

function runApp(port: number, root: string): void {
  const appDir = fileURLToPath(new URL("../app/", import.meta.url));
  const api = createApiHandler(new Spatial(root), ViewWatcher.forRepo(root));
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
    console.log(`Spatial Views on http://127.0.0.1:${port} (repo: ${root})`);
  });
}

const args = process.argv.slice(2);
const dirAt = args.indexOf("--dir");
const root = resolve(dirAt >= 0 && args[dirAt + 1] ? args[dirAt + 1]! : process.cwd());
if (args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
} else if (args.includes("--version")) {
  console.log(VERSION);
} else if (args[0] === "init") {
  const pick = ["--cursor", "--claude", "--windsurf"].filter((f) => args.includes(f));
  const all = pick.length === 0;
  const self = fileURLToPath(import.meta.url);
  // Run through npx: write npx into the config. Run from a clone: write this file's path.
  const launch = /[\\/](_npx|node_modules)[\\/]/.test(self) ? ["npx", "-y", "spatial-views"] : ["node", self];
  const log = await init({
    root,
    skillsDir: fileURLToPath(new URL("../../skills/", import.meta.url)),
    launch,
    targets: { cursor: all || pick.includes("--cursor"), claude: all || pick.includes("--claude"), windsurf: all || pick.includes("--windsurf") },
    force: args.includes("--force"),
    wsl: detectWsl(),
  });
  console.log(log.join("\n"));
} else if (args[0] === "new") {
  const name = args[1];
  if (!name || name.startsWith("-")) {
    console.error("usage: npx spatial-views new <name>");
    process.exitCode = 1;
  } else {
    const dir = resolve(root, name);
    try {
      const p = await new ProjectStore(dir).create(basename(dir));
      console.log(`created project ${p.name} in ${dir}\nnext: cd ${name} && npx spatial-views init, then run pre-audit ${p.name} <paths>`);
    } catch (err) {
      console.error((err as Error).message);
      process.exitCode = 1;
    }
  }
} else if (args[0] === "skills") {
  // For this repo: rebuild skills/cursor and skills/windsurf from skills/claude.
  for (const f of await writeGenerated(fileURLToPath(new URL("../../skills/", import.meta.url)))) console.log(`wrote skills/${f}`);
} else if (args[0] === "schema") {
  const o = args.indexOf("--out");
  await writeSchemas(resolve(o >= 0 && args[o + 1] ? args[o + 1]! : "schema"));
} else if (args[0] === "mcp") {
  await runMcp(root);
} else {
  const i = args.indexOf("--port");
  const port = i >= 0 ? Number(args[i + 1]) : 4317;
  runApp(Number.isInteger(port) && port > 0 ? port : 4317, root);
}
