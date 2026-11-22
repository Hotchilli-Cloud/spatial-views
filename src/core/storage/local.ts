import { join } from "node:path";
import { readText, writeJson } from "./folder.js";

/**
 * The never-committed, per-machine UI hand-off: open_view writes `<local>/open.json`
 * and the canvas on this machine follows it. It is not project data, so it stays
 * a local file whichever backend holds the project.
 */
export const openFile = (localDir: string) => join(localDir, "open.json");

export async function writeOpen(localDir: string, viewId: string, now = new Date()): Promise<void> {
  await writeJson(openFile(localDir), { view_id: viewId, at: now.toISOString() });
}

export async function readOpen(localDir: string): Promise<{ view_id?: string; at?: string }> {
  const raw = await readText(openFile(localDir));
  if (!raw) return {};
  try {
    return JSON.parse(raw) as { view_id?: string; at?: string };
  } catch {
    return {};
  }
}
