import { z } from "zod";
import { UserError } from "./errors.js";
import { diffText, diffView } from "./diff.js";
import type { View } from "./schema.js";
import { canonical, ConflictError, type Kind, type Op, type Storage } from "./storage/types.js";

/**
 * Versions of Views and Docs. Every save (by a person or the AI) writes a new
 * version, in the same transaction as the save:
 *
 *   {n, at, by, note?, name?, restored_from?, data}
 *
 * `by` is "human" for the canvas, or the AI client's name (claude-code, cursor, ...).
 * Folder store: `views/<id>/versions/<n>.json` (Docs: `doc-versions/<path>/<n>.json`);
 * Postgres: the view_versions (doc_versions) table. Restore writes the chosen
 * version as a new one; nothing is deleted, unless the project caps how many
 * unnamed versions each View keeps (settings `keep_versions`; named ones always stay).
 */

/** Who saves from the canvas. */
export const HUMAN = "human";
/** The app itself (a new project's empty System Overview): not a person, so not approved content. */
export const APP = "spatial-views";

export const VersionSchema = z.object({
  n: z.number().int().positive(),
  at: z.string(),
  by: z.string().min(1),
  /** What the save was ("restored from v12", "approved approval-3"). */
  note: z.string().optional(),
  /** A name a person or the AI gave it ("before AI tidy"); named versions are never pruned. */
  name: z.string().optional(),
  /** Set on a restore: the version it copied. */
  restored_from: z.number().int().positive().optional(),
  data: z.unknown(),
});
export type Version<T = unknown> = Omit<z.infer<typeof VersionSchema>, "data"> & { data: T };

/** A version without its data, with a one-line summary of what it changed (for the history list). */
export type VersionInfo = Omit<Version, "data"> & { summary: string };

/** Who and why, for a save. */
export interface SaveMeta {
  by?: string;
  note?: string;
  restored_from?: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 modules added, 1 moved, 1 removed; 1 connection added", against the version before (null: the first). */
export function summarizeView(before: View | null, after: View): string {
  if (!before) {
    const parts = [plural(after.modules.length, "module"), plural(after.connections.length, "connection")];
    if (after.messages?.length) parts.push(plural(after.messages.length, "message"));
    return parts.join(", ");
  }
  const d = diffView(before, after);
  const mods = { added: 0, changed: 0, moved: 0, removed: 0 };
  for (const m of Object.values(d.modules)) {
    if (m.status === "added") mods.added++;
    else if (m.status === "deleted") mods.removed++;
    else if (m.status === "amended") m.changed.every((c) => c.field === "x" || c.field === "y") ? mods.moved++ : mods.changed++;
  }
  const count = (items: Record<string, { status: string }>) => {
    const c = { added: 0, changed: 0, removed: 0 };
    for (const x of Object.values(items)) {
      if (x.status === "added") c.added++;
      else if (x.status === "amended") c.changed++;
      else if (x.status === "deleted") c.removed++;
    }
    return c;
  };
  const words = (noun: string, c: Record<string, number>) => {
    const bits = Object.entries(c).filter(([, n]) => n > 0);
    if (!bits.length) return null;
    const [k0, n0] = bits[0]!;
    return `${plural(n0, noun)} ${k0}${bits.slice(1).map(([k, n]) => `, ${n} ${k}`).join("")}`;
  };
  const parts = [words("module", mods), words("connection", count(d.connections)), words("message", count(d.messages ?? {}))].filter(Boolean);
  if (d.fields.length) parts.push(`${d.fields.map((f) => f.field).join(", ")} changed`);
  return parts.length ? parts.join("; ") : "no change";
}

/** "2 lines added, 1 changed, 3 removed", against the version before (null: the first). */
export function summarizeDoc(before: string | null, after: string): string {
  if (before === null) return plural(after.replace(/\n$/, "").split("\n").length, "line");
  const c = { added: 0, changed: 0, removed: 0 };
  for (const l of diffText(before, after)) {
    if (l.status === "added") c.added++;
    else if (l.status === "amended") c.changed++;
    else if (l.status === "deleted") c.removed++;
  }
  const bits = Object.entries(c).filter(([, n]) => n > 0);
  if (!bits.length) return "no change";
  const [k0, n0] = bits[0]!;
  return `${plural(n0, "line")} ${k0}${bits.slice(1).map(([k, n]) => `, ${n} ${k}`).join("")}`;
}

/**
 * The versions of one kind of object (Views or Docs) in one project.
 * Ids are `<object id>@<n>`.
 */
export class Versions<T> {
  constructor(
    private readonly storage: Storage,
    private readonly project: string,
    readonly kind: Extract<Kind, "view_version" | "doc_version">,
    private readonly parse: (x: unknown) => T,
    private readonly summarize: (before: T | null, after: T) => string,
  ) {}

  private vid(of: string, n: number): string {
    return `${of}@${n}`;
  }

