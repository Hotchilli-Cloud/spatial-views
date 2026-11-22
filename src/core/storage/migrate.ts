import { createHash } from "node:crypto";
import { UserError } from "../errors.js";
import { canonical, KINDS, type Item, type Kind, type Op, type Storage } from "./types.js";

/**
 * `spatial-views migrate --to postgres|folder`: copy every project, and
 * everything in it, from one store to the other; then read both back and check
 * the counts and a hash of every object. The source is only ever read.
 */

export interface KindCount {
  kind: Kind;
  count: number;
  hash: string;
}

export interface MigrateReport {
  projects: { slug: string; kinds: KindCount[] }[];
  /** Objects copied, every kind. */
  total: number;
}

/** The kinds held inside a project (everything but the project itself). */
const INNER = KINDS.filter((k) => k !== "project");

function digest(items: Item[]): string {
  const h = createHash("sha256");
  for (const line of items.map((i) => `${i.id}\t${canonical(i.data)}`).sort()) h.update(line).update("\n");
  return h.digest("hex");
}

/** Per kind: how many objects one project holds, and a hash of them all. */
export async function census(store: Storage, slug: string): Promise<KindCount[]> {
  const out: KindCount[] = [];
  for (const kind of KINDS) {
    const items = kind === "project" ? (await store.list("project", slug)).filter((p) => p.id === slug) : await store.list(kind, slug);
    out.push({ kind, count: items.length, hash: digest(items) });
  }
  return out;
}

export async function migrateStore(
  source: Storage,
  target: Storage,
  opts: { by?: string; onProject?: (slug: string) => void } = {},
): Promise<MigrateReport> {
  if (source === target) throw new UserError("the source and the target are the same store");
  const projects = await source.list("project", "");
  const there = new Set((await target.list("project", "")).map((p) => p.id));
  const clash = projects.filter((p) => there.has(p.id)).map((p) => p.id);
  if (clash.length) throw new UserError(`the target already has ${clash.join(", ")}; nothing copied (it is never overwritten)`);

  const report: MigrateReport = { projects: [], total: 0 };
  for (const p of projects) {
    opts.onProject?.(p.id);
    const ops: Op[] = [];
    for (const kind of INNER)
      for (const it of await source.list(kind, p.id)) ops.push({ op: "put", kind, project: p.id, id: it.id, data: it.data, expected: null });
    // The project row last: until it is there, the project is not listed.
    ops.push({ op: "put", kind: "project", project: p.id, id: p.id, data: p.data, expected: null });
    await target.transact(ops, opts.by ? { by: opts.by } : {});

    const want = await census(source, p.id);
    const got = await census(target, p.id);
    const bad = want.filter((w, i) => w.count !== got[i]!.count || w.hash !== got[i]!.hash);
    if (bad.length)
      throw new UserError(
        `verify failed for ${p.id}: ${bad.map((b) => `${b.kind} (${b.count} in the source, ${got.find((g) => g.kind === b.kind)!.count} copied)`).join(", ")}`,
      );
    report.projects.push({ slug: p.id, kinds: want });
    report.total += ops.length;
  }
  return report;
}
