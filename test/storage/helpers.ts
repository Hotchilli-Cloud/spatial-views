import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "../tmp.js";
import { join } from "node:path";
import pg from "pg";
import { inject } from "vitest";
import { FolderStore } from "../../src/core/storage/folder.js";
import { PostgresStore } from "../../src/core/storage/postgres.js";
import type { Storage } from "../../src/core/storage/types.js";

/** The test Postgres (see pg-global.ts), or "" when there is none. */
export const PG_URL = inject("pgUrl");

/** A new, empty database on the test Postgres; its URL. */
export async function freshDatabase(): Promise<string> {
  const name = `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client({ connectionString: PG_URL });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const u = new URL(PG_URL);
  u.pathname = `/${name}`;
  return u.toString();
}

export interface Backend {
  name: "folder" | "postgres";
  skip: boolean;
  /** A new, empty store, and how to throw it away. */
  make(): Promise<{ store: Storage; url?: string; home: string; done(): Promise<void> }>;
}

export const BACKENDS: Backend[] = [
  {
    name: "folder",
    skip: false,
    async make() {
      const home = await mkdtemp(join(tmpdir(), "sv-store-"));
      const store = new FolderStore({ home });
      return { store, home, done: () => rm(home, { recursive: true, force: true }) };
    },
  },
  {
    name: "postgres",
    skip: !PG_URL,
    async make() {
      const url = await freshDatabase();
      const store = await PostgresStore.connect({ url });
      // A home folder all the same: the per-machine hand-off (open.json) is always local.
      const home = await mkdtemp(join(tmpdir(), "sv-pg-home-"));
      return { store, url, home, done: async () => (await store.close(), await rm(home, { recursive: true, force: true })) };
    },
  },
];

/** Resolves with the changes seen once `pred` holds; fails after `ms`. */
export function until<T>(subscribe: (fn: (e: T) => void) => () => void, pred: (seen: T[]) => boolean, ms = 5000): Promise<T[]> {
  const seen: T[] = [];
  return new Promise((resolve, reject) => {
    let off = () => {};
    const t = setTimeout(() => (off(), reject(new Error(`timed out; saw ${JSON.stringify(seen)}`))), ms);
    off = subscribe((e) => {
      seen.push(e);
      if (pred(seen)) (clearTimeout(t), off(), resolve(seen));
    });
  });
}
