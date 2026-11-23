import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMap, isSeq, LineCounter, parseDocument, stringify, type Document } from "yaml";
import { z } from "zod";
import { UserError } from "./errors.js";

/**
 * Toolboxes, in YAML: one file per toolbox (`toolboxes/<id>.yaml`), holding its
 * module types and doc types. Each toolbox is one icon on the canvas's
 * right-hand bar.
 *
 * Load order (later files override or extend earlier ones, by id):
 *   1. built-in:  the package's toolboxes/ (Software, Cloud, AWS, Azure, Docs)
 *   2. user:      ~/SpatialViews/toolboxes/*.yaml     (SPATIAL_VIEWS_HOME moves it)
 *   3. project:   <project>/toolboxes/*.yaml          (the project's data folder: .spatial/ in a repo)
 *
 * A later file with the same toolbox id changes only the fields it gives; a
 * type with the same id (in that toolbox) likewise. So a user file with
 * `id: aws` and `types: [{ id: aws-ec2, icon: ./icons/ec2.svg }]` swaps one icon.
 * An icon is `lucide:<name>` (lucide.dev/icons) or `./icons/<file>.svg`,
 * relative to the YAML file. People and the AI (list_toolboxes, list_types,
 * create_type, create_toolbox) see the same toolboxes.
 */

const Id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "an id is lower-case letters, digits, - and _");

/** The colour tokens a type can use (the canvas maps each to a light and a dark colour). */
export const COLOR_TOKENS = ["slate", "gray", "blue", "indigo", "violet", "pink", "red", "orange", "amber", "green", "teal", "cyan"] as const;
export const ColorTokenSchema = z.enum(COLOR_TOKENS);

/** `lucide:<name>`, `./icons/<file>.svg` (next to the YAML), or a bare lucide name. */
export const IconSchema = z
  .string()
  .regex(
    /^(lucide:[a-z0-9]+(-[a-z0-9]+)*|\.\/([A-Za-z0-9_ -]+\/)*[A-Za-z0-9_ .-]+\.svg|[a-z0-9]+(-[a-z0-9]+)*)$/,
    "an icon is lucide:<name> (lucide.dev/icons) or ./icons/<file>.svg",
  )
  .refine((s) => !s.split("/").includes(".."), "an icon file is inside the toolbox's folder (no ..)")
  .describe("lucide:<name> (https://lucide.dev/icons), or ./icons/<file>.svg relative to this YAML file");

/** The tiers, top to bottom (see ModuleTypeSchema.tier). */
export const TIERS = ["client", "frontend", "edge", "api", "service", "worker", "data"] as const;
export const TIER_MAX = TIERS.length - 1;

export const PropertyTypeSchema = z.enum(["string", "text", "number", "boolean", "enum", "url"]);
export const PropertyValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const PropertyDefSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_]*$/, "a property name is lower_snake_case"),
    label: z.string().optional(),
    type: PropertyTypeSchema.default("string"),
    default: PropertyValueSchema.optional(),
    /** The choices, for type enum. */
    options: z.array(z.string()).optional(),
  })
  .strict();

export const SizeSchema = z.object({ w: z.number().min(60).max(600), h: z.number().min(28).max(400) }).strict();

const DocFolder = z
  .string()
  .regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/, "a folder is a repo-relative path like docs or docs/adr");

/** A module type as written in a toolbox file. Only `id` is needed when it changes a type an earlier file made. */
export const TypeEntrySchema = z
  .object({
    id: Id.describe("unique across toolboxes; prefix it with the toolbox id (aws-ec2, gcp-run)"),
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    icon: IconSchema.optional(),
    color: ColorTokenSchema.optional(),
    size: SizeSchema.optional(),
    /** Its row in the layout, top to bottom: 0 users, 1 frontend, 2 gateway, 3 API, 4 service, 5 worker or queue, 6 data. */
    tier: z.number().int().min(0).max(TIER_MAX).optional(),
    /** right: drawn in a column to the right of the rest (externals). */
    side: z.enum(["right"]).optional(),
    properties: z.array(PropertyDefSchema).optional(),
  })
  .strict();

