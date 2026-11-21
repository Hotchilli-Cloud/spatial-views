import { lstat, readlink, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { UserError } from "./errors.js";

/** The refusal when no project is active (PRD §9.1). */
export const PICK_PROJECT = "pick a project: list_projects, then use_project";

/** A path outside the active project's sources. The message lists what is allowed. */
export class ScopeError extends UserError {}

/** No project is active yet. */
export class NoProjectError extends UserError {
  constructor() {
    super(PICK_PROJECT);
  }
}

export interface Root {
  /** The source id (or `project` for the project's own data, `repo` for a single-repo project). */
  id: string;
  abs: string;
}

/**
 * The real path of `p`, following symlinks. Where `p` does not exist yet, the
 * nearest folder above it that does is resolved, and the rest is put back.
 */
export async function realPath(p: string): Promise<string> {
  const abs = resolve(p);
  const rest: string[] = [];
  let at = abs;
  for (;;) {
    const real = await realpath(at).catch(() => null);
    if (real) return rest.length ? join(real, ...rest.reverse()) : real;
    const up = dirname(at);
    if (up === at) return abs;
    rest.push(basename(at));
    at = up;
  }
}

/** True when `child` is `parent` or inside it (both real, absolute paths). */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** "api (/src/api), web (/src/web)": for refusals. */
export function describeRoots(roots: readonly Root[]): string {
  return roots.length ? roots.map((r) => `${r.id} (${r.abs})`).join(", ") : "none yet (add_source)";
}

/**
 * Follow `rel` down from `base` one name at a time. A symlink is read (it is
 * inside `base`) and followed only if it points inside `base`; a link out is
 * refused without its target being touched. Names that don't exist yet are
 * kept as written. Returns the real path, or null for a link out.
 */
async function follow(base: string, rel: string, depth = 0): Promise<string | null> {
  if (depth > 40) return null;
  let cur = base;
  const parts = rel.split(/[\\/]+/).filter((x) => x && x !== ".");
  for (let i = 0; i < parts.length; i++) {
    const next = parts[i] === ".." ? dirname(cur) : join(cur, parts[i]!);
    if (!isInside(base, next)) return null;
    const st = await lstat(next).catch(() => null);
    if (!st) return join(next, ...parts.slice(i + 1));
    if (st.isSymbolicLink()) {
      const target = resolve(dirname(next), await readlink(next));
      if (!isInside(base, target)) return null;
      const real = await follow(base, relative(base, target), depth + 1);
      if (!real) return null;
      cur = real;
    } else cur = next;
  }
  return cur;
}

/**
 * Where `abs` really is, if that is inside `root` (symlinks and `..` resolved).
 * Throws a ScopeError otherwise. Nothing outside the root is ever looked at.
 */
export async function realInside(root: Root, abs: string, allowed: readonly Root[] = [root]): Promise<string> {
  const base = await realPath(root.abs);
  const refuse = () => new ScopeError(`${abs} is outside the project's sources. Allowed: ${describeRoots(allowed)}`);
  const want = resolve(abs);
  const from = isInside(base, want) ? base : isInside(resolve(root.abs), want) ? resolve(root.abs) : null;
  // Not even written inside the root: refused without looking at it.
  if (!from) throw refuse();
  const real = await follow(base, relative(from, want));
  if (!real || !isInside(base, real)) throw refuse();
  return real;
}

/**
 * The root that really holds `abs`, or null. A path that is not even written
 * inside a root (as given, or under the root's real path) is refused without
 * touching the disk, so a folder outside every source is never so much as
 * looked at. Inside one, symlinks are then resolved and checked again.
 */
export async function rootOf(roots: readonly Root[], abs: string): Promise<{ root: Root; rel: string } | null> {
  const want = resolve(abs);
  for (const r of roots) {
    const base = await realPath(r.abs);
    const from = isInside(base, want) ? base : isInside(resolve(r.abs), want) ? resolve(r.abs) : null;
    if (!from) continue;
    const real = await follow(base, relative(from, want));
    if (real && isInside(base, real)) return { root: r, rel: relative(base, real).split(/[\\/]/).join("/") || "." };
  }
  return null;
}
