import { execFile } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";
import { promisify } from "node:util";
import { SKILL_NAMES, shellQuote } from "./skills.js";

/**
 * `npx spatial-views setup` (PRD §9.1): one global install. It adds one
 * `spatial-views` entry to each IDE's global MCP config, and the Skills for
 * Claude Code to ~/.claude/skills/. No per-repo files. The server it starts
 * runs with `--global`: no project is active until use_project.
 *
 * In WSL, Cursor and Windsurf keep their user config in the Windows profile
 * (/mnt/c/Users/<you>/...), so their entries go there. In WSL Remote mode they
 * start user MCP servers INSIDE WSL, so `spatial-views` is the absolute node
 * path and CLI path (no `wsl`: that fails with "spawn wsl EACCES"). A second
 * entry, `spatial-views-win`, runs the server through `wsl bash -lc` for when
 * the IDE opens a plain Windows folder. Claude Code runs inside WSL and gets
 * the plain form.
 */

export type Ide = "cursor" | "claude" | "windsurf";
export const IDES: readonly Ide[] = ["cursor", "claude", "windsurf"];

export interface SetupOptions {
  /** How to start the server: ["npx", "-y", "spatial-views"] or ["node", "/abs/dist/cli/index.js"]. */
  launch: string[];
  ides: readonly Ide[];
  /** The Linux (or macOS, or Windows) home: ~ */
  home?: string;
  /** In WSL: the Windows profile as a WSL path (/mnt/c/Users/tony), or null when it can't be found. */
  windowsHome?: string | null;
  wsl?: boolean;
  /** In WSL: the absolute form for Cursor and Windsurf in Remote mode: [process.execPath, "/abs/dist/cli/index.js"]. */
  nativeLaunch?: string[];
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
}

/** The MCP entry: plain, or through `wsl bash -lc` for a Windows IDE talking to WSL. */
export function mcpEntry(launch: readonly string[], wsl: boolean): McpEntry {
  const [command, ...pre] = launch;
  const args = [...pre, "mcp", "--global"];
  if (!wsl) return { command: command!, args };
  return { command: "wsl", args: ["bash", "-lc", [command!, ...args].map(shellQuote).join(" ")] };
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
      "WSL found: Cursor and Windsurf get `spatial-views` (absolute node path, for WSL Remote mode) and `spatial-views-win` (`wsl bash -lc`, for a plain Windows folder).",
    );

  for (const ide of opts.ides) {
    // Claude Code runs where you run it (inside WSL); Cursor and Windsurf keep their config on Windows.
    const onWindows = wsl && ide !== "claude";
    const base = onWindows ? opts.windowsHome : home;
    const entries: Entries = onWindows
      ? { "spatial-views": mcpEntry(opts.nativeLaunch ?? opts.launch, false), "spatial-views-win": mcpEntry(opts.launch, true) }
      : { "spatial-views": mcpEntry(opts.launch, false) };
    if (!base) {
      log.push(`skipped  ${ide}: the Windows profile was not found (set SPATIAL_VIEWS_WIN_HOME=C:\\Users\\<you>), add by hand: ${JSON.stringify({ mcpServers: entries })}`);
      continue;
    }
    await mergeEntries(configPath(ide, base), entries, o, log);
  }

  if (opts.ides.includes("claude") && opts.skillsDir) {
    for (const n of SKILL_NAMES) {
      const file = join(home, ".claude", "skills", n, "SKILL.md");
      if ((await exists(file)) && !o.force) {
        log.push(`kept     ${file} (exists; --force replaces it)`);
        continue;
      }
      if (!o.dryRun) await writeAtomic(file, await readFile(join(opts.skillsDir, "claude", n, "SKILL.md"), "utf8"));
      log.push(`${o.dryRun ? "would write" : "wrote"}    ${file}`);
    }
  }
  log.push(
    "",
    "Restart the IDE. The server starts with no projects: ask for `pre-audit <name> <paths...>`, or",
    "list_projects, create_project and add_source. The Skills are also served as MCP prompts.",
  );
  return log;
}
