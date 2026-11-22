import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { UserError } from "../errors.js";
import {
  checkId,
  ConflictError,
  KINDS,
  type Change,
  type Item,
  type Kind,
  type ListOptions,
  type Op,
  type Storage,
  type Watch,
  type WriteOptions,
} from "./types.js";

/**
 * PostgresStore: one row per object, for teams. Every table has id, project_id,
 * a jsonb `data` column (exactly the folder file's JSON; a doc's or report's
 * markdown as a JSON string), version, updated_at and updated_by.
 * Live updates come from LISTEN/NOTIFY (a trigger on every table), so several
 * canvases and MCP servers on one database stay in sync.
 *
 * The connection URL holds a password: it is never logged, and never put in an
 * error message (see describeUrl).
 */

const TABLE: Record<Kind, string> = {
  project: "projects",
  view: "views",
  view_version: "view_versions",
  gap: "gaps",
  doc: "docs",
  doc_version: "doc_versions",
  approval: "approvals",
  pins: "pins",
  settings: "settings",
  toolbox: "toolboxes",
  report: "reports",
};
const KIND_OF = Object.fromEntries(KINDS.map((k) => [TABLE[k], k])) as Record<string, Kind>;
export const CHANNEL = "spatial_views";

/** The SQL migrations: `migrations/postgres/*.sql` in the package (three levels up from src/ or dist/core/storage/). */
export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "migrations", "postgres");

/** Where a database is, for messages: `host:port/db`, never the user or password. */
export function describeUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname || u.searchParams.get("host") || "localhost";
    return `${host}${u.port ? `:${u.port}` : ""}${u.pathname && u.pathname !== "/" ? u.pathname : ""}`;
  } catch {
    return "the configured database";
  }
}

interface Row {
  id: string;
  project_id: string;
  data: unknown;
  version: number;
  updated_at: Date;
  updated_by: string | null;
}

const item = <T>(kind: Kind, r: Row): Item<T> => ({
  kind,
  project: r.project_id,
  id: r.id,
  data: r.data as T,
  version: String(r.version),
  updated_at: r.updated_at.toISOString(),
  ...(r.updated_by ? { updated_by: r.updated_by } : {}),
});

const expectedInt = (v: string) => (/^\d+$/.test(v) ? Number(v) : -1);

type Q = Pick<pg.PoolClient, "query">;

export interface PostgresOptions {
  url: string;
  /** Pool size (default 5). */
  max?: number;
}

export class PostgresStore implements Storage {
  readonly backend = "postgres" as const;
  readonly where: string;
  private readonly pool: pg.Pool;
  private listener: pg.Client | null = null;
  private listening: Promise<void> | null = null;
  private watchers = new Set<{ project: string | null; fn: (c: Change) => void }>();
  private closed = false;
  private retry: NodeJS.Timeout | null = null;

  private constructor(private readonly opts: PostgresOptions) {
    this.where = describeUrl(opts.url);
    this.pool = new pg.Pool({ connectionString: opts.url, max: opts.max ?? 5 });
    // An idle client's error (the server restarted) must not crash the process.
    this.pool.on("error", () => undefined);
  }

  /** Connect, and bring the schema up to date. */
  static async connect(opts: PostgresOptions): Promise<PostgresStore> {
    const s = new PostgresStore(opts);
    try {
      await migrate(s.pool);
    } catch (err) {
      await s.pool.end().catch(() => undefined);
      throw new UserError(`could not open Postgres at ${s.where}: ${safeMessage(err)}`);
    }
    return s;
  }

  async get<T = unknown>(kind: Kind, project: string, id: string): Promise<Item<T> | null> {
    checkId(kind, id);
    const r = await this.pool.query<Row>(`SELECT * FROM ${TABLE[kind]} WHERE project_id = $1 AND id = $2`, [project, id]);
    return r.rows[0] ? item<T>(kind, r.rows[0]) : null;
  }

  async list<T = unknown>(kind: Kind, project: string, opts: ListOptions = {}): Promise<Item<T>[]> {
    const args: unknown[] = [];
    const where: string[] = [];
    if (kind !== "project") where.push(`project_id = $${args.push(project)}`);
    if (opts.prefix) where.push(`starts_with(id, $${args.push(opts.prefix)})`);
    const r = await this.pool.query<Row>(
      `SELECT * FROM ${TABLE[kind]} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id COLLATE "C"`,
      args,
    );
    return r.rows.map((row) => item<T>(kind, row));
  }

  async listIds(kind: Kind, project: string, opts: ListOptions = {}): Promise<string[]> {
    const args: unknown[] = [];
    const where: string[] = [];
    if (kind !== "project") where.push(`project_id = $${args.push(project)}`);
    if (opts.prefix) where.push(`starts_with(id, $${args.push(opts.prefix)})`);
    const r = await this.pool.query<{ id: string }>(
      `SELECT id FROM ${TABLE[kind]} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id COLLATE "C"`,
      args,
    );
    return r.rows.map((row) => row.id);
  }

