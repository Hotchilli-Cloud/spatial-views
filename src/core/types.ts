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

/** The tiers, top to bottom (see ModuleTypeSchema.tier). */
export const TIERS = ["client", "frontend", "edge", "api", "service", "worker", "data"] as const;
export const TIER_MAX = TIERS.length - 1;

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
  /**
   * The row it is drawn in, top to bottom, as an architect would: 0 client or
   * users, 1 frontend, 2 edge or gateway, 3 API, 4 service, 5 worker or queue,
   * 6 data. The auto-layout keeps each tier in its own row (empty tiers take no room).
   */
  tier: z.number().int().min(0).max(TIER_MAX).optional(),
  /** right: drawn in a column to the right of the rest (externals), not in a row. */
  side: z.enum(["right"]).optional(),
  properties: z.array(PropertyDefSchema).default([]),
});

export const ToolboxSchema = z.object({
  groups: z.array(z.object({ name: z.string().min(1), types: z.array(z.string()).default([]) })).default([]),
});

export type ColorToken = z.infer<typeof ColorTokenSchema>;
export type PropertyDef = z.infer<typeof PropertyDefSchema>;
export type PropertyValue = z.infer<typeof PropertyValueSchema>;
export type ModuleType = z.infer<typeof ModuleTypeSchema>;
export type ToolboxFile = z.infer<typeof ToolboxSchema>;

/** The Toolbox as the canvas draws it: groups of types, in order. */
export interface Toolbox {
  groups: { name: string; types: ModuleType[] }[];
  types: ModuleType[];
}

/** The package's own toolbox/ folder (the defaults). */
export const BUILTIN_DIR = fileURLToPath(new URL("../../toolbox/", import.meta.url));

/** A type as written in YAML: the id comes from the file name when it is left out. */
export function parseType(text: string, id: string): ModuleType {
  const raw = (parse(text) ?? {}) as Record<string, unknown>;
  return ModuleTypeSchema.parse({ ...raw, id: raw.id ?? id });
}

async function readTypesIn(dir: string): Promise<ModuleType[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml")).sort();
  const out: ModuleType[] = [];
  for (const f of files) {
    try {
      out.push(parseType(await readFile(join(dir, f), "utf8"), f.replace(/\.ya?ml$/, "")));
    } catch {
      // A broken file is left out; the rest still load.
    }
  }
  return out;
}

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

/** The Toolbox: the project's toolbox.yaml, else the default one; types in no group go under "Custom". */
export async function loadToolbox(dataDir: string | null, builtinDir = BUILTIN_DIR): Promise<Toolbox> {
  const types = await loadTypes(dataDir, builtinDir);
  const byId = new Map(types.map((t) => [t.id, t]));
  const file = (dataDir && (await readToolboxFile(join(dataDir, "toolbox.yaml")))) || (await readToolboxFile(join(builtinDir, "toolbox.yaml"))) || { groups: [] };
  const used = new Set<string>();
  const groups = file.groups
    .map((g) => ({
      name: g.name,
      types: g.types.flatMap((id) => {
        const t = byId.get(id);
        if (!t || used.has(id)) return [];
        used.add(id);
        return [t];
      }),
    }))
    .filter((g) => g.types.length);
  const rest = types.filter((t) => !used.has(t.id));
  if (rest.length) groups.push({ name: "Custom", types: rest });
  return { groups, types };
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

const slug = (name: string) =>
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
  if (group) {
    const own = join(dataDir, "toolbox.yaml");
    const file = (await readToolboxFile(own)) ?? (await readToolboxFile(join(builtinDir, "toolbox.yaml"))) ?? { groups: [] };
    const groups = file.groups.map((g) => ({ ...g, types: g.types.filter((t) => t !== id) }));
    const g = groups.find((x) => x.name.toLowerCase() === group.toLowerCase());
    if (g) g.types.push(id);
    else groups.push({ name: group, types: [id] });
    await writeFile(own, stringify({ groups }), "utf8");
  }
  return type;
}
