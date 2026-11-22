import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { DEFAULT_SOURCES } from "./docs.js";
import { UserError } from "./errors.js";
import { resolveDocPath, ProjectStore } from "./project.js";
import type { Module, Pin, View } from "./schema.js";
import type { Spatial } from "./storage.js";
import { fillTemplate, findDocType, loadDocTypes, slug, type DocType, type ToolboxDirs } from "./types.js";

export interface NewDoc {
  /** The doc's path, as pins and the Docs panel use it. */
  path: string;
  type: DocType;
  title: string;
  /** The pin that was added, when the doc was made for a module or a View. */
  pin?: Pin;
}

const exists = async (abs: string) => !!(await stat(abs).catch(() => null));

/**
 * Make a doc from a doc type's template (a toolbox's docs) and pin it to a
 * module or a View. In a repo it goes in the type's folder (docs/ by default),
 * named from the title; in a project (home mode) it goes in the project's
 * reports. An existing file is never overwritten: the name gets -2, -3...
 */
export async function createDoc(
  spatial: Spatial,
  input: { type: string; title?: string; path?: string; view?: View; module?: Module; dirs?: ToolboxDirs },
): Promise<NewDoc> {
  const type = findDocType(await loadDocTypes(spatial.dataDir, input.dirs), input.type);
  const owner = input.module?.name ?? input.view?.name ?? "";
  const title =
    input.title?.trim() ||
    fillTemplate(type.title, { type: type.name, module: owner, view: input.view?.name ?? "" }).replace(/\s+/g, " ").trim() ||
    type.name;
  const text = fillTemplate(type.template, { title, module: input.module?.name ?? "", view: input.view?.name ?? "" });

  let path: string;
  if (spatial.mode === "home") {
    const store = ProjectStore.of(spatial);
    const base = slug(input.path?.replace(/\.md$/i, "") ?? title);
    let name = base;
    for (let n = 2; await exists(await store.reportPath(name)); n++) name = `${base}-${n}`;
    path = await store.saveReport(name, text);
  } else {
    let rel: string;
    if (input.path) {
      rel = input.path.trim();
      if (!rel.toLowerCase().endsWith(".md")) throw new UserError(`${rel}: a doc is a .md file`);
      const doc = await resolveDocPath(spatial, rel);
      if (doc.source) throw new UserError(`${rel}: new docs go in the repo, not in a source`);
      if (await exists(doc.abs)) throw new UserError(`${doc.rel} already exists`);
      rel = doc.rel;
    } else {
      const base = `${type.folder}/${slug(title)}`;
      rel = `${base}.md`;
      for (let n = 2; await exists((await resolveDocPath(spatial, rel)).abs); n++) rel = `${base}-${n}.md`;
    }
    const doc = await resolveDocPath(spatial, rel);
    await mkdir(dirname(doc.abs), { recursive: true });
    await writeFile(doc.abs, text.endsWith("\n") ? text : `${text}\n`, { encoding: "utf8", flag: "wx" });
    path = doc.rel;
    // A folder outside docs/ and openspec/ becomes a doc source, so the Docs panel lists it.
    const top = path.split("/")[0]!;
    if (path.includes("/") && !DEFAULT_SOURCES.includes(top)) await spatial.pins.addSource(top);
  }

  let pin: Pin | undefined;
  if (input.view && input.module) pin = { path, kind: "module", view_id: input.view.id, module_id: input.module.id };
  else if (input.view) pin = { path, kind: "view", view_id: input.view.id };
  if (pin) await spatial.pins.add(pin);
  return { path, type, title, ...(pin ? { pin } : {}) };
}
