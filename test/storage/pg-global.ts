import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "../tmp.js";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

/**
 * A throwaway local Postgres for the PostgresStore tests: initdb into a temp
 * folder, start it on a free 127.0.0.1 port (trust auth, nothing else can reach
 * it), and remove it all afterwards. SPATIAL_VIEWS_TEST_DATABASE_URL uses a
 * database you already have instead; with neither, the Postgres tests skip.
 */

function bin(name: string): string | null {
  const fromPath = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout?.trim();
  if (fromPath) return fromPath;
  const base = "/usr/lib/postgresql";
  if (!existsSync(base)) return null;
  for (const v of readdirSync(base).sort().reverse()) if (existsSync(join(base, v, "bin", name))) return join(base, v, "bin", name);
  return null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

export default async function setup(project: TestProject) {
  const given = process.env.SPATIAL_VIEWS_TEST_DATABASE_URL?.trim();
  if (given) {
    project.provide("pgUrl", given);
    return;
  }
  const initdb = bin("initdb");
  const postgres = bin("postgres");
  if (!initdb || !postgres || process.env.SPATIAL_VIEWS_TEST_PG === "0") {
    project.provide("pgUrl", "");
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "sv-pg-"));
  const data = join(dir, "data");
  const init = spawnSync(initdb, ["-D", data, "-A", "trust", "-U", "sv", "--no-sync", "-E", "UTF8"], { encoding: "utf8" });
  if (init.status !== 0) {
    await rm(dir, { recursive: true, force: true });
    throw new Error(`initdb failed: ${init.stderr}`);
  }
  const port = await freePort();
  const proc = spawn(postgres, ["-D", data, "-p", String(port), "-h", "127.0.0.1", "-k", dir, "-F", "-c", "fsync=off"], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  proc.stderr.on("data", (d) => (log += String(d)));
  const url = `postgres://sv@127.0.0.1:${port}/postgres`;
  const pg = (await import("pg")).default;
  for (let n = 0; ; n++) {
    const c = new pg.Client({ connectionString: url });
    try {
      await c.connect();
      await c.end();
      break;
    } catch {
      await c.end().catch(() => undefined);
      if (n > 100 || proc.exitCode !== null) throw new Error(`the test Postgres did not start: ${log}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  project.provide("pgUrl", url);
  return async () => {
    proc.kill("SIGINT");
    await new Promise((r) => (proc.exitCode !== null ? r(null) : proc.once("exit", r)));
    await rm(dir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
  }
}