/** A doc type as written in a toolbox file: a markdown template ({{title}}, {{module}}, {{view}}, {{date}}). */
export const DocEntrySchema = z
  .object({
    id: Id,
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    icon: IconSchema.optional(),
    color: ColorTokenSchema.optional(),
    /** Where new docs of this type go, under the repo (default docs/). */
    folder: DocFolder.optional(),
    /** The title a new doc gets ({{module}}, {{view}}, {{type}}). */
    title: z.string().optional(),
    template: z.string().optional(),
  })
  .strict();

/** One toolbox file: `toolboxes/<id>.yaml`. */
export const ToolboxFileSchema = z
  .object({
    id: Id.optional().describe("default: the file name. The same id in a later file (user, project) overrides or extends this toolbox"),
    name: z.string().min(1).optional().describe("the toolbox's name on the bar (default: from the id)"),
    icon: IconSchema.optional(),
    description: z.string().optional(),
    /** Where it sits on the bar: lower first (built-in: Software 10, Cloud 20, AWS 30, Azure 40, Docs 90). */
    order: z.number().optional(),
    types: z.array(TypeEntrySchema).optional(),
    docs: z.array(DocEntrySchema).optional(),
  })
  .strict();

/** A module type, ready to use (defaults filled in). */
export const ModuleTypeSchema = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  icon: IconSchema.default("lucide:box"),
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

/** A doc type, ready to use (defaults filled in). */
export const DocTypeSchema = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().optional(),
  icon: IconSchema.default("lucide:file-text"),
  color: ColorTokenSchema.default("gray"),
  folder: DocFolder.default("docs"),
  title: z.string().default("{{module}} {{type}}"),
  template: z.string().default("# {{title}}\n"),
});

export type ColorToken = z.infer<typeof ColorTokenSchema>;
export type PropertyDef = z.infer<typeof PropertyDefSchema>;
export type PropertyValue = z.infer<typeof PropertyValueSchema>;
export type ToolboxFile = z.infer<typeof ToolboxFileSchema>;

/** Where a toolbox came from: the package, the user's home folder, or the project. */
export type ToolboxLevel = "built-in" | "user" | "project";

interface Resolved {
  /** The toolbox it is in. */
  toolbox: string;
  /** An icon file's SVG, as a data: URL (set when icon is ./icons/<file>.svg and the file was read). */
  icon_svg?: string;
}
export type ModuleType = z.infer<typeof ModuleTypeSchema> & Resolved;
export type DocType = z.infer<typeof DocTypeSchema> & Resolved;

export interface ToolboxInfo {
  id: string;
  name: string;
  icon: string;
  icon_svg?: string;
  description?: string;
  order: number;
  /** The level that first made it (later levels may have changed it). */
  source: ToolboxLevel;
  /** The files that made or changed it, in load order. */
  files: string[];
  /** Off when the project's Settings turn it off (it leaves the bar; its types still draw). */
  enabled: boolean;
  types: ModuleType[];
  docs: DocType[];
}

/** A problem in a toolbox file, with where it is. */
export interface ToolboxError {
  file: string;
  line?: number;
  column?: number;
  message: string;
}

/** The toolboxes as the canvas and the AI see them. `types` and `docs` hold every toolbox's (on or off). */
export interface Toolbox {
  toolboxes: ToolboxInfo[];
  types: ModuleType[];
  docs: DocType[];
  errors: ToolboxError[];
}

