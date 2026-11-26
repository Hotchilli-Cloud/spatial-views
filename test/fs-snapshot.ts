import { lstatSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** One entry under a folder: its forward-slash path (relative), size and mtime. Links are not followed. */
export interface Entry {
  path: string;
  size: number;
  mtimeMs: number;
  type: "file" | "dir" | "link" | "other";
}

/** Every entry under `root` (not `root` itself), sorted by path. Same on every OS (no `find`). */
export function walk(root: string): Entry[] {
  const out: Entry[] = [];
  const go = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const st = lstatSync(abs);
      out.push({ path: relative(root, abs).split(sep).join("/"), size: st.size, mtimeMs: st.mtimeMs, type: st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other" });
      if (st.isDirectory()) go(abs);
    }
  };
  go(root);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A snapshot of `root` to compare before and after: "path size mtimeMs" per entry (folders sized 0, as that varies by OS). */
export function snapshot(root: string): string[] {
  return walk(root).map((e) => `${e.path} ${e.type === "dir" ? 0 : e.size} ${e.mtimeMs}`);
}