  private async putOn<T>(q: Q, kind: Kind, project: string, id: string, data: T, expected: string | null | undefined, by?: string): Promise<Item<T>> {
    checkId(kind, id);
    if (kind === "project" && id !== project) throw new TypeError("a project's id is its slug");
    const t = TABLE[kind];
    const json = JSON.stringify(data);
    const who = by ?? null;
    let r: pg.QueryResult<Row>;
    if (expected === undefined)
      r = await q.query<Row>(
        `INSERT INTO ${t} AS t (id, project_id, data, updated_by) VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT ${kind === "project" ? "(id)" : "(project_id, id)"} DO UPDATE
           SET data = EXCLUDED.data, version = t.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
         RETURNING *`,
        [id, project, json, who],
      );
    else if (expected === null)
      r = await q.query<Row>(
        `INSERT INTO ${t} (id, project_id, data, updated_by) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT DO NOTHING RETURNING *`,
        [id, project, json, who],
      );
    else
      r = await q.query<Row>(
        `UPDATE ${t} SET data = $3::jsonb, version = version + 1, updated_at = now(), updated_by = $4
         WHERE project_id = $2 AND id = $1 AND version = $5 RETURNING *`,
        [id, project, json, who, expectedInt(expected)],
      );
    if (!r.rows[0]) throw new ConflictError(kind, project, id);
    return item<T>(kind, r.rows[0]);
  }

  private async deleteOn(q: Q, kind: Kind, project: string, id: string, expected: string | null | undefined): Promise<boolean> {
    checkId(kind, id);
    const t = TABLE[kind];
    if (expected === null) {
      const r = await q.query(`SELECT 1 FROM ${t} WHERE project_id = $1 AND id = $2`, [project, id]);
      if (r.rowCount) throw new ConflictError(kind, project, id);
      return false;
    }
    const r =
      expected === undefined
        ? await q.query(`DELETE FROM ${t} WHERE project_id = $1 AND id = $2`, [project, id])
        : await q.query(`DELETE FROM ${t} WHERE project_id = $1 AND id = $2 AND version = $3`, [project, id, expectedInt(expected)]);
    if (expected !== undefined && !r.rowCount) throw new ConflictError(kind, project, id);
    return (r.rowCount ?? 0) > 0;
  }

  put<T = unknown>(kind: Kind, project: string, id: string, data: T, opts: WriteOptions = {}): Promise<Item<T>> {
    return this.putOn(this.pool, kind, project, id, data, opts.expected, opts.by);
  }

  delete(kind: Kind, project: string, id: string, opts: WriteOptions = {}): Promise<boolean> {
    return this.deleteOn(this.pool, kind, project, id, opts.expected);
  }

  async transact(ops: Op[], opts: { by?: string } = {}): Promise<void> {
    if (!ops.length) return;
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      for (const o of ops) {
        if (o.op === "put") await this.putOn(c, o.kind, o.project, o.id, o.data, o.expected, opts.by);
        else await this.deleteOn(c, o.kind, o.project, o.id, o.expected);
      }
      await c.query("COMMIT");
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  // ---- LISTEN / NOTIFY --------------------------------------------------------------

  private listen(): Promise<void> {
    if (this.listening) return this.listening;
    const client = new pg.Client({ connectionString: this.opts.url });
    this.listener = client;
    const again = () => {
      if (this.listener !== client) return;
      this.listener = null;
      this.listening = null;
      client.end().catch(() => undefined);
      if (this.closed || !this.watchers.size) return;
      // The server went away: reconnect, and keep the watches.
      this.retry = setTimeout(() => void this.listen().catch(() => again()), 1000);
      this.retry.unref?.();
    };
    client.on("error", again);
    client.on("end", again);
    client.on("notification", (n) => {
      if (n.channel !== CHANNEL || !n.payload) return;
      let p: { table?: string; project?: string; id?: string; removed?: boolean };
      try {
        p = JSON.parse(n.payload);
      } catch {
        return;
      }
      const kind = p.table ? KIND_OF[p.table] : undefined;
      if (!kind || typeof p.project !== "string" || typeof p.id !== "string") return;
      const c: Change = { kind, project: p.project, id: p.id, removed: p.removed === true };
      for (const w of this.watchers) if (w.project === null || w.project === c.project) w.fn(c);
    });
    this.listening = client
      .connect()
      .then(() => client.query(`LISTEN ${CHANNEL}`))
      .then(() => undefined)
      .catch((err) => {
        again();
        throw new UserError(`could not listen on Postgres at ${this.where}: ${safeMessage(err)}`);
      });
    return this.listening;
  }

  watch(project: string | null, fn: (c: Change) => void): Watch {
    const w = { project, fn };
    this.watchers.add(w);
    const ready = this.listen();
    ready.catch(() => undefined);
    return {
      ready,
      close: () => {
        this.watchers.delete(w);
        if (!this.watchers.size && this.listener) {
          const l = this.listener;
          this.listener = null;
          this.listening = null;
          l.end().catch(() => undefined);
        }
      },
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    this.watchers.clear();
    const l = this.listener;
    this.listener = null;
    this.listening = null;
    await l?.end().catch(() => undefined);
    await this.pool.end().catch(() => undefined);
  }
}

/** A driver error's message, without anything that could hold the URL. */
function safeMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/postgres(ql)?:\/\/\S+/gi, "<url>");
}

/** Apply every migration not yet applied, in name order, one transaction each. */
export async function migrate(pool: pg.Pool, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const c = await pool.connect();
  const applied: string[] = [];
  try {
    // One migrator at a time across every client of the database.
    await c.query("SELECT pg_advisory_lock(hashtext('spatial_views_migrations'))");
    await c.query("CREATE TABLE IF NOT EXISTS spatial_views_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await c.query<{ name: string }>("SELECT name FROM spatial_views_migrations")).rows.map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(join(dir, f), "utf8");
      await c.query("BEGIN");
      try {
        await c.query(sql);
        await c.query("INSERT INTO spatial_views_migrations (name) VALUES ($1)", [f]);
        await c.query("COMMIT");
        applied.push(f);
      } catch (err) {
        await c.query("ROLLBACK").catch(() => undefined);
        throw err;
      }
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock(hashtext('spatial_views_migrations'))").catch(() => undefined);
    c.release();
  }
  return applied;
}
