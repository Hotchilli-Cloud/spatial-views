import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { UserError } from "../errors.js";
import { FolderStore, readText, writeJson } from "./folder.js";
import { describeUrl, PostgresStore } from "./postgres.js";
import type { Storage } from "./types.js";

/**
 * Which backend holds the projects (Settings → Storage):
 *   <home>/config.json  {"storage": {"kind": "folder" | "postgres", "url": "postgres://..."}}
 * or, over it, the environment:
 *   SPATIAL_VIEWS_STORAGE=folder|postgres   SPATIAL_VIEWS_DATABASE_URL=postgres://...
 *
 * config.json is written owner-only (it may hold a password). The URL is never
 * logged, sent to the canvas, or put in a message: describeUrl gives host/db.
 */

export const StorageKindSchema = z.enum(["folder", "postgres"]);
export type StorageKind = z.infer<typeof StorageKindSchema>;

const ConfigSchema = z.object({
  storage: z.object({ kind: StorageKindSchema.default("folder"), url: z.string().optional() }).default({ kind: "folder" }),
});

export interface StorageConfig {
  kind: StorageKind;
  url?: string;
  /** Where the choice came from. */
  from: "env" | "config" | "default";
}

/** What the canvas may see of the config: never the URL itself. */
export interface StorageInfo {
  kind: StorageKind;
  from: StorageConfig["from"];
  /** host:port/db of the database, when one is set. */
  where?: string;
  url_set: boolean;
}

export const configFile = (home: string) => join(home, "config.json");

async function readConfig(home: string): Promise<z.infer<typeof ConfigSchema>> {
  const raw = await readText(configFile(home));
  if (!raw) return ConfigSchema.parse({});
  try {
    return ConfigSchema.parse(JSON.parse(raw));
  } catch {
    return ConfigSchema.parse({});
  }
}

export async function readStorageConfig(home: string, env: NodeJS.ProcessEnv = process.env): Promise<StorageConfig> {
  const file = (await readConfig(home)).storage;
  const envKind = env.SPATIAL_VIEWS_STORAGE?.trim().toLowerCase();
  const envUrl = env.SPATIAL_VIEWS_DATABASE_URL?.trim();
  if (envKind) {
    const kind = StorageKindSchema.safeParse(envKind);
    if (!kind.success) throw new UserError(`SPATIAL_VIEWS_STORAGE is folder or postgres`);
    const url = envUrl || (kind.data === "postgres" ? file.url : undefined);
    return { kind: kind.data, ...(url ? { url } : {}), from: "env" };
  }
  if (envUrl && file.kind === "postgres") return { kind: "postgres", url: envUrl, from: "env" };
  const from = (await readText(configFile(home))) ? "config" : "default";
  return { kind: file.kind, ...(file.url ? { url: file.url } : {}), from };
}

export function storageInfo(c: StorageConfig): StorageInfo {
  return { kind: c.kind, from: c.from, url_set: !!c.url, ...(c.url ? { where: describeUrl(c.url) } : {}) };
}

/** Save the choice (takes effect when Spatial Views next starts). An omitted URL keeps the saved one. */
export async function writeStorageConfig(home: string, input: { kind: StorageKind; url?: string }): Promise<StorageConfig> {
  const cur = await readConfig(home);
  const url = input.url?.trim() || (input.kind === "postgres" ? cur.storage.url : undefined);
  if (input.kind === "postgres") {
    if (!url) throw new UserError("Postgres needs a database URL (postgres://host:5432/db, with its user and password)");
    if (!/^postgres(ql)?:\/\//i.test(url)) throw new UserError("the database URL starts postgres://");
  }
  const next = { ...cur, storage: { kind: input.kind, ...(url ? { url } : {}) } };
  await writeJson(configFile(home), next);
  await chmod(configFile(home), 0o600).catch(() => undefined);
  return { kind: input.kind, ...(url ? { url } : {}), from: "config" };
}

/** Open the configured backend. */
export async function openStorage(home: string, env: NodeJS.ProcessEnv = process.env): Promise<Storage> {
  const c = await readStorageConfig(home, env);
  if (c.kind === "folder") return new FolderStore({ home });
  if (!c.url) throw new UserError("storage is postgres but no database URL is set (SPATIAL_VIEWS_DATABASE_URL or Settings → Storage)");
  return PostgresStore.connect({ url: c.url });
}
