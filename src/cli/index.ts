#!/usr/bin/env node
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/server.js";
import { createApiHandler } from "../core/api.js";
import { homeDir, prepareHome, Session } from "../core/home.js";
import { homedir } from "node:os";
import { doctor } from "../core/doctor.js";
import { portError, resolveLaunch } from "../core/launch.js";
import { findWindowsHome, IDES, setup, type Ide } from "../core/setup.js";
import { FolderStore } from "../core/storage/folder.js";
import { ProjectEvents } from "../core/storage/events.js";
import { openStorage, readStorageConfig } from "../core/storage/config.js";
import { describeUrl, PostgresStore } from "../core/storage/postgres.js";
import { migrateStore } from "../core/storage/migrate.js";
import type { Storage } from "../core/storage/types.js";
import { VERSION } from "../core/version.js";
import { jsonSchemas } from "../core/schema.js";
import { checkToolboxFiles, formatError, loadToolbox, newToolboxFile, projectToolboxDir, userToolboxDir } from "../core/types.js";
import { UserError } from "../core/errors.js";
import { detectWsl, init, writeGenerated } from "../core/skills.js";
import { runDemo } from "../demo/run.js";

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
  npx spatial-views schema     write the JSON Schemas (data files, toolbox and type YAML) to ./schema
                               (--out <dir>)
  npx spatial-views toolbox new <name>
                               scaffold toolboxes/<name>.yaml: in this repo's .spatial/ (else your
                               home folder); --user for ~/SpatialViews/toolboxes, --out <dir> for any
  npx spatial-views toolbox check [file...]
                               check toolbox YAML (default: this project's and your own); errors
                               name the file and line
  npx spatial-views toolbox list
                               the toolboxes in load order: built-in, user, project
  npx spatial-views demo       the scripted demo, for recording: a throwaway home, the canvas and a
                               1920x1080 browser window; space for each step (--auto [--delay <ms>]
                               runs on a timer; --step <n> starts at step n). Needs Playwright's
                               Chromium: npx playwright install chromium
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

/** The flag's value (`--out x`), or undefined. */
const flag = (a: string[], name: string) => {
  const i = a.indexOf(name);
  return i >= 0 && a[i + 1] && !a[i + 1]!.startsWith("--") ? a[i + 1] : undefined;
};

/** spatial-views toolbox new | check | list. The repo here (or --dir) is the project when it has .spatial/. */
async function runToolbox(a: string[]): Promise<number> {
  const repoData = join(root, ".spatial");
  const hasRepo = !!(await stat(repoData).catch(() => null))?.isDirectory();
  const project = hasRepo ? repoData : null;
  try {
    if (a[0] === "new") {
      const name = a.slice(1).find((x, i, all) => !x.startsWith("--") && !["--out", "--dir"].includes(all[i - 1] ?? ""));
      if (!name) throw new UserError("usage: spatial-views toolbox new <name> [--user | --out <dir>]");
      const out = flag(a, "--out");
      const dir = out ? resolve(out) : a.includes("--user") || !project ? userToolboxDir() : projectToolboxDir(project);
      const file = await newToolboxFile(dir, name);
      console.log(`wrote ${file}\ncheck it: spatial-views toolbox check ${file}`);
      return 0;
    }
    if (a[0] === "check") {
      const files = a.slice(1).filter((x, i, all) => !x.startsWith("--") && all[i - 1] !== "--dir");
      const { toolbox, errors } = files.length
        ? await checkToolboxFiles(files)
        : await loadToolbox(project).then((t) => ({ toolbox: t, errors: t.errors }));
      for (const e of errors) console.error(formatError(e));
      const ok = toolbox.toolboxes.filter((t) => files.length === 0 || t.files.some((f) => files.map((x) => resolve(x)).includes(f)));
      for (const t of ok) console.log(`${t.id}: ${t.types.length} types, ${t.docs.length} doc types (${t.files.join(", ")})`);
      console.log(errors.length ? `${errors.length} problem${errors.length === 1 ? "" : "s"}` : "ok");
      return errors.length ? 1 : 0;
    }
    if (a[0] === "list") {
      const t = await loadToolbox(project);
      for (const x of t.toolboxes) console.log(`${x.enabled ? " " : "-"} ${x.id.padEnd(12)} ${x.name.padEnd(14)} ${String(x.types.length + x.docs.length).padStart(3)} types  ${x.source}`);
      for (const e of t.errors) console.error(formatError(e));
      return 0;
    }
    throw new UserError("usage: spatial-views toolbox new <name> | check [file...] | list");
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    console.error(e.message);
    return 1;
  }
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
  const api = createApiHandler(session, (sp) => new ProjectEvents(sp.storage, sp.ref.project, sp.localDir, undefined, sp.dataDir, userToolboxDir(session.home.dir)), {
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
  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(portError(port, err));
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
// What an IDE runs, absolute: cmd /c npx on Windows, else node plus this file or npx-cli.js.
const resolved = resolveLaunch({ platform: process.platform, execPath: process.execPath, cli: self });
const launch = resolved.argv;
// A leaked parent IPC channel (see exitNow) must not reach anything we start.
delete process.env.NODE_CHANNEL_FD;
delete process.env.NODE_CHANNEL_SERIALIZATION_MODE;

/** The commands; anything else as the first word is an error, not the canvas. */
const COMMANDS = ["setup", "doctor", "mcp", "init", "schema", "skills", "toolbox", "migrate", "demo"];

/** Run the command. "stay" means it serves (canvas, MCP) and ends itself; else exit when done. */
async function main(): Promise<"stay" | void> {
  // Move an old ~/.spatial-views to ~/SpatialViews, and make the toolboxes folder (README, example) on first run.
  const cmd = args[0] && !args[0].startsWith("-") ? args[0] : undefined;
  if (cmd && !COMMANDS.includes(cmd)) {
    console.error(`spatial-views: unknown command "${cmd}". Commands: ${COMMANDS.join(", ")}. See spatial-views --help`);
    process.exitCode = 2;
    return;
  }
  const usesHome = !["--help", "-h", "--version"].some((f) => args.includes(f)) && !["init", "setup", "doctor", "skills", "schema", "demo"].includes(cmd ?? "");
  if (usesHome) await prepareHome();
  if (cmd === "demo") {
    // Its own throwaway home folder: never the user's.
    process.exitCode = await runDemo(args.slice(1), self);
  } else if (args.includes("--help") || args.includes("-h")) {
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
  } else if (args[0] === "toolbox") {
    process.exitCode = await runToolbox(args.slice(1));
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
