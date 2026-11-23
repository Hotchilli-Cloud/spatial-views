import { execFile } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";
import { promisify } from "node:util";
import { readSkillFile, shellQuote, skillNames } from "./skills.js";

/**
 * `npx spatial-views setup` (PRD §9.1): one global install. It adds one
 * `spatial-views` entry to each IDE's global MCP config, and the Skills for
 * Claude Code to ~/.claude/skills/. No per-repo files. The server it starts
 * runs with `--global`: no project is active until use_project.
 *
 * Each entry is the form that works where that IDE spawns the server, with
 * absolute paths (see launch.ts): `cmd /c npx` on Windows, the absolute node
 * path on macOS and Linux.
 *
 * In WSL, Cursor and Windsurf keep their user config in the Windows profile
 * (/mnt/c/Users/<you>/...), so their entries go there. In WSL Remote mode they
 * start user MCP servers INSIDE WSL, so `spatial-views` is the absolute Linux
 * form (no `wsl`: that fails with "spawn wsl EACCES"). A second entry,
 * `spatial-views-win`, runs the same command through `wsl bash -lc`, for a
 * Windows IDE on a plain Windows folder with Node only in WSL. Claude Code runs
 * inside WSL and gets the Linux form.
 */

export type Ide = "cursor" | "claude" | "windsurf";
export const IDES: readonly Ide[] = ["cursor", "claude", "windsurf"];

export interface SetupOptions {
  /** How to start the server, absolute (resolveLaunch): [node, /abs/dist/cli/index.js], or cmd /c npx on Windows. */
  launch: string[];
  /** Env for the entry: PATH for the npx form on macOS and Linux. */
  env?: Record<string, string>;
  ides: readonly Ide[];
  /** The Linux (or macOS, or Windows) home: ~ */
  home?: string;
  /** In WSL: the Windows profile as a WSL path (/mnt/c/Users/tony), or null when it can't be found. */
  windowsHome?: string | null;
  wsl?: boolean;
  /** The bundled skills/ folder (for Claude Code's ~/.claude/skills/). */
  skillsDir?: string;
  /** Replace an existing spatial-views entry and Skills. */
  force?: boolean;
  /** Say what would be written, and write nothing. */
  dryRun?: boolean;
}

export interface McpEntry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** The MCP entry: plain, or through `wsl bash -lc` for a Windows IDE talking to WSL. */
export function mcpEntry(launch: readonly string[], wsl: boolean, env?: Record<string, string>): McpEntry {
  const [command, ...pre] = launch;
  const args = [...pre, "mcp", "--global"];
  const vars = Object.entries(env ?? {});
  if (!wsl) return vars.length ? { command: command!, args, env: { ...env } } : { command: command!, args };
  const line = [...vars.map(([k, v]) => `${k}=${shellQuote(v)}`), ...[command!, ...args].map(shellQuote)].join(" ");
  return { command: "wsl", args: ["bash", "-lc", line] };
}

/** Where each IDE keeps its global MCP servers. */
export function configPath(ide: Ide, home: string): string {
  switch (ide) {
    case "cursor":
      return join(home, ".cursor", "mcp.json");
    case "claude":
      return join(home, ".claude.json");
    case "windsurf":
      return join(home, ".codeium", "windsurf", "mcp_config.json");
  }
}

/** One config file setup writes (and doctor reads); `windows` when it is in the Windows profile, seen from WSL. */
export interface ConfigTarget {
  ide: Ide;
  /** null: in WSL, and the Windows profile was not found. */
  file: string | null;
  windows: boolean;
}

/**
 * The config files for an IDE. Outside WSL: the one in ~. In WSL, Cursor and
 * Windsurf read the Windows profile; Cursor in WSL Remote mode also reads the
 * WSL-side ~/.cursor/mcp.json, so it gets the Linux entry there as well.
 */
export function configTargets(ide: Ide, home: string, windowsHome: string | null | undefined, wsl: boolean): ConfigTarget[] {
  if (!wsl || ide === "claude") return [{ ide, file: configPath(ide, home), windows: false }];
  const win: ConfigTarget = { ide, file: windowsHome ? configPath(ide, windowsHome) : null, windows: true };
  return ide === "cursor" ? [win, { ide, file: configPath(ide, home), windows: false }] : [win];
}

/** `C:\Users\tony` as WSL sees it: `/mnt/c/Users/tony`. */
export function wslPath(winPath: string): string | null {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(winPath.trim());
  if (!m) return null;
  return posix.join("/mnt", m[1]!.toLowerCase(), ...m[2]!.split(/[\\/]+/).filter(Boolean));
}

