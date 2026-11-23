import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { UserError } from "./errors.js";
import { BUILTIN_DIR } from "./types.js";

/**
 * A Project panel doc type (`toolboxes/types/docs/<id>.yaml`, or the project's
 * `<data>/types/docs/<id>.yaml`, same id replaces): PRD, MDD, Gap, a plain doc.
 * (The Docs toolbox's types, dropped on a module, are toolbox YAML: see types.ts.)
 * A new doc is made from its markdown template ({{title}}, {{date}}) in its folder.
 */
export const DocTypeSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().default("file-text"),
  /** Where new docs of this type go, under the project (default docs). */
  folder: z
    .string()
    .regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/, "a folder is a relative path like docs or specs/prd")
    .default("docs"),
  /** The title a new doc gets until a person renames it. */
  title: z.string().default("New doc"),
  template: z.string().default("# {{title}}\n"),
});
export type DocType = z.infer<typeof DocTypeSchema>;

export function parseDocType(text: string, id: string): DocType {
  const raw = (parse(text) ?? {}) as Record<string, unknown>;
  return DocTypeSchema.parse({ ...raw, id: raw.id ?? id });
}

async function readDir(dir: string): Promise<DocType[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => /\.ya?ml$/.test(f)).sort();
  const out: DocType[] = [];
  for (const f of files) {
    try {
      out.push(parseDocType(await readFile(join(dir, f), "utf8"), f.replace(/\.ya?ml$/, "")));
    } catch {
      // A broken file is left out; the rest still load.
    }
  }
  return out;
}

/** The order the built-in doc types are offered in. */
const ORDER = ["prd", "mdd", "gap", "plain"];

/** Every doc type: the built-in ones, then the project's (same id replaces). */
export async function loadDocTypes(dataDir: string | null, builtinDir = BUILTIN_DIR): Promise<DocType[]> {
  const byId = new Map<string, DocType>();
  for (const t of await readDir(join(builtinDir, "types", "docs"))) byId.set(t.id, t);
  if (dataDir) for (const t of await readDir(join(dataDir, "types", "docs"))) byId.set(t.id, t);
  const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
  return [...byId.values()].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

export function findDocType(types: readonly DocType[], ref: string): DocType {
  const hit = types.find((t) => t.id === ref) ?? types.find((t) => t.name.toLowerCase() === ref.toLowerCase());
  if (!hit) throw new UserError(`no doc type "${ref}" (${types.map((t) => t.id).join(", ")})`);
  return hit;
}

/** Fill a template's {{title}} and {{date}} (unknown names are left as they are). */
export function fillTemplate(template: string, vars: { title: string; date?: string }): string {
  const values: Record<string, string> = { title: vars.title, date: vars.date ?? new Date().toISOString().slice(0, 10) };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k: string) => values[k] ?? all);
}

/** A file or id name from a title: lower case, words joined by dashes. */
export function slugOf(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60)
      .replace(/^-|-$/g, "") || "untitled"
  );
}
