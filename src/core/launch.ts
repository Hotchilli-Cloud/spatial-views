import { existsSync } from "node:fs";
import { posix } from "node:path";

/**
 * How an IDE should start the server on this machine, with absolute paths
 * (PRD §9.1). `argv` is everything before `mcp --global`.
 *
 * - Windows: `cmd /c npx -y spatial-views` (npx is a .cmd: an IDE can't spawn
 *   it directly), or node.exe plus the CLI path when run from a clone.
 * - macOS, Linux and WSL: the absolute node (process.execPath: Homebrew, nvm,
 *   a distro package) plus the CLI path, or plus npm's npx-cli.js. GUI apps do
 *   not get the shell's PATH, so the npx form also sets PATH to node's folder,
 *   for the packages npx starts.
 */
export interface Launch {
  argv: string[];
  env?: Record<string, string>;
}

export interface LaunchInput {
  platform: NodeJS.Platform;
  /** process.execPath */
  execPath: string;
  /** This CLI file (dist/cli/index.js). */
  cli: string;
  exists?: (p: string) => boolean;
}

/** Run through npx: the CLI is in npx's cache, which is not a place to point an IDE at. */
export const viaNpx = (cli: string) => /[\\/]_npx[\\/]/.test(cli);

export function resolveLaunch(i: LaunchInput): Launch {
  const npx = viaNpx(i.cli);
  if (i.platform === "win32") return { argv: npx ? ["cmd", "/c", "npx", "-y", "spatial-views"] : [i.execPath, i.cli] };
  if (!npx) return { argv: [i.execPath, i.cli] };
  const exists = i.exists ?? existsSync;
  const bin = posix.dirname(i.execPath);
  const path = [bin, ...(i.platform === "darwin" ? ["/opt/homebrew/bin"] : []), "/usr/local/bin", "/usr/bin", "/bin"];
  const env = { PATH: [...new Set(path)].join(":") };
  const npxCli = posix.join(bin, "..", "lib", "node_modules", "npm", "bin", "npx-cli.js");
  if (exists(npxCli)) return { argv: [i.execPath, npxCli, "-y", "spatial-views"], env };
  if (exists(posix.join(bin, "npx"))) return { argv: [posix.join(bin, "npx"), "-y", "spatial-views"], env };
  // No npm next to node: point at this copy (it may go when npx's cache is cleared).
  return { argv: [i.execPath, i.cli] };
}

/** The command line of an entry, for messages. */
export function commandLine(command: string, args: readonly string[]): string {
  return [command, ...args].map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" ");
}

/** Why the canvas could not listen, and what to do about it. */
export function portError(port: number, err: { code?: string; message: string }): string {
  if (err.code === "EADDRINUSE")
    return `port ${port} is in use: Spatial Views (or something else) is already running there. Open http://127.0.0.1:${port}, or start on another port: spatial-views --port ${port + 1}`;
  if (err.code === "EACCES") return `port ${port} is not allowed here: start on another port: spatial-views --port ${port >= 1024 ? port + 1 : 4317}`;
  return `Spatial Views could not start on port ${port}: ${err.message}`;
}