export const formatError = (e: ToolboxError) => `${e.file}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ""}` : ""}: ${e.message}`;

/** The package's own toolboxes/ folder (the built-in toolboxes). */
export const BUILTIN_DIR = fileURLToPath(new URL("../../toolboxes/", import.meta.url));

/** The user's toolboxes: ~/SpatialViews/toolboxes (SPATIAL_VIEWS_HOME moves the home folder). */
export const userToolboxDir = (home?: string) =>
  join(resolve(home ?? (process.env.SPATIAL_VIEWS_HOME?.trim() || join(homedir(), "SpatialViews"))), "toolboxes");

/** A project's toolboxes: <data>/toolboxes. */
export const projectToolboxDir = (dataDir: string) => join(dataDir, "toolboxes");

export interface ToolboxDirs {
  builtin?: string;
  /** The user's folder; null for none. Default: userToolboxDir(). */
  user?: string | null;
  /** Toolbox ids turned off. Default: the project's settings.json `disabled_toolboxes`. */
  disabled?: readonly string[];
  /** Load these files as the last level too (toolbox check). */
  extra?: readonly string[];
}

// ---- Reading one file, with line numbers ---------------------------------------

const MAX_SVG = 256 * 1024;

function posOf(doc: Document, lc: LineCounter, path: readonly PropertyKey[], key?: string): { line?: number; column?: number } {
  // The deepest node on the path that exists (a missing key points at its parent).
  for (let n = path.length; n >= 0; n--) {
    let node = doc.getIn(path.slice(0, n) as (string | number)[], true) as { range?: [number, number, number] } | undefined;
    if (n === 0) node = doc.contents as typeof node;
    if (key && n === path.length && isMap(node)) {
      const pair = node.items.find((p) => (p.key as { value?: unknown } | null)?.value === key);
      const k = pair?.key as { range?: [number, number, number] } | undefined;
      if (k?.range) node = k;
    }
    if (node?.range) {
      const p = lc.linePos(node.range[0]);
      return { line: p.line, column: p.col };
    }
  }
  return {};
}

const issueText = (i: z.core.$ZodIssue) => {
  const where = i.path.length ? `${i.path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "")}: ` : "";
  if (i.code === "unrecognized_keys") return `${where}unknown field ${i.keys.map((k) => `"${k}"`).join(", ")}`;
  return `${where}${i.message}`;
};

/**
 * Check a toolbox file's text against the schema. Errors name the file and the
 * line. A bad type or doc entry is left out and the rest of the file is kept.
 */
export function checkToolboxText(
  text: string,
  file: string,
): { toolbox: ToolboxFile | null; errors: ToolboxError[]; lines: Map<string, { line: number; column: number }> } {
  const lines = new Map<string, { line: number; column: number }>();
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length) {
    return {
      toolbox: null,
      lines,
      // linePos is only filled with prettyErrors, so the line comes from the error's offset.
      errors: doc.errors.map((e) => {
        const p = e.linePos?.[0] ?? (typeof e.pos?.[0] === "number" ? lc.linePos(e.pos[0]) : null);
        return { file, ...(p ? { line: p.line, column: p.col } : {}), message: e.message.split("\n")[0]! };
      }),
    };
  }
  let raw = (doc.toJS() ?? {}) as Record<string, unknown>;
  if (typeof raw !== "object" || Array.isArray(raw)) return { toolbox: null, lines, errors: [{ file, line: 1, message: "a toolbox file is a YAML mapping (name, icon, types, docs)" }] };
  const errors: ToolboxError[] = [];
  for (let tries = 0; tries < 3; tries++) {
    const r = ToolboxFileSchema.safeParse(raw);
    if (r.success) {
      // Where each entry is, so a problem found when the files are merged can name its line too.
      for (const list of ["types", "docs"] as const) {
        const seq = doc.get(list, true);
        if (!isSeq(seq)) continue;
        for (const n of seq.items) {
          if (!isMap(n) || !n.range) continue;
          const p = lc.linePos(n.range[0]);
          lines.set(`${list}:${String(n.get("id"))}`, { line: p.line, column: p.col });
        }
      }
      return { toolbox: r.data, errors, lines };
    }
    const drop: Record<string, Set<number>> = { types: new Set(), docs: new Set() };
    let fatal = false;
    const said = new Set<string>();
    for (const i of r.error.issues) {
      const key = i.code === "unrecognized_keys" ? i.keys[0] : undefined;
      // One problem per field (an icon can fail two checks).
      const where = `${i.path.join(".")}:${key ?? ""}`;
      if (tries === 0 && !said.has(where)) errors.push({ file, ...posOf(doc, lc, i.path, key), message: issueText(i) });
      said.add(where);
      const [list, at] = i.path;
      if ((list === "types" || list === "docs") && typeof at === "number") drop[list]!.add(at);
      else fatal = true;
    }
    if (fatal) return { toolbox: null, errors, lines };
    raw = { ...raw };
    for (const list of ["types", "docs"] as const)
      if (Array.isArray(raw[list])) raw[list] = (raw[list] as unknown[]).filter((_, n) => !drop[list]!.has(n));
  }
  return { toolbox: null, errors, lines };
}

/** Read an icon file (./icons/x.svg, next to the YAML) as a data: URL. */
async function readIcon(
  icon: string | undefined,
  yamlFile: string,
  errors: ToolboxError[],
  at?: { line: number; column: number },
): Promise<string | undefined> {
  if (!icon?.startsWith("./")) return undefined;
  const base = resolve(dirname(yamlFile));
  const abs = resolve(base, icon);
  if (!abs.startsWith(base + sep)) return undefined;
  try {
    const s = await stat(abs);
    if (s.size > MAX_SVG) throw new Error(`is over ${MAX_SVG / 1024} KB`);
    const svg = await readFile(abs, "utf8");
    if (!/<svg[\s>]/i.test(svg)) throw new Error("is not an SVG");
    return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    errors.push({ file: yamlFile, ...at, message: `icon ${icon} ${code === "ENOENT" ? "was not found" : (e as Error).message} (the lucide box icon is shown instead)` });
    return undefined;
  }
}

async function yamlFilesIn(dir: string | null | undefined): Promise<string[]> {
  if (!dir) return [];
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => join(dir, f));
}

const fileId = (file: string) => basename(file).replace(/\.ya?ml$/, "");
const titleOf = (id: string) => id.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const lucideName = (icon: string) => (icon.startsWith("lucide:") || icon.startsWith("./") ? icon : `lucide:${icon}`);
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

// ---- Loading and merging ---------------------------------------------------------

/** Where an entry was last set: its file and line, and its icon file's SVG. */
interface Where {
  file: string;
  at?: { line: number; column: number };
  icon_svg?: string;
}

interface Acc {
  id: string;
  name?: string;
  icon?: string;
  icon_svg?: string;
  description?: string;
  order?: number;
  source: ToolboxLevel;
  files: string[];
  firstSeen: number;
  /** Each type's fields so far (a later file's fields win), by id. */
  types: Map<string, Record<string, unknown> & Where>;
  docs: Map<string, Record<string, unknown> & Where>;
}

async function readDisabled(dataDir: string | null): Promise<string[]> {
  if (!dataDir) return [];
  try {
    const s = JSON.parse(await readFile(join(dataDir, "settings.json"), "utf8")) as { disabled_toolboxes?: unknown };
    return Array.isArray(s.disabled_toolboxes) ? s.disabled_toolboxes.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Every toolbox: built-in, then the user's, then the project's, merged by id.
 * Broken files and entries are left out and reported in `errors`.
 */
export async function loadToolbox(dataDir: string | null, dirs: ToolboxDirs = {}): Promise<Toolbox> {
  const levels: [ToolboxLevel, string | null][] = [
    ["built-in", dirs.builtin ?? BUILTIN_DIR],
    ["user", dirs.user === undefined ? userToolboxDir() : dirs.user],
    ["project", dataDir ? projectToolboxDir(dataDir) : null],
  ];
  const errors: ToolboxError[] = [];
  const acc = new Map<string, Acc>();
  let seen = 0;
  const loaded = new Set<string>();
  for (const [level, dir] of levels) {
    const files = await yamlFilesIn(dir);
    if (level === "project" && dirs.extra) files.push(...dirs.extra.map((f) => resolve(f)));
    for (const file of files) {
      if (loaded.has(file)) continue;
      loaded.add(file);
      const text = await readFile(file, "utf8").catch(() => null);
      if (text == null) continue;
      const checked = checkToolboxText(text, file);
      errors.push(...checked.errors);
      const f = checked.toolbox;
      if (!f) continue;
      const id = f.id ?? fileId(file);
      let a = acc.get(id);
      if (!a) acc.set(id, (a = { id, source: level, files: [], firstSeen: seen++, types: new Map(), docs: new Map() }));
      a.files.push(file);
      if (f.name !== undefined) a.name = f.name;
      if (f.description !== undefined) a.description = f.description;
      if (f.order !== undefined) a.order = f.order;
      if (f.icon !== undefined) {
        a.icon = lucideName(f.icon);
        const svg = await readIcon(f.icon, file, errors);
        if (svg) a.icon_svg = svg;
        else delete a.icon_svg;
      }
      for (const [list, entries] of [["types", f.types ?? []], ["docs", f.docs ?? []]] as const) {
        const into = a[list] as Map<string, Record<string, unknown> & Where>;
        for (const e of entries) {
          const at = checked.lines.get(`${list}:${e.id}`);
          const prev = into.get(e.id) ?? { file };
          const next: Record<string, unknown> & Where = { ...prev, ...defined(e), file, ...(at ? { at } : {}) };
          if (!at) delete next.at;
          if (e.icon !== undefined) {
            next.icon = lucideName(e.icon);
            const svg = await readIcon(e.icon, file, errors, at);
            if (svg) next.icon_svg = svg;
            else delete next.icon_svg;
          }
          into.set(e.id, next);
        }
      }
    }
  }

  const disabled = new Set(dirs.disabled ?? (await readDisabled(dataDir)));
  const typeOwner = new Map<string, string>();
  const docOwner = new Map<string, string>();
  const finish = <S extends typeof ModuleTypeSchema | typeof DocTypeSchema>(
    a: Acc,
    entries: Map<string, Record<string, unknown> & Where>,
    schema: S,
    owners: Map<string, string>,
    what: string,
  ) => {
    const out: (z.infer<S> & Resolved)[] = [];
    for (const [id, { file, at, icon_svg, ...e }] of entries) {
      const owner = owners.get(id);
      if (owner) {
        errors.push({ file, ...at, message: `${what} ${id} is already in toolbox ${owner}; give it another id (e.g. ${a.id}-${id})` });
        continue;
      }
      const r = schema.safeParse(e);
      if (!r.success) {
        const why = r.error.issues.map((i) => (i.path[0] === "name" ? "name is needed (a new type needs one; to change a type, use the id of one in an earlier file)" : issueText(i)));
        errors.push({ file, ...at, message: `${what} ${id}: ${why.join("; ")}` });
        continue;
      }
      owners.set(id, a.id);
      out.push({ ...(r.data as z.infer<S>), toolbox: a.id, ...(icon_svg ? { icon_svg } : {}) });
    }
    return out;
  };
  const toolboxes: ToolboxInfo[] = [...acc.values()]
    .sort((x, y) => (x.order ?? 100) - (y.order ?? 100) || x.firstSeen - y.firstSeen)
    .map((a) => ({
      id: a.id,
      name: a.name ?? titleOf(a.id),
      icon: a.icon ?? "lucide:shapes",
      ...(a.icon_svg ? { icon_svg: a.icon_svg } : {}),
      ...(a.description ? { description: a.description } : {}),
      order: a.order ?? 100,
      source: a.source,
      files: a.files,
      enabled: !disabled.has(a.id),
      types: finish(a, a.types, ModuleTypeSchema, typeOwner, "type") as ModuleType[],
      docs: finish(a, a.docs, DocTypeSchema, docOwner, "doc type") as DocType[],
    }));
  return { toolboxes, types: toolboxes.flatMap((t) => t.types), docs: toolboxes.flatMap((t) => t.docs), errors };
}

/**
 * Check toolbox files (spatial-views toolbox check): each against the schema,
 * then loaded on top of the built-in and the user's toolboxes, so a missing
 * name, a clash of ids or a missing icon file shows too. Errors are this file's only.
 */
export async function checkToolboxFiles(files: readonly string[], dirs: ToolboxDirs = {}): Promise<{ toolbox: Toolbox; errors: ToolboxError[] }> {
  const abs = files.map((f) => resolve(f));
  const toolbox = await loadToolbox(null, { ...dirs, extra: abs, disabled: [] });
  const missing = [];
  for (const f of abs) if (!(await stat(f).catch(() => null))) missing.push({ file: f, message: "no such file" });
  return { toolbox, errors: [...missing, ...toolbox.errors.filter((e) => abs.includes(e.file))] };
}

/** Every module type (in every toolbox, on or off). */
export async function loadTypes(dataDir: string | null, dirs?: ToolboxDirs): Promise<ModuleType[]> {
  return (await loadToolbox(dataDir, dirs)).types;
}

/** Every doc type (in every toolbox, on or off). */
export async function loadDocTypes(dataDir: string | null, dirs?: ToolboxDirs): Promise<DocType[]> {
  return (await loadToolbox(dataDir, dirs)).docs;
}

/** A type as the AI is shown it: the icon file's SVG data is left out (the icon path stays). */
export const leanType = <T extends { icon_svg?: string }>({ icon_svg: _svg, ...t }: T) => t;

// ---- Finding and checking -------------------------------------------------------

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
  if (!hit) throw new UserError(`no module type "${ref}"; list_types shows them`);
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

// ---- Writing: create_type, create_toolbox, toolbox new -----------------------------

/** The published JSON Schema for toolbox files (spatial-views schema writes it). */
export const TOOLBOX_SCHEMA_URL = "https://raw.githubusercontent.com/Hotchilli-Cloud/spatial-views/main/schema/toolbox.schema.json";
const HEADER = `# yaml-language-server: $schema=${TOOLBOX_SCHEMA_URL}\n`;

