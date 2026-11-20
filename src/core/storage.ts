import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ViewSchema, summarize, type View, type ViewSummary } from "./schema.js";

export class NotFoundError extends Error {}

/** Views live one per file in `<repo>/.spatial/views/<id>.json`. */
export class ViewStore {
  readonly dir: string;

  constructor(repoRoot: string) {
    this.dir = join(repoRoot, ".spatial", "views");
  }

  private path(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new NotFoundError(`no View ${id}`);
    return join(this.dir, `${id}.json`);
  }

  async listViews(): Promise<View[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }
    const views: View[] = [];
    for (const f of files.filter((f) => f.endsWith(".json")).sort()) {
      try {
        views.push(await this.get(f.slice(0, -5)));
      } catch {
        // A broken file is left alone; it must not hide the other Views.
      }
    }
    return views;
  }

  async list(): Promise<ViewSummary[]> {
    return (await this.listViews()).map(summarize);
  }

  async get(id: string): Promise<View> {
    let raw: string;
    try {
      raw = await readFile(this.path(id), "utf8");
    } catch {
      throw new NotFoundError(`no View ${id}`);
    }
    return ViewSchema.parse(JSON.parse(raw));
  }

  async has(id: string): Promise<boolean> {
    try {
      await this.get(id);
      return true;
    } catch {
      return false;
    }
  }

  /** Validate and write (temp file then rename), 2-space JSON so it diffs cleanly. */
  async save(view: View): Promise<View> {
    const clean = ViewSchema.parse(view);
    await mkdir(this.dir, { recursive: true });
    const file = this.path(clean.id);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(clean, null, 2) + "\n", "utf8");
    await rename(tmp, file);
    return clean;
  }
}
