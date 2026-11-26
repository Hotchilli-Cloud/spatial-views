import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { commandLine } from "./launch.js";
import { configTargets, type Ide, type McpEntry } from "./setup.js";
import { VERSION } from "./version.js";

/**
 * `spatial-views doctor`: for each IDE config it finds, start every
 * spatial-views entry exactly as written (no shell, as the IDE does), run MCP
 * initialize and tools/list, and say OK or what failed with a one-line fix.
 */

export interface DoctorTarget {
  ide: Ide;
  file: string;
  name: string;
  entry: McpEntry;
}

export interface CheckResult {
  ok: boolean;
  /** Could not be checked from here (a Windows `wsl` entry, from WSL with no interop). */
  skipped?: boolean;
  tools?: number;
  error?: string;
  fix?: string;
}

export interface DoctorOptions {
  ides: readonly Ide[];
  home: string;
  /** In WSL: where Cursor and Windsurf keep their config (the Windows profile). */
  windowsHome?: string | null;
  wsl?: boolean;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
}

/** Every spatial-views entry in the IDE configs that exist. */
export async function findTargets(o: DoctorOptions): Promise<DoctorTarget[]> {
  const out: DoctorTarget[] = [];
  for (const t of o.ides.flatMap((ide) => configTargets(ide, o.home, o.windowsHome, o.wsl === true))) {
    const { ide, file } = t;
    if (!file) continue;
    let data: { mcpServers?: Record<string, McpEntry> };
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch {
      continue;
    }
    for (const [name, entry] of Object.entries(data.mcpServers ?? {}))
      if (name.startsWith("spatial-views") && entry && typeof entry.command === "string")
        out.push({ ide, file, name, entry: { command: entry.command, args: Array.isArray(entry.args) ? entry.args : [], env: entry.env } });
  }
  return out;
}

function fixFor(entry: McpEntry, code: string | undefined, platform: NodeJS.Platform): string {
  const bare = /^npx(\.cmd)?$/i.test(entry.command);
  if (platform === "win32" && (bare || code === "EINVAL"))
    return 'npx is a .cmd on Windows: use "command": "cmd", "args": ["/c", "npx", ...] (spatial-views setup --force writes it)';
  if (entry.command === "wsl" && platform !== "win32" && code === "EACCES")
    return "this `wsl` entry is for a Windows IDE on a Windows folder; in WSL Remote mode use the `spatial-views` entry";
  if (code === "ENOENT" || code === "EACCES")
    return `${entry.command} was not found: write its absolute path (spatial-views setup --force)`;
  return `run \`${commandLine(entry.command, entry.args)}\` in a terminal to see the error, then spatial-views setup --force`;
}

/** Stop the server, and on Windows what `cmd /c` started under it. */
function stop(pid: number | undefined, kill: () => void, platform: NodeJS.Platform): void {
  if (platform === "win32" && pid) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else kill();
}

type CheckOptions = { wsl?: boolean; platform?: NodeJS.Platform; timeoutMs?: number };

/** Start one entry as written and run initialize, then tools/list. */
export async function checkEntry(entry: McpEntry, o: CheckOptions = {}): Promise<CheckResult> {
  if (!(o.wsl && entry.command === "wsl")) return run(entry, entry.command, o);
  // From inside WSL, a Windows `wsl` entry is what Windows would run: wsl.exe through interop.
  for (const exe of ["wsl.exe", "/mnt/c/Windows/System32/wsl.exe"]) {
    const r = await run(entry, exe, o);
    if (!/ENOENT/.test(r.error ?? "")) return r;
  }
  return { ok: false, skipped: true, error: "wsl.exe is not reachable from here (no WSL interop)", fix: "run `npx spatial-views doctor` in PowerShell to check it" };
}

function run(entry: McpEntry, command: string, o: CheckOptions): Promise<CheckResult> {
  const platform = o.platform ?? process.platform;
  const timeoutMs = o.timeoutMs ?? 60_000;
  return new Promise((done) => {
    let settled = false;
    let stderr = "";
    let buf = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, entry.args, {
        env: { ...process.env, ...(entry.env ?? {}) },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
    } catch (err) {
      // Windows: a .cmd/.bat without a shell throws EINVAL here instead of emitting "error".
      const e = err as NodeJS.ErrnoException;
      return done({ ok: false, error: `could not start ${command}: ${e.code ?? e.message}`, fix: fixFor(entry, e.code, platform) });
    }
    const finish = (r: CheckResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin?.end();
      stop(child.pid, () => child.kill(), platform);
      done(r);
    };
    const fail = (error: string, code?: string) => finish({ ok: false, error, fix: fixFor(entry, code, platform) });
    const timer = setTimeout(() => fail(`no answer in ${Math.round(timeoutMs / 1000)}s`), timeoutMs);
    const send = (m: object) => child.stdin?.write(JSON.stringify(m) + "\n");
    child.on("error", (e: NodeJS.ErrnoException) => fail(`could not start ${command}: ${e.code ?? e.message}`, e.code));
    child.stdin?.on("error", () => {});
    child.stderr?.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4000)));
    child.on("exit", (code) => {
      const last = stderr.trim().split(/\r?\n/).filter(Boolean).pop();
      fail(`exited with code ${code}${last ? `: ${last}` : ""}`);
    });
    child.stdout?.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("{")) continue;
        let m: { id?: number; result?: { tools?: unknown[] }; error?: { message?: string } };
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.error) return fail(`the server said: ${m.error.message ?? "error"}`);
        if (m.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if (m.id === 2) {
          const n = m.result?.tools?.length ?? 0;
          if (n > 0) finish({ ok: true, tools: n });
          else fail("tools/list returned no tools");
        }
      }
    });
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "spatial-views-doctor", version: VERSION } },
    });
  });
}

export async function doctor(o: DoctorOptions): Promise<{ ok: boolean; lines: string[] }> {
  const targets = await findTargets(o);
  if (!targets.length)
    return { ok: false, lines: ["FAIL     no spatial-views entry in any IDE config. Fix: run `npx spatial-views setup`"] };
  const lines: string[] = [];
  let ok = true;
  for (const t of targets) {
    const r = await checkEntry(t.entry, o);
    const where = `${t.ide} ${t.name} (${t.file})`;
    if (r.ok) lines.push(`OK       ${where}: ${r.tools} tools`);
    else if (r.skipped) lines.push(`SKIP     ${where}: ${r.error}`, `         ${r.fix}`);
    else {
      ok = false;
      lines.push(`FAIL     ${where}: ${r.error}`, `         fix: ${r.fix}`);
    }
  }
  return { ok, lines };
}
