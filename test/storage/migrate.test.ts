import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "../tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Session, Home } from "../../src/core/home.js";
import { ApprovalStore, Staging, writeSettings } from "../../src/core/approvals.js";
import { ProjectStore } from "../../src/core/project.js";
import { FolderStore } from "../../src/core/storage/folder.js";
import { census, migrateStore } from "../../src/core/storage/migrate.js";
import { PostgresStore } from "../../src/core/storage/postgres.js";
import { freshDatabase, PG_URL } from "./helpers.js";

const view = (id: string, name = id) => ({ id, name, type: "sub-view" as const, modules: [], connections: [] });

/** Every file under a folder with a hash of its bytes (and its mtime), to show the source is untouched. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string) => {
    for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(p);
      else {
        const body = await readFile(join(dir, p));
        out[p] = `${createHash("sha256").update(body).digest("hex")} ${(await stat(join(dir, p))).mtimeMs}`;
      }
    }
  };
  await walk("");
  return out;
}

describe.skipIf(!PG_URL)("migrate --to postgres|folder", () => {
  let home: string;
  let back: string;
  let pg: PostgresStore;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "sv-mig-"));
    back = await mkdtemp(join(tmpdir(), "sv-mig-back-"));
    pg = await PostgresStore.connect({ url: await freshDatabase() });
  });
  afterEach(async () => {
    await pg.close();
    await rm(home, { recursive: true, force: true });
    await rm(back, { recursive: true, force: true });
  });

  async function fill(): Promise<void> {
    const session = new Session({ home });
    for (const name of ["Shop Demo", "Second"]) {
      const ws = await session.create(name);
      await ws.spatial.views.save(view("checkout", `${name} checkout`));
      await ws.spatial.gaps.save({ id: "g1", title: "Pay", intent: "", view_id: "checkout", module_ids: [], state: "open" });
      await ws.spatial.docs.write("docs/prd.md", `# ${name}\n`);
      await ws.spatial.docs.write("docs/prd.md", `# ${name} v2\n`);
      await ProjectStore.of(ws.spatial).saveReport("audit-1", "# Audit\n");
      await writeSettings(ws.spatial, { ai_changes: "approval", follow: false });
      await ws.spatial.pins.add({ path: "reports/audit-1.md", kind: "view", view_id: "checkout" });
      const staged = ws.spatial.withStage(new Staging(ws.spatial, () => "cursor", () => "save_view"));
      // A change to approved content (a person saved checkout) waits in an Approval.
      await staged.views.save(view("checkout", `${name} checkout, renamed`));
      await ws.spatial.storage.put("toolbox", ws.slug, "shapes", { id: "shapes", items: ["box", "queue"] });
    }
  }

  it("copies every project to Postgres and back, checking counts and hashes, never touching the source", async () => {
    await fill();
    const folder = new FolderStore({ home });
    const before = await snapshot(home);

    const report = await migrateStore(folder, pg);
    expect(report.projects.map((p) => p.slug)).toEqual(["shop-demo", "second"]);
    const kinds = Object.fromEntries(report.projects[0]!.kinds.map((k) => [k.kind, k.count]));
    expect(kinds).toMatchObject({ project: 1, view: 2, gap: 1, doc: 1, doc_version: 2, approval: 1, pins: 1, settings: 1, toolbox: 1, report: 1 });
    expect(await snapshot(home)).toEqual(before);

    // The app runs on the copy: same projects, same Views, the Approval still pending.
    const onPg = new Session({ home, storage: pg });
    const ws = await onPg.use("shop-demo");
    expect((await ws.spatial.views.get("checkout")).name).toBe("Shop Demo checkout");
    expect(await ws.spatial.docs.read("docs/prd.md")).toBe("# Shop Demo v2\n");
    expect((await new ApprovalStore(ws.spatial).list())[0]!.status).toBe("pending");
    expect(await ProjectStore.of(ws.spatial).readReport("audit-1")).toBe("# Audit\n");

    // Running it again copies nothing: the target is never overwritten.
    await expect(migrateStore(folder, pg)).rejects.toThrow(/already has shop-demo, second/);
    expect(await snapshot(home)).toEqual(before);

    // And back to a new folder: the same objects, in the folder layout.
    const pgBefore = await census(pg, "shop-demo");
    const out = new FolderStore({ home: back });
    await migrateStore(pg, out);
    expect(await census(out, "shop-demo")).toEqual(pgBefore);
    expect(await census(out, "shop-demo")).toEqual(await census(folder, "shop-demo"));
    expect((await new Home(back).list()).map((p) => p.slug)).toEqual(["shop-demo", "second"]);
    const view1 = JSON.parse(await readFile(join(back, "projects", "shop-demo", "views", "checkout.json"), "utf8"));
    expect(view1).toEqual(JSON.parse(await readFile(join(home, "projects", "shop-demo", "views", "checkout.json"), "utf8")));
    expect(await readFile(join(back, "projects", "shop-demo", "docs", "prd.md"), "utf8")).toBe("# Shop Demo v2\n");
    expect(await readFile(join(back, "projects", "shop-demo", "reports", "audit-1.md"), "utf8")).toBe("# Audit\n");
  });

  it("copies nothing from an empty store", async () => {
    const r = await migrateStore(new FolderStore({ home }), pg);
    expect(r).toEqual({ projects: [], total: 0 });
  });
});
