import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "../tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApiHandler } from "../../src/core/api.js";
import { Session } from "../../src/core/home.js";
import { configFile, openStorage, readStorageConfig, storageInfo, writeStorageConfig } from "../../src/core/storage/config.js";
import { FolderStore } from "../../src/core/storage/folder.js";

const SECRET = "s3cr3t-" + Math.random().toString(36).slice(2);
const URL_WITH_SECRET = `postgres://team:${SECRET}@db.example.internal:5432/spatial`;

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sv-cfg-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("Settings → Storage", () => {
  it("defaults to the folder store", async () => {
    expect(await readStorageConfig(home, {})).toEqual({ kind: "folder", from: "default" });
    expect(await openStorage(home, {})).toBeInstanceOf(FolderStore);
  });

  it("saves the choice owner-only, and keeps a saved URL when none is given", async () => {
    await writeStorageConfig(home, { kind: "postgres", url: URL_WITH_SECRET });
    if (process.platform !== "win32") expect((await stat(configFile(home))).mode & 0o777).toBe(0o600);
    expect(await readStorageConfig(home, {})).toEqual({ kind: "postgres", url: URL_WITH_SECRET, from: "config" });
    await writeStorageConfig(home, { kind: "postgres" });
    expect((await readStorageConfig(home, {})).url).toBe(URL_WITH_SECRET);
    await writeStorageConfig(home, { kind: "folder" });
    expect(JSON.parse(await readFile(configFile(home), "utf8"))).toEqual({ storage: { kind: "folder" } });
    await expect(writeStorageConfig(home, { kind: "postgres", url: "mysql://x" })).rejects.toThrow(/postgres:\/\//);
  });

  it("lets the environment override the file", async () => {
    await writeStorageConfig(home, { kind: "folder" });
    const env = { SPATIAL_VIEWS_STORAGE: "postgres", SPATIAL_VIEWS_DATABASE_URL: URL_WITH_SECRET };
    expect(await readStorageConfig(home, env)).toEqual({ kind: "postgres", url: URL_WITH_SECRET, from: "env" });
    await expect(readStorageConfig(home, { SPATIAL_VIEWS_STORAGE: "mongo" })).rejects.toThrow(/folder or postgres/);
    await expect(openStorage(home, { SPATIAL_VIEWS_STORAGE: "postgres" })).rejects.toThrow(/no database URL/);
  });

  it("never shows the URL, only where it points", async () => {
    const info = storageInfo({ kind: "postgres", url: URL_WITH_SECRET, from: "config" });
    expect(info).toEqual({ kind: "postgres", from: "config", url_set: true, where: "db.example.internal:5432/spatial" });
    expect(JSON.stringify(info)).not.toContain(SECRET);
  });

  describe("the API", () => {
    let server: Server;
    let base: string;
    beforeEach(async () => {
      const api = createApiHandler(new Session({ home }), undefined, { home, env: {}, running: "folder" });
      server = createServer(async (req, res) => {
        if (!(await api(req, res))) res.writeHead(404).end();
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterEach(() => new Promise<void>((r) => server.close(() => r())));

    it("saves the choice and answers without the URL", async () => {
      expect(await (await fetch(`${base}/api/storage`)).json()).toEqual({ kind: "folder", from: "default", url_set: false, running: "folder" });
      const put = await fetch(`${base}/api/storage`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "postgres", url: URL_WITH_SECRET }),
      });
      const text = await put.text();
      expect(put.status).toBe(200);
      expect(text).not.toContain(SECRET);
      expect(JSON.parse(text)).toEqual({ kind: "postgres", from: "config", url_set: true, where: "db.example.internal:5432/spatial", running: "folder" });
      const bad = await fetch(`${base}/api/storage`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "postgres" , url: "nope" }) });
      expect(bad.status).toBe(400);
      expect(await bad.text()).not.toContain(SECRET);
    });
  });
});
