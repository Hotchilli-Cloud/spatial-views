import { isAbsolute, relative, resolve, sep } from "node:path";
import { UserError } from "./errors.js";

/**
 * A repo-relative, forward-slash path for `p`, refusing anything outside the
 * repo (absolute paths elsewhere, `..` escapes). Pins and pointers are stored
 * in this form so they diff the same on every OS.
 */
export function repoPath(root: string, p: string): string {
  const raw = p.trim();
  if (!raw) throw new UserError("a path is needed");
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  const rel = relative(resolve(root), abs);
  if (rel === "" ) return ".";
  if (rel.startsWith("..") || isAbsolute(rel)) throw new UserError(`${p} is outside the repo`);
  return rel.split(sep).join("/");
}

/** The absolute path of a repo-relative path (already checked by repoPath). */
export function absPath(root: string, rel: string): string {
  return resolve(root, repoPath(root, rel));
}
