import { execFileSync, spawn } from "node:child_process";
import { detectWsl } from "./skills.js";

/** How to open a folder in the system's file manager, for this platform. */
export function folderCommand(dir: string, platform: NodeJS.Platform = process.platform, wsl = detectWsl()): [string, string[]] {
  if (platform === "win32") return ["explorer.exe", [dir]];
  if (platform === "darwin") return ["open", [dir]];
  if (wsl) {
    // Windows Explorer, on the folder's \\wsl$ path.
    let win = dir;
    try {
      win = execFileSync("wslpath", ["-w", dir], { encoding: "utf8" }).trim() || dir;
    } catch {
      // wslpath missing: Explorer still opens on the Linux path's parent, if at all.
    }
    return ["explorer.exe", [win]];
  }
  return ["xdg-open", [dir]];
}

/** Open `dir` in the file manager. Resolves once launched; rejects if the command can't start. */
export function openFolder(dir: string): Promise<void> {
  const [cmd, args] = folderCommand(dir);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.once("error", (e) => reject(new Error(`could not open ${dir} (${cmd}: ${e.message})`)));
    child.once("spawn", () => (child.unref(), resolve()));
  });
}
