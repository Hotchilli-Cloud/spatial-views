#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/server.js";
import { createApiHandler } from "../core/api.js";
import { homeDir, Session } from "../core/home.js";
import { findWindowsHome, IDES, setup, type Ide } from "../core/setup.js";
import { FolderStore } from "../core/storage/folder.js";
import { ProjectEvents } from "../core/storage/events.js";
import { openStorage, readStorageConfig } from "../core/storage/config.js";
import { describeUrl, PostgresStore } from "../core/storage/postgres.js";
import { migrateStore } from "../core/storage/migrate.js";
import type { Storage } from "../core/storage/types.js";
import { VERSION } from "../core/version.js";
import { jsonSchemas } from "../core/schema.js";
import { detectWsl, init, writeGenerated } from "../core/skills.js";

const HELP = `spatial-views ${VERSION}

Usage:
  npx spatial-views setup      install once: add spatial-views to the global MCP config of Cursor,
                               Claude Code and Windsurf (the WSL form when in WSL), and the Skills
                               to ~/.claude/skills (--cursor / --claude / --windsurf for some;
                               --force replaces; --dry-run shows what it would write)
  npx spatial-views            open the canvas on http://127.0.0.1:4317: your projects, or the repo
                               in --dir (or here, when it has .spatial/)
  npx spatial-views mcp        run the MCP server on stdio. --global: no project until use_project
                               (what setup writes). Without it: the repo in --dir, or here
  npx spatial-views init       one repo as its own project: the Skills and MCP config in this repo
                               (--cursor / --claude / --windsurf for one; --force)
  npx spatial-views schema     write the JSON Schemas for the data files to ./schema
  npx spatial-views migrate --to postgres|folder
                               copy every project to the other store, then check counts and hashes;
                               the source is left as it was (--home <dir>: the folder side)

Options:
  --port <n>                   canvas port (default 4317)
  --dir <path>                 a single-repo project to open
  --help, --version

Projects live in ${homeDir()} (SPATIAL_VIEWS_HOME to move it), or in Postgres:
Settings → Storage, or SPATIAL_VIEWS_STORAGE=postgres and SPATIAL_VIEWS_DATABASE_URL.`;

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

/**
 * End the process on purpose, once stdout has drained. Letting Node exit on
 * its own (an empty event loop) aborts with a core dump when the shell has
 * leaked a parent's IPC channel (NODE_CHANNEL_FD, e.g. from pm2) whose fd is
 * not open here: Node adopts it at start-up and asserts when it tears it down.
 */
function exitNow(code = 0): void {
  process.stdout.write("", () => process.exit(code));
}

async function runMcp(root: string, global: boolean, storage: Storage): Promise<void> {
  const server = createServer({ session: new Session(global ? { storage } : { repo: root, storage }) });
  // The client closing stdin is the end of the session: close and exit 0.
  let closing = false;
  const end = () => {
    if (closing) return;
    closing = true;
    void server
      .close()
      .catch(() => {})
      .then(() => storage.close())
      .catch(() => {})
      .finally(() => exitNow(0));
  };
  process.stdin.once("end", end);
  process.stdin.once("close", end);
  await server.connect(new StdioServerTransport());
}