  private read(x: unknown): Version<T> {
    const v = VersionSchema.parse(x);
    return { ...v, data: this.parse(v.data) } as Version<T>;
  }

  /** Every version of an object, oldest first. */
  async list(of: string): Promise<Version<T>[]> {
    const items = await this.storage.list(this.kind, this.project, { prefix: `${of}@` });
    const out: Version<T>[] = [];
    for (const it of items) {
      if (it.id.slice(0, it.id.lastIndexOf("@")) !== of) continue;
      try {
        out.push(this.read(it.data));
      } catch {
        // A broken version is left alone; it must not hide the others.
      }
    }
    return out.sort((a, b) => a.n - b.n);
  }

  /** The history list: newest first, with who, when, the name and a one-line summary. */
  async history(of: string): Promise<VersionInfo[]> {
    const all = await this.list(of);
    const out: VersionInfo[] = [];
    for (const [i, v] of all.entries()) {
      const { data, ...rest } = v;
      const before = i > 0 ? all[i - 1]!.data : null;
      out.push({ ...rest, summary: v.restored_from ? `restored from v${v.restored_from}` : this.summarize(before, data) });
    }
    return out.reverse();
  }

  async get(of: string, n: number): Promise<Version<T>> {
    const it = await this.storage.get(this.kind, this.project, this.vid(of, n));
    if (!it) throw new UserError(`no version ${n} of ${of}`);
    return this.read(it.data);
  }

  /** Every object that has a version (live or deleted). */
  async objects(): Promise<string[]> {
    const ids = await this.storage.listIds(this.kind, this.project);
    return [...new Set(ids.map((id) => id.slice(0, id.lastIndexOf("@"))))].sort();
  }

  async latest(of: string): Promise<Version<T> | null> {
    return this.newest(of);
  }

  /** The newest version, reading only the ids and that one version. */
  private async newest(of: string): Promise<Version<T> | null> {
    const ids = await this.storage.listIds(this.kind, this.project, { prefix: `${of}@` });
    let top = 0;
    for (const id of ids) {
      const at = id.lastIndexOf("@");
      if (id.slice(0, at) === of) top = Math.max(top, Number(id.slice(at + 1)));
    }
    if (!top) return null;
    const it = await this.storage.get(this.kind, this.project, this.vid(of, top));
    return it ? this.read(it.data) : null;
  }

  /**
   * The write that records `data` as the next version of `of` (none when it is
   * the same as the latest version: a save that changed nothing adds nothing).
   */
  async op(of: string, data: T, meta: SaveMeta = {}): Promise<Op | null> {
    const last = await this.newest(of);
    if (last && !meta.restored_from && canonical(last.data) === canonical(data)) return null;
    const v: Version<T> = {
      n: (last?.n ?? 0) + 1,
      at: new Date().toISOString(),
      by: meta.by || HUMAN,
      ...(meta.note ? { note: meta.note } : {}),
      ...(meta.restored_from ? { restored_from: meta.restored_from } : {}),
      data,
    };
    return { op: "put", kind: this.kind, project: this.project, id: this.vid(of, v.n), data: v, expected: null };
  }

  /** Name a version ("before AI tidy"), or clear its name with null. */
  async name(of: string, n: number, name: string | null): Promise<Version<T>> {
    const id = this.vid(of, n);
    const it = await this.storage.get(this.kind, this.project, id);
    if (!it) throw new UserError(`no version ${n} of ${of}`);
    const v = VersionSchema.parse(it.data);
    const next = { ...v } as Version;
    const clean = name?.trim();
    if (clean) next.name = clean.slice(0, 120);
    else delete next.name;
    await this.storage.put(this.kind, this.project, id, next, { expected: it.version });
    return this.read(next);
  }

  /**
   * Keep the newest `keep` versions of an object, plus every named one (and
   * the newest, always); the rest go. Without a cap, nothing is deleted.
   */
  async prune(of: string, keep: number | undefined): Promise<number> {
    if (!keep || keep < 1) return 0;
    // Under the cap: nothing to read.
    if ((await this.storage.listIds(this.kind, this.project, { prefix: `${of}@` })).length <= keep) return 0;
    const all = await this.list(of);
    const cut = all.length - keep;
    let gone = 0;
    for (const v of all.slice(0, Math.max(0, cut))) {
      if (v.name) continue;
      if (await this.storage.delete(this.kind, this.project, this.vid(of, v.n))) gone++;
    }
    return gone;
  }
}

/**
 * Run a save's transaction, retrying when another client took the version
 * number first (the ops are rebuilt each time).
 */
export async function withVersion(storage: Storage, build: () => Promise<Op[]>, by?: string): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      return await storage.transact(await build(), by ? { by } : {});
    } catch (err) {
      const lost = err instanceof ConflictError && (err.kind === "view_version" || err.kind === "doc_version");
      if (!lost || n >= 5) throw err;
    }
  }
}
