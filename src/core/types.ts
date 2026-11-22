import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { UserError } from "./errors.js";

/**
 * Module types and the Toolbox, in YAML.
 *
 * - `types/<id>.yaml`: one module type: name, a lucide icon, a colour token,
 *   a default size and a properties schema (name, type, default).
 * - `toolbox.yaml`: the Toolbox's groups and the types in each.
 *
 * The defaults ship in the package's `toolbox/` folder. A project adds its own
 * (or overrides one, by id) in its data folder: `<data>/types/*.yaml` and
 * `<data>/toolbox.yaml`. People and the AI (list_types, create_type) see the same.
 */

const Id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "a type id is lower-case letters, digits, - and _");

/** The colour tokens a type can use (the canvas maps each to a light and a dark colour). */
export const COLOR_TOKENS = ["slate", "gray", "blue", "indigo", "violet", "pink", "red", "orange", "amber", "green", "teal", "cyan"] as const;
export const ColorTokenSchema = z.enum(COLOR_TOKENS);

export const PropertyTypeSchema = z.enum(["string", "text", "number", "boolean", "enum", "url"]);
export const PropertyValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const PropertyDefSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, "a property name is lower_snake_case"),
  label: z.string().optional(),
  type: PropertyTypeSchema.default("string"),
  default: PropertyValueSchema.optional(),
  /** The choices, for type enum. */
  options: z.array(z.string()).optional(),
});

export const SizeSchema = z.object({ w: z.number().min(60).max(600), h: z.number().min(28).max(400) });

export const ModuleTypeSchema = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  /** A lucide icon name, e.g. database, server, shield-check (https://lucide.dev/icons). */
  icon: z.string().default("box"),
  color: ColorTokenSchema.default("slate"),
  size: SizeSchema.default({ w: 170, h: 48 }),
  properties: z.array(PropertyDefSchema).default([]),
});

/**
 * A doc type (`types/docs/<id>.yaml`): a PRD, an SDD, an ADR... Dropping one on
 * a module makes a doc from its markdown template and pins it there. The
 * template may use {{title}}, {{module}}, {{view}} and {{date}}.
 */
export const DocTypeSchema = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().default("file-text"),
  color: ColorTokenSchema.default("gray"),
  /** Where new docs of this type go, under the repo (default docs/). */
  folder: z
    .string()
    .regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/, "a folder is a repo-relative path like docs or docs/adr")
    .default("docs"),
  /** The title a new doc gets, before a person renames it ({{module}}, {{view}}, {{type}}). */
  title: z.string().default("{{module}} {{type}}"),
  template: z.string().default("# {{title}}\n"),
});