/** The file in `dir` that holds toolbox `id` (its own id, else the file name), or null. */
async function fileFor(dir: string, id: string): Promise<string | null> {
  for (const file of await yamlFilesIn(dir)) {
    const text = await readFile(file, "utf8").catch(() => "");
    const doc = parseDocument(text);
    const own = (doc.get("id") as string | undefined) ?? fileId(file);
    if (own === id) return file;
  }
  return null;
}

function failIfBad(text: string, file: string) {
  const { errors } = checkToolboxText(text, file);
  if (errors.length) throw new UserError(errors.map(formatError).join("\n"));
}

/**
 * Add (or change) a type in a toolbox, in the project's toolboxes folder (or the
 * user's, with `dir`). The toolbox may be a built-in one: the project file then
 * extends it by id. A new toolbox id makes a new toolbox.
 */
export async function createType(
  dataDir: string,
  input: Omit<z.input<typeof ModuleTypeSchema>, "id"> & { id?: string; toolbox?: string },
  opts: { kind?: "module" | "doc"; dir?: string } = {},
): Promise<ModuleType | DocType> {
  const kind = opts.kind ?? "module";
  const { toolbox: tbRef, ...rest } = input as typeof input & Record<string, unknown>;
  const toolbox = tbRef ?? (kind === "doc" ? "docs" : "custom");
  if (!Id.safeParse(toolbox).success) throw new UserError(`toolbox ${toolbox}: an id is lower-case letters, digits, - and _`);
  const id = (rest.id as string | undefined) ?? slug(rest.name as string);
  const full = (kind === "doc" ? DocTypeSchema : ModuleTypeSchema).safeParse({ ...rest, id });
  if (!full.success) throw new UserError(full.error.issues.map(issueText).join("; "));
  // Only what was given is written, so the file stays as short as a person would write it.
  const entry = defined({ ...rest, id }) as Record<string, unknown>;
  const dir = opts.dir ?? projectToolboxDir(dataDir);
  await mkdir(dir, { recursive: true });
  const file = (await fileFor(dir, toolbox)) ?? join(dir, `${toolbox}.yaml`);
  const text = await readFile(file, "utf8").catch(() => null);
  const doc = text != null ? parseDocument(text) : parseDocument(`${HEADER}id: ${toolbox}\n`);
  const list = kind === "doc" ? "docs" : "types";
  let seq = doc.get(list, true);
  if (!isSeq(seq)) {
    doc.set(list, doc.createNode([]));
    seq = doc.get(list, true);
  }
  const items = (seq as { items: unknown[] }).items;
  const at = items.findIndex((n) => isMap(n) && n.get("id") === id);
  const node = doc.createNode(entry);
  if (at >= 0) items[at] = node;
  else items.push(node);
  const out = doc.toString({ lineWidth: 0 });
  failIfBad(out, file);
  await writeFile(file, out, "utf8");
  const made = (kind === "doc" ? DocTypeSchema : ModuleTypeSchema).parse({ ...rest, id });
  return { ...made, toolbox } as ModuleType | DocType;
}

