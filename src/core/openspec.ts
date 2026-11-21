import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { UserError } from "./errors.js";
import type { GapState } from "./schema.js";

/**
 * Reading an OpenSpec repo as it is (OpenSpec is an external tool; nothing
 * here is copied from it). The layout it keeps:
 *   openspec/specs/<capability>/spec.md
 *   openspec/changes/<change>/{proposal.md, tasks.md, design.md, specs/<capability>/spec.md}
 *   openspec/changes/archive/<YYYY-MM-DD>-<change>/...
 */

export type ChangeState = "proposed" | "applied" | "archived" | "missing";

export interface SpecEntry {
  capability: string;
  path: string;
}

export interface ChangeEntry {
  id: string;
  path: string;
  archived: boolean;
  archived_on?: string;
}

export type DeltaOp = "ADDED" | "MODIFIED" | "REMOVED" | "RENAMED";

export interface ChangeDoc {
  id: string;
  path: string;
  archived: boolean;
  archived_on?: string;
  proposal?: string;
  design?: string;
  tasks?: string;
  progress: { done: number; total: number };
  deltas: { capability: string; path: string; text: string; ops: DeltaOp[] }[];
}

const isDir = async (p: string) => (await stat(p).catch(() => null))?.isDirectory() === true;
const read = (p: string) => readFile(p, "utf8").catch(() => undefined);
const ls = (p: string) => readdir(p).catch(() => [] as string[]);

export const hasOpenSpec = (root: string) => isDir(join(root, "openspec"));

export async function listSpecs(root: string): Promise<SpecEntry[]> {
  const out: SpecEntry[] = [];
  for (const cap of (await ls(join(root, "openspec", "specs"))).sort()) {
    const rel = `openspec/specs/${cap}/spec.md`;
    if (await read(join(root, rel)) !== undefined) out.push({ capability: cap, path: rel });
  }
  return out;
}

const ARCHIVED = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

export async function listChanges(root: string): Promise<ChangeEntry[]> {
  const base = join(root, "openspec", "changes");
  const out: ChangeEntry[] = [];
  for (const name of (await ls(base)).sort()) {
    if (name === "archive" || !(await isDir(join(base, name)))) continue;
    out.push({ id: name, path: `openspec/changes/${name}`, archived: false });
  }
  for (const name of (await ls(join(base, "archive"))).sort()) {
    if (!(await isDir(join(base, "archive", name)))) continue;
    const m = ARCHIVED.exec(name);
    out.push({
      id: m ? m[2]! : name,
      path: `openspec/changes/archive/${name}`,
      archived: true,
      ...(m ? { archived_on: m[1]! } : {}),
    });
  }
  return out;
}

/** The change folder for an id: the active one, else the newest archived one. */
export async function findChange(root: string, id: string): Promise<ChangeEntry | null> {
  const all = (await listChanges(root)).filter((c) => c.id === id);
  return all.find((c) => !c.archived) ?? all.filter((c) => c.archived).pop() ?? null;
}

/** A path pinned as `openspec/changes/<id>` still resolves after the change is archived. */
export async function resolveChangePath(root: string, path: string): Promise<string> {
  const m = /^openspec\/changes\/([^/]+)(\/.*)?$/.exec(path);
  if (!m || m[1] === "archive" || (await stat(join(root, path)).catch(() => null))) return path;
  const found = await findChange(root, m[1]!);
  return found ? found.path + (m[2] ?? "") : path;
}

export function taskProgress(tasks: string | undefined): { done: number; total: number } {
  const lines = (tasks ?? "").split("\n");
  const total = lines.filter((l) => /^\s*[-*]\s+\[[ xX]\]/.test(l)).length;
  const done = lines.filter((l) => /^\s*[-*]\s+\[[xX]\]/.test(l)).length;
  return { done, total };
}

export async function changeState(root: string, id: string): Promise<ChangeState> {
  const c = await findChange(root, id);
  if (!c) return "missing";
  if (c.archived) return "archived";
  return taskProgress(await read(join(root, c.path, "tasks.md"))).done > 0 ? "applied" : "proposed";
}

/** A Gap follows its change: proposed is open, applied is building, archived is done. */
export function gapStateFor(state: ChangeState, current: GapState): GapState {
  if (current === "cancelled") return current;
  if (state === "proposed") return current === "building" || current === "done" ? current : "open";
  if (state === "applied") return current === "done" ? current : "building";
  if (state === "archived") return "done";
  return current;
}

/** Which delta operations a delta spec uses (its `## ADDED Requirements` headings and so on). */
export function deltaOps(md: string): DeltaOp[] {
  const ops = new Set<DeltaOp>();
  for (const m of md.matchAll(/^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\b/gm)) ops.add(m[1] as DeltaOp);
  return [...ops];
}

export async function readChange(root: string, entry: ChangeEntry): Promise<ChangeDoc> {
  const dir = join(root, entry.path);
  const tasks = await read(join(dir, "tasks.md"));
  const deltas: ChangeDoc["deltas"] = [];
  for (const cap of (await ls(join(dir, "specs"))).sort()) {
    const rel = `${entry.path}/specs/${cap}/spec.md`;
    const text = await read(join(root, rel));
    if (text !== undefined) deltas.push({ capability: cap, path: rel, text, ops: deltaOps(text) });
  }
  const doc: ChangeDoc = { ...entry, progress: taskProgress(tasks), deltas };
  const proposal = await read(join(dir, "proposal.md"));
  const design = await read(join(dir, "design.md"));
  if (proposal !== undefined) doc.proposal = proposal;
  if (design !== undefined) doc.design = design;
  if (tasks !== undefined) doc.tasks = tasks;
  return doc;
}

/**
 * Start a change for a Gap: openspec/changes/<id>/ with a proposal and a
 * tasks list, in the shape OpenSpec's own commands read and fill in.
 */
export async function createChange(
  root: string,
  input: { id: string; title: string; intent: string; view: string; modules: string[] },
  write: (rel: string, text: string) => Promise<unknown> = async (rel, text) => {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), text, "utf8");
  },
): Promise<string> {
  const rel = `openspec/changes/${input.id}`;
  if (await findChange(root, input.id)) throw new UserError(`an OpenSpec change ${input.id} already exists`);
  const where = input.modules.map((m) => `- ${m} (View: ${input.view})`).join("\n");
  await write(
    `${rel}/proposal.md`,
    `# ${input.title}\n\n## Why\n${input.intent || "TBD"}\n\n## What Changes\n- TBD\n\n## Impact\n${where || "- TBD"}\n`,
  );
  await write(`${rel}/tasks.md`, `## 1. Implementation\n- [ ] 1.1 TBD\n`);
  return rel;
}
