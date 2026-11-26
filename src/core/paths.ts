import { realpathSync } from "node:fs";
import { isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";
import { UserError } from "./errors.js";

/** A Windows drive path (`c:\git\x`, `D:/docs`) or a network path (`\\server\share`). */
export const WIN_ABS = /^[A-Za-z]:[\\/]|^\\\\/;
/** A Windows drive as WSL mounts it: `/mnt/c/git/x`. */
const MNT = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/;

/**
 * An absolute path in this OS's spelling, or null when `p` is not absolute in
 * either spelling. A Windows path made in WSL and a WSL path made on Windows
 * both work: `c:\git\x` is `/mnt/c/git/x` in WSL and Linux, and `/mnt/c/git/x`
 * is `c:\git\x` on Windows.
 */
export function nativeAbs(p: string, platform: NodeJS.Platform = process.platform): string | null {
  const raw = p.trim();
  if (platform === "win32") {
    const m = MNT.exec(raw.replace(/\\/g, "/"));
    if (m) return win32.join(`${m[1]!.toLowerCase()}:\\`, ...(m[2] ?? "").split("/").filter(Boolean));
    return win32.isAbsolute(raw) ? win32.resolve(raw) : null;
  }
  if (WIN_ABS.test(raw)) {
    if (raw.startsWith("\\\\")) throw new UserError(`${p}: network paths are not supported here`);
    return posix.join("/mnt", raw[0]!.toLowerCase(), ...raw.slice(3).split(/[\\/]+/).filter(Boolean));
  }
  return posix.isAbsolute(raw) ? posix.resolve(raw) : null;
}

/**
 * macOS keeps /var, /tmp and /etc as links into /private. The real spelling of
 * such a path, worked out from the text alone (nothing on disk is looked at).
 */
export function macReal(p: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" && /^\/(?:var|tmp|etc)(?:\/|$)/.test(p) ? `/private${p}` : p;
}

/** True when `p` is a file system root: `/`, a drive (`C:\`, `D:\`) or a share (`\\server\share\`). */
export function isFsRoot(p: string, platform: NodeJS.Platform = process.platform): boolean {
  const path = platform === "win32" ? win32 : posix;
  const r = path.resolve(p);
  return r === path.parse(r).root;
}

/** True when `p` is absolute in either spelling (`c:\git\x` or `/mnt/c/git/x`). */
export function isAnyAbs(p: string): boolean {
  const raw = p.trim();
  return WIN_ABS.test(raw) || isAbsolute(raw) || raw.startsWith("/");
}

/**
 * The same folder, compared as written: Windows paths ignore case (the file
 * system does), both spellings of a drive path are equal, and so are /var and
 * /private/var on macOS.
 */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const na = nativeAbs(a, platform) ?? a;
  const nb = nativeAbs(b, platform) ?? b;
  return platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : macReal(na, platform) === macReal(nb, platform);
}

/** The root's real path (the root itself is always in scope). */
function realRoot(root: string): string {
  try {
    return realpathSync.native(root);
  } catch {
    return resolve(root);
  }
}

/**
 * A repo-relative, forward-slash path for `p`, refusing anything outside the
 * repo (absolute paths elsewhere, `..` escapes). Pins and pointers are stored
 * in this form so they diff the same on every OS.
 */
export function repoPath(root: string, p: string): string {
  const raw = p.trim();
  if (!raw) throw new UserError("a path is needed");
  const abs = nativeAbs(raw) ?? resolve(root, raw);
  const out = (r: string) => r.startsWith("..") || isAbsolute(r);
  let rel = relative(resolve(root), abs);
  // The root may be given through a symlink and the path by its real name.
  if (out(rel)) rel = relative(realRoot(root), macReal(abs));
  if (rel === "") return ".";
  if (out(rel)) throw new UserError(`${p} is outside the repo`);
  return rel.split(sep).join("/");
}

/** The absolute path of a repo-relative path (already checked by repoPath). */
export function absPath(root: string, rel: string): string {
  return resolve(root, repoPath(root, rel));
}