/** Make a new toolbox file (refused when this folder already has one with that id: add types to it with createType). */
export async function createToolbox(
  dataDir: string,
  input: { id?: string; name: string; icon?: string; description?: string; order?: number; types?: unknown[]; docs?: unknown[] },
  opts: { dir?: string } = {},
): Promise<{ file: string; id: string }> {
  const id = input.id ?? slug(input.name);
  const dir = opts.dir ?? projectToolboxDir(dataDir);
  if (await fileFor(dir, id)) throw new UserError(`toolbox ${id} is already in ${dir}; add types to it with create_type`);
  const body = defined({ name: input.name, icon: input.icon, description: input.description, order: input.order, types: input.types, docs: input.docs });
  const file = join(dir, `${id}.yaml`);
  const text = HEADER + stringify(body, { lineWidth: 0 });
  failIfBad(text, file);
  await mkdir(dir, { recursive: true });
  await writeFile(file, text, { encoding: "utf8", flag: "wx" });
  return { file, id };
}

/** The YAML `spatial-views toolbox new <name>` writes: a toolbox with one example type, commented. */
export function scaffoldToolbox(name: string): string {
  const id = slug(name);
  return `${HEADER}# The ${name} toolbox for Spatial Views: one icon on the canvas's right-hand bar.
# Check it with: npx spatial-views toolbox check ${id}.yaml
# Send it upstream: see CONTRIBUTING.md, "Add a toolbox".
name: ${name}
icon: lucide:shapes            # lucide:<name> (https://lucide.dev/icons), or ./icons/<file>.svg next to this file
description: What this toolbox is for.
types:
  - id: ${id}-example          # unique across toolboxes: start it with the toolbox id
    name: Example
    description: What it is, in one line.
    icon: lucide:box
    color: blue                # slate gray blue indigo violet pink red orange amber green teal cyan
    size: { w: 170, h: 48 }
    properties:                # type: string text number boolean enum url
      - { name: region, type: string }
      - { name: tier, type: enum, options: [Free, Standard, Premium], default: Standard }
# docs:                        # doc types, too: a markdown template ({{title}}, {{module}}, {{view}}, {{date}})
#   - id: ${id}-design
#     name: Design note
#     icon: lucide:file-text
#     template: |
#       # {{title}}
`;
}

/** Write a new toolbox scaffold into `dir` (never overwriting a file). */
export async function newToolboxFile(dir: string, name: string): Promise<string> {
  const file = join(dir, `${slug(name)}.yaml`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(file, scaffoldToolbox(name), { encoding: "utf8", flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new UserError(`${file} already exists`);
    throw e;
  }
  return file;
}
