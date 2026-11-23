import { UserError } from "../errors.js";

/**
 * The Storage interface: every read and write of project data goes through it.
 * Two backends implement it: FolderStore (the default: one file per object under
 * the home folder) and PostgresStore (one row per object, for teams).
 *
 * An object is addressed by (kind, project, id). Its `data` is exactly what the
 * folder file holds: parsed JSON for the JSON kinds, the markdown text for
 * `doc` and `report`. Validation is the caller's (see ../storage.ts); a store
 * keeps what it is given.
 */
export const KINDS = [
  "project",
  "view",
  "view_version",
  "gap",
  "doc",
  "doc_version",
  "approval",
  "pins",
  "settings",
  "toolbox",
  "report",
] as const;
export type Kind = (typeof KINDS)[number];

/** Kinds whose data is markdown text, not JSON. */
export const TEXT_KINDS: ReadonlySet<Kind> = new Set(["doc", "report"]);

/** The single object of a one-per-project kind. */
export const SINGLETON_ID: Partial<Record<Kind, string>> = { pins: "pins", settings: "settings" };

export interface Item<T = unknown> {
  kind: Kind;
  project: string;
  id: string;
  data: T;
  /**
   * The object's version: opaque, compare by equality only. It changes on every
   * write. Postgres counts writes (1, 2, ...); the folder store hashes the file.
   */
  version: string;
  updated_at: string;
  updated_by?: string;
}

export interface WriteOptions {
  /**
   * Optimistic concurrency: the version the caller read. `undefined` writes
   * whatever is there; `null` only creates (the object must not exist yet);
   * a version only writes if the object is still at it. A miss is a ConflictError.
   */
  expected?: string | null;
  /** Who made the change (Postgres keeps it in updated_by). */
  by?: string;
}

export type Op =
  | { op: "put"; kind: Kind; project: string; id: string; data: unknown; expected?: string | null }
  | { op: "delete"; kind: Kind; project: string; id: string; expected?: string | null };

/** One change, from any client of the same store. */
export interface Change {
  kind: Kind;
  project: string;
  id: string;
  removed: boolean;
}

export interface Watch {
  /** Resolves once the watch is live (changes after this are reported). */
  ready: Promise<void>;
  close(): void;
}

export interface ListOptions {
  /** Only ids starting with this (doc versions of one doc: `<path>@`). */
  prefix?: string;
}

export interface Storage {
  readonly backend: "folder" | "postgres";
  get<T = unknown>(kind: Kind, project: string, id: string): Promise<Item<T> | null>;
  /** Every object of a kind in a project, by id. For `project`, `project` is ignored: every project. */
  list<T = unknown>(kind: Kind, project: string, opts?: ListOptions): Promise<Item<T>[]>;
  /** The ids only (no data read), sorted: cheap, for the next version number. */
  listIds(kind: Kind, project: string, opts?: ListOptions): Promise<string[]>;
  put<T = unknown>(kind: Kind, project: string, id: string, data: T, opts?: WriteOptions): Promise<Item<T>>;
  /** False when there was nothing to delete (and no version was expected). */
  delete(kind: Kind, project: string, id: string, opts?: WriteOptions): Promise<boolean>;
  /** All of the writes or none of them (an expected version that misses fails the lot). */
  transact(ops: Op[], opts?: { by?: string }): Promise<void>;
  /** A change stream: one project's changes, or every project's with `null`. */
  watch(project: string | null, fn: (c: Change) => void): Watch;
  close(): Promise<void>;
}

/** An expected version missed: someone else wrote first. Re-read and try again. */
export class ConflictError extends UserError {
  constructor(
    readonly kind: Kind,
    readonly project: string,
    readonly id: string,
  ) {
    super(`${kind} ${id} was changed by someone else; reload it and try again`);
  }
}

/** Read, change, write, retrying when another client wrote in between. */
export async function update<T>(
  storage: Storage,
  kind: Kind,
  project: string,
  id: string,
  change: (current: T | null) => T | Promise<T>,
  opts: { by?: string; tries?: number } = {},
): Promise<Item<T>> {
  for (let n = 1; ; n++) {
    const cur = await storage.get<T>(kind, project, id);
    const next = await change(cur ? cur.data : null);
    try {
      return await storage.put<T>(kind, project, id, next, { expected: cur ? cur.version : null, ...(opts.by ? { by: opts.by } : {}) });
    } catch (err) {
      if (!(err instanceof ConflictError) || n >= (opts.tries ?? 5)) throw err;
    }
  }
}

/** A JSON value with object keys sorted, so equal data has one text (hashes, comparisons). */
export function canonical(v: unknown): string {
  return JSON.stringify(sortKeys(v));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

const ID = /^[A-Za-z0-9_-]+$/;

/**
 * Ids are letters, digits, - and _; a doc id is a project-relative .md path; a doc version is `<path>@<n>`;
 * a View version is `<view id>@<n>`.
 */
export function checkId(kind: Kind, id: string): void {
  if (kind === "doc") {
    if (!/\.md$/i.test(id) || id.startsWith("/") || id.split("/").some((p) => p === ".." || p === "" || p === ".") || id.includes("\\"))
      throw new UserError(`${id}: a doc id is a relative .md path`);
    return;
  }
  if (kind === "doc_version") {
    const at = id.lastIndexOf("@");
    if (at < 1 || !/^\d+$/.test(id.slice(at + 1))) throw new UserError(`${id}: a doc version id is <path>@<n>`);
    checkId("doc", id.slice(0, at));
    return;
  }
  if (kind === "view_version") {
    const at = id.lastIndexOf("@");
    if (at < 1 || !/^\d+$/.test(id.slice(at + 1)) || !ID.test(id.slice(0, at))) throw new UserError(`${id}: a View version id is <view id>@<n>`);
    return;
  }
  if (kind === "report") {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id) || id.includes("..")) throw new UserError(`${id}: a report name is letters, digits, ., - and _`);
    return;
  }
  if (!ID.test(id)) throw new UserError(`${id}: an id is letters, digits, - and _`);
}