export const ToolboxSchema = z.object({
  groups: z
    .array(
      z.object({
        name: z.string().min(1),
        /** The group's lucide icon in the Toolbox bar. */
        icon: z.string().optional(),
        types: z.array(z.string()).default([]),
        /** Doc types (types/docs/*.yaml) in this group. */
        docs: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

export type ColorToken = z.infer<typeof ColorTokenSchema>;
export type PropertyDef = z.infer<typeof PropertyDefSchema>;
export type PropertyValue = z.infer<typeof PropertyValueSchema>;
export type ModuleType = z.infer<typeof ModuleTypeSchema>;
export type ToolboxFile = z.infer<typeof ToolboxSchema>;
export type DocType = z.infer<typeof DocTypeSchema>;

export interface ToolboxGroup {
  name: string;
  /** A lucide icon name for the group's button in the Toolbox bar. */
  icon: string;
  types: ModuleType[];
  docs: DocType[];
}

/** The Toolbox as the canvas draws it: groups of module types and doc types, in order. */
export interface Toolbox {
  groups: ToolboxGroup[];
  types: ModuleType[];
  docs: DocType[];
}

/** A group's icon when toolbox.yaml gives none. */
const GROUP_ICONS: Record<string, string> = {
  services: "server",
  data: "database",
  messaging: "message-square",
  external: "globe",
  docs: "file-text",
  custom: "shapes",
};
const groupIcon = (name: string, icon?: string) => icon ?? GROUP_ICONS[name.toLowerCase()] ?? "shapes";

/** The package's own toolbox/ folder (the defaults). */
export const BUILTIN_DIR = fileURLToPath(new URL("../../toolbox/", import.meta.url));

/** A type as written in YAML: the id comes from the file name when it is left out. */
export function parseType(text: string, id: string): ModuleType {
  const raw = (parse(text) ?? {}) as Record<string, unknown>;
  return ModuleTypeSchema.parse({ ...raw, id: raw.id ?? id });
}

/** A doc type as written in YAML: the id comes from the file name when it is left out. */
export function parseDocType(text: string, id: string): DocType {
  const raw = (parse(text) ?? {}) as Record<string, unknown>;
  return DocTypeSchema.parse({ ...raw, id: raw.id ?? id });
}

async function readYamlIn<T>(dir: string, read: (text: string, id: string) => T): Promise<T[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml")).sort();
  const out: T[] = [];
  for (const f of files) {
    try {
      out.push(read(await readFile(join(dir, f), "utf8"), f.replace(/\.ya?ml$/, "")));
    } catch {
      // A broken file is left out; the rest still load.
    }
  }
  return out;
}
const readTypesIn = (dir: string) => readYamlIn(dir, parseType);

async function readToolboxFile(file: string): Promise<ToolboxFile | null> {
  const text = await readFile(file, "utf8").catch(() => null);
  if (text == null) return null;
  try {
    return ToolboxSchema.parse(parse(text) ?? {});
  } catch {
    return null;
  }
}

/** Every module type: the defaults, then the project's (a project type replaces a default with the same id). */
export async function loadTypes(dataDir: string | null, builtinDir = BUILTIN_DIR): Promise<ModuleType[]> {
  const byId = new Map<string, ModuleType>();
  for (const t of await readTypesIn(join(builtinDir, "types"))) byId.set(t.id, t);
  if (dataDir) for (const t of await readTypesIn(join(dataDir, "types"))) byId.set(t.id, t);
  return [...byId.values()];
}

/** Every doc type: the defaults (toolbox/types/docs), then the project's (<data>/types/docs; same id replaces). */
export async function loadDocTypes(dataDir: string | null, builtinDir = BUILTIN_DIR): Promise<DocType[]> {
  const byId = new Map<string, DocType>();
  for (const t of await readYamlIn(join(builtinDir, "types", "docs"), parseDocType)) byId.set(t.id, t);
  if (dataDir) for (const t of await readYamlIn(join(dataDir, "types", "docs"), parseDocType)) byId.set(t.id, t);
  return [...byId.values()];
}

/**
 * The Toolbox: the project's toolbox.yaml, else the default one. Module types
 * in no group go under "Custom"; doc types in no group go under "Docs".
 */
export async function loadToolbox(dataDir: string | null, builtinDir = BUILTIN_DIR): Promise<Toolbox> {
  const types = await loadTypes(dataDir, builtinDir);
  const docs = await loadDocTypes(dataDir, builtinDir);
  const byId = new Map(types.map((t) => [t.id, t]));
  const docById = new Map(docs.map((t) => [t.id, t]));
  const file = (dataDir && (await readToolboxFile(join(dataDir, "toolbox.yaml")))) || (await readToolboxFile(join(builtinDir, "toolbox.yaml"))) || { groups: [] };
  const used = new Set<string>();
  const usedDocs = new Set<string>();
  const pick = <T>(ids: string[], from: Map<string, T>, seen: Set<string>) =>
    ids.flatMap((id) => {
      const t = from.get(id);
      if (!t || seen.has(id)) return [];
      seen.add(id);
      return [t];
    });
  const groups: ToolboxGroup[] = file.groups
    .map((g) => ({ name: g.name, icon: groupIcon(g.name, g.icon), types: pick(g.types, byId, used), docs: pick(g.docs, docById, usedDocs) }))
    .filter((g) => g.types.length || g.docs.length);
  const rest = types.filter((t) => !used.has(t.id));
  if (rest.length) groups.push({ name: "Custom", icon: groupIcon("Custom"), types: rest, docs: [] });
  const restDocs = docs.filter((t) => !usedDocs.has(t.id));
  if (restDocs.length) {
    const home = groups.find((g) => g.name.toLowerCase() === "docs");
    if (home) home.docs.push(...restDocs);
    else groups.push({ name: "Docs", icon: groupIcon("Docs"), types: [], docs: restDocs });
  }
  return { groups, types, docs };
}

/** A doc type by id or name (case-insensitive). */
export function findDocType(docs: readonly DocType[], ref: string): DocType {
  const hit = docs.find((t) => t.id === ref) ?? docs.find((t) => t.name.toLowerCase() === ref.toLowerCase());
  if (!hit) throw new UserError(`no doc type "${ref}"; list_types shows them (${docs.map((t) => t.id).join(", ")})`);
  return hit;
}

/** Fill a doc type's template: {{title}}, {{type}}, {{module}}, {{view}}, {{date}} (one pass; unknown names are left as they are). */
export function fillTemplate(template: string, vars: { title?: string; type?: string; module?: string; view?: string; date?: string }): string {
  const values: Record<string, string> = {
    title: vars.title ?? "",
    type: vars.type ?? "",
    module: vars.module ?? "",
    view: vars.view ?? "",
    date: vars.date ?? new Date().toISOString().slice(0, 10),
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k: string) => values[k] ?? all);
}

/** A type by id or name (case-insensitive). */
export function findType(types: readonly ModuleType[], ref: string): ModuleType {
  const hit = types.find((t) => t.id === ref) ?? types.find((t) => t.name.toLowerCase() === ref.toLowerCase());
  if (!hit) throw new UserError(`no module type "${ref}"; list_types shows them (${types.map((t) => t.id).join(", ")})`);
  return hit;
}

/** Check one module's property values against its type: unknown names and wrong kinds are refused. */
export function checkProperties(type: ModuleType | undefined, values: Record<string, PropertyValue>): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const [k, v] of Object.entries(values)) {
    const def = type?.properties.find((p) => p.name === k);
    if (!def) {
      // A property the type doesn't declare (or no type): kept as text, so nothing a person typed is lost.
      out[k] = typeof v === "string" ? v : String(v);
      continue;
    }
    if (def.type === "number") {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) throw new UserError(`${k} is a number`);
      out[k] = n;
    } else if (def.type === "boolean") {
      if (typeof v === "boolean") out[k] = v;
      else if (v === "true" || v === "false") out[k] = v === "true";
      else throw new UserError(`${k} is true or false`);
    } else if (def.type === "enum") {
      const s = String(v);
      if (def.options?.length && !def.options.includes(s)) throw new UserError(`${k} is one of ${def.options.join(", ")}`);
      out[k] = s;
    } else out[k] = String(v);
  }
  return out;
}

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "type";

/**
 * Add (or replace) a project type: `<data>/types/<id>.yaml`. With `group`, it
 * is also put in that Toolbox group (the project's toolbox.yaml is made from
 * the default one the first time).
 */
export async function createType(
  dataDir: string,
  input: Omit<z.input<typeof ModuleTypeSchema>, "id"> & { id?: string; group?: string },
  builtinDir = BUILTIN_DIR,
): Promise<ModuleType> {
  const { group, ...rest } = input;
  const type = ModuleTypeSchema.parse({ ...rest, id: rest.id ?? slug(rest.name) });
  const dir = join(dataDir, "types");
  await mkdir(dir, { recursive: true });
  const { id, ...body } = type;
  await writeFile(join(dir, `${id}.yaml`), stringify(body), "utf8");
  if (group) await putInGroup(dataDir, "types", id, group, builtinDir);
  return type;
}

/** Add (or replace) a project doc type: `<data>/types/docs/<id>.yaml`, and with `group`, put it in that group. */
export async function createDocType(
  dataDir: string,
  input: Omit<z.input<typeof DocTypeSchema>, "id"> & { id?: string; group?: string },
  builtinDir = BUILTIN_DIR,
): Promise<DocType> {
  const { group, ...rest } = input;
  const type = DocTypeSchema.parse({ ...rest, id: rest.id ?? slug(rest.name) });
  const dir = join(dataDir, "types", "docs");
  await mkdir(dir, { recursive: true });
  const { id, ...body } = type;
  await writeFile(join(dir, `${id}.yaml`), stringify(body), "utf8");
  if (group) await putInGroup(dataDir, "docs", id, group, builtinDir);
  return type;
}

/** Put a type in a Toolbox group (the project's toolbox.yaml is made from the default one the first time). */
async function putInGroup(dataDir: string, key: "types" | "docs", id: string, group: string, builtinDir: string) {
  const own = join(dataDir, "toolbox.yaml");
  const file = (await readToolboxFile(own)) ?? (await readToolboxFile(join(builtinDir, "toolbox.yaml"))) ?? { groups: [] };
  const groups = file.groups.map((g) => ({ ...g, [key]: g[key].filter((t) => t !== id) }));
  const g = groups.find((x) => x.name.toLowerCase() === group.toLowerCase());
  if (g) g[key].push(id);
  else groups.push({ name: group, types: key === "types" ? [id] : [], docs: key === "docs" ? [id] : [] });
  // Empty lists are left out, so the file stays as short as a person would write it.
  const tidy = groups.map(({ types, docs, ...g }) => ({ ...g, ...(types.length ? { types } : {}), ...(docs.length ? { docs } : {}) }));
  await writeFile(own, stringify({ groups: tidy }), "utf8");
}