function runApp(port: number, session: Session, label: string, storage: Storage): void {
  const appDir = fileURLToPath(new URL("../app/", import.meta.url));
  const api = createApiHandler(session, (sp) => new ProjectEvents(sp.storage, sp.ref.project, sp.localDir, undefined, sp.dataDir), {
    home: homeDir(),
    running: storage.backend,
  });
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
  server.on("error", (err) => {
    console.error(`Spatial Views could not start on port ${port}: ${err.message}`);
    exitNow(1);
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
// Run through npx: write npx into the config. Run from a clone: write this file's path.
const launch = /[\\/](_npx|node_modules)[\\/]/.test(self) ? ["npx", "-y", "spatial-views"] : ["node", self];
// A leaked parent IPC channel (see exitNow) must not reach anything we start.
delete process.env.NODE_CHANNEL_FD;
delete process.env.NODE_CHANNEL_SERIALIZATION_MODE;

/** Run the command. "stay" means it serves (canvas, MCP) and ends itself; else exit when done. */
async function main(): Promise<"stay" | void> {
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
      wsl,
      windowsHome: wsl ? await findWindowsHome() : null,
      skillsDir: fileURLToPath(new URL("../../skills/", import.meta.url)),
      force: args.includes("--force"),
      dryRun: args.includes("--dry-run"),
    });
    console.log(log.join("\n"));
  } else if (args[0] === "skills") {
    // For this repo: rebuild skills/cursor and skills/windsurf from skills/claude.
    for (const f of await writeGenerated(fileURLToPath(new URL("../../skills/", import.meta.url)))) console.log(`wrote skills/${f}`);
  } else if (args[0] === "schema") {
    const o = args.indexOf("--out");
    await writeSchemas(resolve(o >= 0 && args[o + 1] ? args[o + 1]! : "schema"));
  } else if (args[0] === "mcp") {
    await runMcp(root, args.includes("--global"), await openStorage(homeDir()));
    return "stay";
  } else if (args[0] === "migrate") {
    await runMigrate();
  } else {
    const i = args.indexOf("--port");
    const port = i >= 0 ? Number(args[i + 1]) : 4317;
    // A repo given with --dir, or one here with .spatial/ (0.1.0, init), opens as its own project;
    // anywhere else the canvas starts on your projects.
    const repo = !args.includes("--global") && (dirGiven || (await stat(join(root, ".spatial")).catch(() => null))?.isDirectory());
    const storage = await openStorage(homeDir());
    const session = new Session(repo ? { repo: root, storage } : { storage });
    const where = storage instanceof PostgresStore ? `projects: Postgres ${storage.where}` : `projects: ${homeDir()}`;
    runApp(Number.isInteger(port) && port > 0 ? port : 4317, session, repo ? `repo: ${root}` : where, storage);
    return "stay";
  }
}

/** `migrate --to postgres|folder`: copy every project across, verify, never touch the source. */
async function runMigrate(): Promise<void> {
  const at = args.indexOf("--to");
  const to = at >= 0 ? args[at + 1] : undefined;
  if (to !== "postgres" && to !== "folder") throw new Error("say where to: migrate --to postgres, or migrate --to folder");
  const h = args.indexOf("--home");
  const home = h >= 0 && args[h + 1] ? resolve(args[h + 1]!) : homeDir();
  const cfg = await readStorageConfig(homeDir());
  const url = process.env.SPATIAL_VIEWS_DATABASE_URL?.trim() || cfg.url;
  if (!url) throw new Error("no database URL: set SPATIAL_VIEWS_DATABASE_URL, or save one in Settings → Storage");
  const pg = await PostgresStore.connect({ url });
  const folder = new FolderStore({ home });
  const [source, target] = to === "postgres" ? [folder, pg] : [pg, folder];
  const label = (s: Storage) => (s === pg ? `Postgres ${describeUrl(url)}` : home);
  try {
    console.log(`copying from ${label(source)} to ${label(target)}`);
    const report = await migrateStore(source, target, { by: "spatial-views migrate" });
    for (const p of report.projects) {
      const counts = p.kinds.filter((k) => k.count).map((k) => `${k.count} ${k.kind}`);
      console.log(`  ${p.slug}: ${counts.join(", ")}: counts and hashes match`);
    }
    console.log(
      report.projects.length
        ? `done: ${report.projects.length} project(s), ${report.total} objects; ${label(source)} is unchanged`
        : `nothing to copy: ${label(source)} has no projects`,
    );
    if (to === "postgres") console.log("to use it: Settings → Storage → Postgres, or SPATIAL_VIEWS_STORAGE=postgres");
  } finally {
    await pg.close();
  }
}

main().then(
  (r) => r !== "stay" && exitNow(Number(process.exitCode ?? 0)),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    exitNow(1);
  },
);