/** The Windows profile, from WSL: SPATIAL_VIEWS_WIN_HOME, else what cmd.exe says %USERPROFILE% is. */
export async function findWindowsHome(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (env.SPATIAL_VIEWS_WIN_HOME?.trim()) return wslPath(env.SPATIAL_VIEWS_WIN_HOME) ?? env.SPATIAL_VIEWS_WIN_HOME.trim();
  try {
    const { stdout } = await promisify(execFile)("cmd.exe", ["/d", "/c", "echo %USERPROFILE%"], { timeout: 5000, cwd: "/mnt/c" });
    return wslPath(stdout.trim());
  } catch {
    return null;
  }
}

const exists = (p: string) => stat(p).then(() => true, () => false);

async function writeAtomic(file: string, body: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, body, "utf8");
  await rename(tmp, file);
}

type Entries = Record<string, McpEntry>;

/** Put our entries in an `mcpServers` JSON file, leaving everything else in it as it was. */
async function mergeEntries(file: string, entries: Entries, o: { force: boolean; dryRun: boolean }, log: string[]): Promise<void> {
  let data: { mcpServers?: Record<string, unknown> } & Record<string, unknown> = {};
  if (await exists(file)) {
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch {
      log.push(`skipped  ${file} (not valid JSON; add this by hand under mcpServers: ${JSON.stringify(entries)})`);
      return;
    }
  }
  const servers = { ...(data.mcpServers ?? {}) };
  let changed = false;
  for (const [name, entry] of Object.entries(entries)) {
    const had = servers[name];
    if (had && JSON.stringify(had) === JSON.stringify(entry)) {
      log.push(`ok       ${name} in ${file} (already set up)`);
      continue;
    }
    if (had && !o.force) {
      log.push(`kept     ${name} in ${file} (it has another ${name} entry; --force replaces it)`);
      continue;
    }
    servers[name] = entry;
    changed = true;
    log.push(`${o.dryRun ? "would " : ""}${had ? "replace" : "add"}  ${name} in ${file}`);
  }
  if (!changed || o.dryRun) return;
  data.mcpServers = servers;
  await writeAtomic(file, JSON.stringify(data, null, 2) + "\n");
}

export async function setup(opts: SetupOptions): Promise<string[]> {
  const log: string[] = [];
  const home = opts.home ?? homedir();
  const o = { force: opts.force === true, dryRun: opts.dryRun === true };
  const wsl = opts.wsl === true;
  if (wsl)
    log.push(
      "WSL found: Cursor and Windsurf get `spatial-views` (absolute node path, for WSL Remote mode) and `spatial-views-win` (`wsl bash -lc`, for a plain Windows folder); Cursor also gets `spatial-views` in the WSL-side ~/.cursor/mcp.json.",
    );

  for (const ide of opts.ides) {
    // Claude Code runs where you run it (inside WSL); Cursor and Windsurf keep their config on Windows,
    // and Cursor in WSL Remote mode also reads the WSL-side ~/.cursor/mcp.json.
    for (const t of configTargets(ide, home, opts.windowsHome, wsl)) {
      const entries: Entries = { "spatial-views": mcpEntry(opts.launch, false, opts.env) };
      if (t.windows) entries["spatial-views-win"] = mcpEntry(opts.launch, true, opts.env);
      if (!t.file) {
        log.push(`skipped  ${ide}: the Windows profile was not found (set SPATIAL_VIEWS_WIN_HOME=C:\\Users\\<you>), add by hand: ${JSON.stringify({ mcpServers: entries })}`);
        continue;
      }
      await mergeEntries(t.file, entries, o, log);
    }
  }

  if (opts.ides.includes("claude") && opts.skillsDir) {
    for (const n of skillNames()) {
      const file = join(home, ".claude", "skills", n, "SKILL.md");
      if ((await exists(file)) && !o.force) {
        log.push(`kept     ${file} (exists; --force replaces it)`);
        continue;
      }
      if (!o.dryRun) await writeAtomic(file, await readSkillFile(opts.skillsDir, n));
      log.push(`${o.dryRun ? "would write" : "wrote"}    ${file}`);
    }
  }
  log.push(
    "",
    "Restart the IDE. The server starts with no projects: ask for `pre-audit <name> <paths...>`, or",
    "list_projects, create_project and add_source. The Skills are also served as MCP prompts.",
    "Check it with `spatial-views doctor`.",
  );
  return log;
}
