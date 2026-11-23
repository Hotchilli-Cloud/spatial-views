import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError } from "zod";
import { buildContext, contextToJson, contextToXml } from "../core/context.js";
import { importDocs } from "../core/docs.js";
import {
  addFilePointer,
  addModule,
  connect,
  findModule,
  moveModule,
  removeConnection,
  removeModule,
  updateModule,
} from "../core/edit.js";
import { UserError } from "../core/errors.js";
import { addMessage, assignLane, removeMessage, setLanes } from "../core/lanes.js";
import { createGap, listGaps, resolveGap, updateGap } from "../core/gaps.js";
import { linkModule, slugId, unlinkModule } from "../core/links.js";
import { resolveChangePath } from "../core/openspec.js";
import { absPath, repoPath } from "../core/paths.js";
import { approvalState, outcome, Staging, summarizeApproval, type Approval } from "../core/approvals.js";
import { docExists, resolveDocPath } from "../core/project.js";
import { resolveModule, resolveView } from "../core/resolve.js";
import {
  GapStateSchema,
  MessageKindSchema,
  summarize,
  ViewKindSchema,
  ViewTypeSchema,
  type Pin,
  type View,
} from "../core/schema.js";
import { Session, Workspace } from "../core/home.js";
import { VERSION } from "../core/version.js";
import { viewToXml } from "../core/xml.js";
import { PROJECT_TOOL_NAMES, registerProjectTools } from "./project-tools.js";
import { parseSkill, skillNames, skillText } from "../core/skills.js";
import { experimental } from "../core/flags.js";
import { afterAiChange, layoutView, typeLayout } from "../core/layout.js";
import {
  checkProperties,
  ColorTokenSchema,
  createToolbox,
  createType,
  DocEntrySchema,
  findType,
  IconSchema,
  leanType,
  loadToolbox,
  PropertyDefSchema,
  TIER_MAX,
  TypeEntrySchema,
  userToolboxDir,
} from "../core/types.js";
import { createDoc } from "../core/newdoc.js";

/**
 * The Skills, served as MCP prompts, so a global install needs no per-repo
 * rule files: Cursor, Claude Code and Windsurf list them from the server.
 */
function registerSkillPrompts(server: McpServer, exp: boolean): void {
  const dir = fileURLToPath(new URL("../../skills/claude/", import.meta.url));
  for (const name of skillNames(exp)) {
    let skill;
    try {
      skill = parseSkill(skillText(readFileSync(join(dir, name, "SKILL.md"), "utf8"), exp));
    } catch {
      continue; // not bundled (a partial install): the tools still work
    }
    const body = skill.body;
    server.registerPrompt(
      name,
      {
        description: skill.description,
        argsSchema: { args: z.string().optional().describe("e.g. the project name and paths: shop c:\\git\\api c:\\git\\web") },
      },
      ({ args }) => ({
        messages: [{ role: "user", content: { type: "text", text: `${body}\n\n---\nRun: ${name}${args ? ` ${args}` : ""}` } }],
      }),
    );
  }
}

export interface ServerOptions {
  /** A single-repo project: the repo whose `.spatial/` this server reads and writes (default: cwd). */
  root?: string;
  /** One global install (`npx spatial-views setup`): no project is active until use_project. */
  global?: boolean;
  /** The home folder (default: SPATIAL_VIEWS_HOME or ~/SpatialViews). */
  home?: string;
  /** Share a session (and so the active project) with someone else, such as the canvas. */
  session?: Session;
  /** Serve the experimental tools (Gaps). Default: SPATIAL_VIEWS_EXPERIMENTAL=1. */
  experimental?: boolean;
}

/** Every tool the server registers (PRD §7, plus link_module / unlink_module, plus the §9 Project tools). */
export const TOOL_NAMES = [
  "list_views",
  "get_view",
  "open_view",
  "create_view",
  "add_module",
  "connect",
  "move_module",
  "update_module",
  "remove",
  "link_module",
  "unlink_module",
  "layout_view",
  "list_toolboxes",
  "list_types",
  "create_type",
  "create_toolbox",
  "create_doc",
  "create_gap",
  "list_gaps",
  "update_gap",
  "pin",
  "list_pins",
  "get_context",
  "add_file_pointer",
  "import_docs",
  "list_versions",
  "get_version",
  "restore_version",
  "name_version",
  "set_lanes",
  "assign_lane",
  "add_message",
  "list_approvals",
  "get_approval",
  ...PROJECT_TOOL_NAMES,
] as const;

/** Tools served only with SPATIAL_VIEWS_EXPERIMENTAL=1: Gaps. Swim lanes are always served. */
export const EXPERIMENTAL_TOOLS: readonly string[] = ["create_gap", "list_gaps", "update_gap", "get_context"];

/** The tools a server serves, with or without the experimental flag. */
export const toolNames = (exp = experimental()): string[] => TOOL_NAMES.filter((t) => exp || !EXPERIMENTAL_TOOLS.includes(t));

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = (data: unknown) => text(JSON.stringify(data, null, 2));
const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

/** Known errors go back to the AI as tool errors; anything else is a bug and throws. */
async function guard<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UserError) return fail(err.message);
    if (err instanceof ZodError) return fail(`invalid data: ${err.issues.map((i) => i.message).join("; ")}`);
    throw err;
  }
}

const Ref = {
  view: z.string().describe("View id or name"),
  module: z.string().describe("module id or name"),
  in_view: z.string().optional().describe("the View the module is in, when its name is not unique"),
  format: z.enum(["xml", "json"]).optional().describe("xml (default) or json"),
  layout: z
    .enum(["auto", "keep"])
    .optional()
    .describe(
      "auto (default): a View the AI drew is laid out again (layered, orthogonal); on a View a person has arranged, only modules added without x/y are placed and nothing else moves. keep: move nothing",
    ),
};

/**
 * The Spatial Views MCP server: the AI draws Views, makes Gaps and pins docs in .spatial/.
 * With "AI changes need approval" on (the default, the project's settings.json), every write lands
 * at once as a pending change in this session's Approval item instead (one agent run, one
 * item; no send step), and reads see it on top of the live files.
 */
export function createServer(opts: ServerOptions = {}): McpServer {
  const session =
    opts.session ?? new Session(opts.global ? { ...(opts.home ? { home: opts.home } : {}) } : { repo: opts.root ?? process.cwd(), ...(opts.home ? { home: opts.home } : {}) });
  const server = new McpServer({ name: "spatial-views", version: VERSION });
  const exp = opts.experimental ?? experimental();
  // The tool being run, and the Approval it wrote to (if any).
  const call = new AsyncLocalStorage<{ tool: string; approval?: Approval }>();
  // One Staging per project: this session's writes in a project wait in that project's Approvals.
  const stagings = new Map<string, { staging: Staging; ws: Workspace }>();
  /** The active project, with its writes going through this session's Staging for it. */
  const ws = (): Workspace => {
    const live = session.current;
    let hit = stagings.get(live.spatial.dataDir);
    if (!hit || hit.ws.slug !== live.slug) {
      const staging = new Staging(
        live.spatial,
        () => server.server.getClientVersion()?.name || "AI",
        () => call.getStore()?.tool,
      );
      staging.onWrite = (p) => {
        const ctx = call.getStore();
        if (ctx) ctx.approval = p;
      };
      hit = { staging, ws: new Workspace(live.kind, live.slug, live.spatial.withStage(staging, () => server.server.getClientVersion()?.name || "AI")) };
      stagings.set(live.spatial.dataDir, hit);
    }
    return hit.ws;
  };
  /** The active project's data (staged); refuses with "pick a project" until one is in use. */
  const sp = () => ws().spatial;
  const staging = () => stagings.get(ws().spatial.dataDir)!.staging;
  /** The toolboxes: built-in, the user's (in this session's home folder), the project's. */
  const toolboxes = () => loadToolbox(sp().dataDir, { user: userToolboxDir(session.home.dir) });
  const loadTypes = async () => (await toolboxes()).types;

  // Every tool runs with its name in `call`; a reply to a staged write says so.
  const register = server.registerTool.bind(server);
  // Without the experimental flag, the Gap tools are not served at all.
  server.registerTool = ((name: string, config: unknown, cb: (...a: unknown[]) => unknown) =>
    !exp && EXPERIMENTAL_TOOLS.includes(name)
      ? undefined
      : register(name, config as never, (async (...a: unknown[]) => {
      const ctx = { tool: name } as { tool: string; approval?: Approval };
      const res = (await call.run(ctx, () => cb(...a))) as { content?: { type: string; text: string }[]; isError?: boolean };
      if (ctx.approval && !res?.isError && Array.isArray(res?.content))
        res.content.push({
          type: "text",
          text: `(pending in Approvals as ${ctx.approval.id}: not live until a person approves it; ${approvalState(ctx.approval)}; get_approval for the outcome)`,
        });
      return res;
    }) as never)) as typeof server.registerTool;

  /** Load a View by ref, change it, save it. */
  const editView = async (ref: string, change: (v: View) => View, layout?: "auto" | "keep", fresh?: Set<string>) => {
    const v = resolveView(await sp().views.listViews(), ref);
    const next = change(v);
    return sp().views.save(await afterAiChange(next, layout, fresh, typeLayout(next, await loadTypes())));
  };
  /** A module type by id or name, and its property values checked against it. */
  const typed = async (type: string | undefined, properties: Record<string, string | number | boolean> | undefined) => {
    const t = type ? findType(await loadTypes(), type) : undefined;
    return { type: t?.id, properties: properties ? checkProperties(t, properties) : undefined, def: t };
  };

  // ---- Read and show ------------------------------------------------------

  server.registerTool(
    "list_views",
    { description: "List the Views in .spatial/ (id, name, type, module count)." },
    async () => guard(async () => json(await sp().views.list())),
  );

  server.registerTool(
    "get_view",
    {
      description:
        "Read one View, as XML by default or format=json. A linked module carries its sub-view " +
        "(LinkedView / LinkedViewName in XML, linked_view_id in JSON); a link to a missing View says Missing.",
      inputSchema: { view: Ref.view, format: Ref.format },
    },
    async ({ view, format }) =>
      guard(async () => {
        const all = await sp().views.listViews();
        const v = resolveView(all, view);
        if (format === "json") return json(v);
        return text(viewToXml(v, all.map(summarize)));
      }),
  );

  server.registerTool(
    "open_view",
    {
      description: "Show a View on the canvas (npx spatial-views must be running for this repo).",
      inputSchema: { view: Ref.view },
    },
    async ({ view }) =>
      guard(async () => {
        const v = resolveView(await sp().views.listViews(), view);
        await sp().requestOpen(v.id);
        return text(`asked the canvas to open ${v.name} (${v.id})`);
      }),
  );

  // ---- Draw ----------------------------------------------------------------

  server.registerTool(
    "create_view",
    {
      description:
        "Create an empty View. Give from_module (and in_view) to link that module to it, so it becomes " +
        "the module's sub-view (double-click drills into it). kind: sequence makes a sequence View: add " +
        "its participants with add_module (left to right) and its calls with add_message.",
      inputSchema: {
        name: z.string().min(1),
        type: ViewTypeSchema.optional().describe("high-level, repo, sub-view (default) or feature"),
        kind: ViewKindSchema.optional().describe("flow (default) or sequence"),
        id: z.string().optional().describe("a file-safe id; made from the name if left out"),
        from_module: z.string().optional().describe("a module to link to the new View"),
        in_view: Ref.in_view,
        layout: Ref.layout,
      },
    },
    async ({ name, type, kind, id, from_module, in_view, layout }) =>
      guard(async () => {
        const all = await sp().views.listViews();
        const newId = id ?? slugId(name, all.map((v) => v.id));
        if (all.some((v) => v.id === newId)) throw new UserError(`a View ${newId} already exists`);
        const parent = from_module ? resolveModule(all, from_module, in_view) : null;
        const v = await sp().views.save({
          id: newId,
          name,
          type: type ?? "sub-view",
          ...(kind === "sequence" ? { kind, messages: [] } : {}),
          // A View the AI draws is laid out as it grows, until a person moves something.
          ...(kind !== "sequence" && layout !== "keep" ? { auto_layout: true } : {}),
          modules: [],
          connections: [],
        });
        if (parent) await sp().views.save(linkModule(parent.view, parent.module.id, v.id));
        return text(
          `created ${v.kind === "sequence" ? "sequence " : ""}${v.type} View ${v.name} (${v.id})` +
            (parent ? `, linked from ${parent.module.name} (${parent.view.id})` : ""),
        );
      }),
  );

  server.registerTool(
    "add_module",
    {
      description:
        "Add a module to a View. Leave out x/y and it is placed by the layout (layout: auto), or in the next free slot (layout: keep).",
      inputSchema: {
        view: Ref.view,
        name: z.string().min(1),
        id: z.string().optional(),
        description: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        type: z.string().optional().describe("a module type id or name from list_types (Service, Frontend, API, Database, ...)"),
        properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("values for the type's properties"),
        layout: Ref.layout,
      },
    },
    async ({ view, layout, type, properties, ...rest }) =>
      guard(async () => {
        const t = await typed(type, properties);
        const input = { ...rest, ...(t.type ? { type: t.type } : {}), ...(t.properties ? { properties: t.properties } : {}) };
        let added = "";
        const fresh = new Set<string>();
        const v = await editView(
          view,
          (cur) => {
            const r = addModule(cur, input);
            added = `${r.module.name} (${r.module.id})`;
            if (input.x === undefined && input.y === undefined) {
              fresh.add(r.module.id);
              return r.view;
            }
            // Placed on purpose: the View's positions are no longer the layout's to change.
            const { auto_layout: _auto, ...placed } = r.view;
            return placed;
          },
          layout,
          fresh,
        );
        return text(`added ${added} to ${v.id}`);
      }),
  );

  server.registerTool(
    "connect",
    {
      description: "Connect two modules on a View (from -> to), with an optional label.",
      inputSchema: {
        view: Ref.view,
        from: z.string().describe("module id or name"),
        to: z.string().describe("module id or name"),
        label: z.string().optional(),
        layout: Ref.layout,
      },
    },
    async ({ view, from, to, label, layout }) =>
      guard(async () => {
        let id = "";
        const v = await editView(
          view,
          (cur) => {
            const r = connect(cur, from, to, label);
            id = r.connection.id;
            return r.view;
          },
          layout,
        );
        return text(`connected ${from} -> ${to} on ${v.id} (${id})`);
      }),
  );

  server.registerTool(
    "move_module",
    {
      description: "Move a module to x, y on its View. The View is then no longer re-laid out automatically (only what you add is placed).",
      inputSchema: { module: Ref.module, in_view: Ref.in_view, x: z.number(), y: z.number() },
    },
    async ({ module, in_view, x, y }) =>
      guard(async () => {
        const hit = resolveModule(await sp().views.listViews(), module, in_view);
        const { auto_layout: _auto, ...placed } = moveModule(hit.view, hit.module.id, x, y);
        await sp().views.save(placed);
        return text(`moved ${hit.module.name} to ${Math.round(x)}, ${Math.round(y)}`);
      }),
  );

  server.registerTool(
    "update_module",
    {
      description:
        "Rename a module, set its description (empty clears it), its type (empty clears it) or its properties " +
        "(merged into the ones it has; an empty string clears one).",
      inputSchema: {
        module: Ref.module,
        in_view: Ref.in_view,
        name: z.string().optional(),
        description: z.string().optional(),
        type: z.string().optional().describe("a module type id or name from list_types"),
        properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      },
    },
    async ({ module, in_view, name, description, type, properties }) =>
      guard(async () => {
        const hit = resolveModule(await sp().views.listViews(), module, in_view);
        const t = await typed(type || (type === undefined ? hit.module.type : undefined), undefined);
        let props: Record<string, string | number | boolean> | null | undefined;
        if (properties) {
          const merged = { ...(hit.module.properties ?? {}), ...properties };
          for (const [k, v] of Object.entries(merged)) if (v === "") delete merged[k];
          props = checkProperties(t.def, merged);
        }
        await sp().views.save(
          updateModule(hit.view, hit.module.id, {
            name,
            description,
            ...(type !== undefined ? { type: type ? t.type! : null } : {}),
            ...(props !== undefined ? { properties: props } : {}),
          }),
        );
        return text(`updated ${hit.module.id} on ${hit.view.id}`);
      }),
  );

  server.registerTool(
    "remove",
    {
      description:
        "Remove a module (with its connections and messages), a connection or a message (by id), or, with " +
        "none of them, the whole View. " +
        "Removing a View needs confirm_view set to its id.",
      inputSchema: {
        view: Ref.view,
        module: z.string().optional().describe("module id or name"),
        connection: z.string().optional().describe("connection id"),
        message: z.string().optional().describe("message id (sequence Views)"),
        confirm_view: z.string().optional(),
      },
    },
    async ({ view, module, connection, message, confirm_view }) =>
      guard(async () => {
        const v = resolveView(await sp().views.listViews(), view);
        if (module) {
          const m = findModule(v, module);
          await sp().views.save(removeModule(v, m.id));
          return text(`removed ${m.name} (${m.id}) from ${v.id}`);
        }
        if (connection) {
          await sp().views.save(removeConnection(v, connection));
          return text(`removed connection ${connection} from ${v.id}`);
        }
        if (message) {
          await sp().views.save(removeMessage(v, message));
          return text(`removed message ${message} from ${v.id}`);
        }
        if (confirm_view !== v.id) throw new UserError(`to remove the View itself, pass confirm_view: "${v.id}"`);
        await sp().views.remove(v.id);
        return text(`removed View ${v.name} (${v.id})`);
      }),
  );

  server.registerTool(
    "link_module",
    {
      description:
        "Link a module to a sub-view, so double-clicking it on the canvas drills into that View. " +
        "Linking an already linked module changes its link.",
      inputSchema: { module: Ref.module, view: z.string().describe("the target View, id or name"), in_view: Ref.in_view },
    },
    async ({ module, view, in_view }) =>
      guard(async () => {
        const all = await sp().views.listViews();
        const target = resolveView(all, view);
        const hit = resolveModule(all, module, in_view);
        await sp().views.save(linkModule(hit.view, hit.module.id, target.id));
        return text(`linked ${hit.module.name} (${hit.view.id}) to ${target.name} (${target.id})`);
      }),
  );

  server.registerTool(
    "unlink_module",
    {
      description: "Remove a module's link to its sub-view. The sub-view itself is kept.",
      inputSchema: { module: Ref.module, in_view: Ref.in_view },
    },
    async ({ module, in_view }) =>
      guard(async () => {
        const hit = resolveModule(await sp().views.listViews(), module, in_view);
        if (!hit.module.linked_view_id) return text(`${hit.module.name} has no link`);
        await sp().views.save(unlinkModule(hit.view, hit.module.id));
        return text(`removed the link from ${hit.module.name} (${hit.view.id})`);
      }),
  );

  server.registerTool(
    "add_file_pointer",
    {
      description:
        "Record a source file on a module, so get_context can point at it: repo-relative, or in a project " +
        "<source_id>:<path> for a file in one of its sources.",
      inputSchema: { module: Ref.module, in_view: Ref.in_view, path: z.string().min(1) },
    },
    async ({ module, in_view, path }) =>
      guard(async () => {
        const rel = (await resolveDocPath(sp(), path)).rel;
        const hit = resolveModule(await sp().views.listViews(), module, in_view);
        await sp().views.save(addFilePointer(hit.view, hit.module.id, rel));
        return text(`${rel} is on ${hit.module.name} (${hit.view.id})`);
      }),
  );

  server.registerTool(
    "list_toolboxes",
    {
      description:
        "List the toolboxes (one icon each on the canvas's right-hand bar): Software, Cloud, AWS, Azure, Docs and " +
        "any of the user's (~/SpatialViews/toolboxes) or the project's (<project>/toolboxes). Each has its id, name, " +
        "icon, where it came from (built-in, user, project), its files, whether Settings has it on, and its type ids. " +
        "errors lists problems in toolbox files, by file and line.",
    },
    async () =>
      guard(async () => {
        const tb = await toolboxes();
        return json({
          toolboxes: tb.toolboxes.map(({ types, docs, icon_svg: _svg, ...t }) => ({ ...t, types: types.map((x) => x.id), docs: docs.map((x) => x.id) })),
          errors: tb.errors,
        });
      }),
  );

  server.registerTool(
    "list_types",
    {
      description:
        "List the module types (id, name, icon, colour, default size, tier (its row, top to bottom) or side, properties with name, type, default, options) " +
        "and doc types (id, name, icon, folder, markdown template), each with its toolbox. Use a module type's id in " +
        "add_module, a doc type's in create_doc. toolbox narrows it to one toolbox (e.g. aws).",
      inputSchema: { toolbox: z.string().optional().describe("a toolbox id from list_toolboxes") },
    },
    async ({ toolbox }) =>
      guard(async () => {
        const tb = await toolboxes();
        if (toolbox && !tb.toolboxes.some((t) => t.id === toolbox))
          throw new UserError(`no toolbox ${toolbox} (have: ${tb.toolboxes.map((t) => t.id).join(", ")})`);
        const pick = <T extends { toolbox: string; icon_svg?: string }>(xs: T[]) => xs.filter((x) => !toolbox || x.toolbox === toolbox).map(leanType);
        return json({ types: pick(tb.types), docs: pick(tb.docs) });
      }),
  );

  server.registerTool(
    "create_type",
    {
      description:
        "Make a type for the user, or change one by id, in a toolbox. It is written to the project's " +
        "toolboxes/<toolbox>.yaml (a built-in toolbox id such as aws or software extends that toolbox; a new id makes a " +
        "new toolbox). kind module (default): used by add_module. kind doc: a markdown template ({{title}}, {{module}}, " +
        "{{view}}, {{date}}), used by create_doc. Start a new type's id with its toolbox's id (gcp-run). It shows on " +
        "the canvas's bar and in list_types at once.",
      inputSchema: {
        toolbox: z.string().optional().describe("the toolbox id (default: custom for a module type, docs for a doc type)"),
        kind: z.enum(["module", "doc"]).optional(),
        name: z.string().min(1),
        id: z.string().optional().describe("lower-case id; made from the name if left out"),
        description: z.string().optional(),
        icon: IconSchema.optional(),
        color: ColorTokenSchema.optional(),
        size: z.object({ w: z.number(), h: z.number() }).optional().describe("module types only"),
        tier: z
          .number()
          .int()
          .min(0)
          .max(TIER_MAX)
          .optional()
          .describe("module types only: its row, top to bottom: 0 users, 1 frontend, 2 gateway, 3 API, 4 service, 5 worker or queue, 6 data"),
        side: z.enum(["right"]).optional().describe("module types only: right, drawn in the column right of the rest, like an external"),
        properties: z.array(PropertyDefSchema).optional().describe("module types only"),
        template: z.string().optional().describe("doc types only: the new doc's markdown"),
        folder: z.string().optional().describe("doc types only: where new docs go (default docs)"),
        title: z.string().optional().describe("doc types only: the default title, e.g. '{{module}} {{type}}'"),
        scope: z.enum(["project", "user"]).optional().describe("project (default): this project's toolboxes. user: every project's"),
      },
    },
    async ({ kind, scope, template, folder, title, size, tier, side, properties, ...input }) =>
      guard(async () => {
        if (kind === "doc" && (size || properties || tier !== undefined || side))
          throw new UserError("size, tier, side and properties are for module types; a doc type has a template");
        if (kind !== "doc" && (template || folder || title)) throw new UserError("template, folder and title are for doc types (kind: doc)");
        const extra = kind === "doc" ? { template, folder, title } : { size, tier, side, properties };
        const made = await createType(sp().dataDir, { ...input, ...extra } as never, {
          kind: kind ?? "module",
          ...(scope === "user" ? { dir: userToolboxDir(session.home.dir) } : {}),
        });
        return json(made);
      }),
  );

  server.registerTool(
    "create_toolbox",
    {
      description:
        "Make a new toolbox for the user (a new icon on the canvas's bar), with its module types and doc types, in " +
        "the project's toolboxes/<id>.yaml (scope user: ~/SpatialViews/toolboxes). Types are as in create_type, each " +
        "with an id (start it with the toolbox id). To add types to a toolbox that already exists, use create_type.",
      inputSchema: {
        name: z.string().min(1),
        id: z.string().optional().describe("lower-case id; made from the name if left out"),
        icon: IconSchema.optional(),
        description: z.string().optional(),
        order: z.number().optional().describe("place on the bar, lower first (Software 10, Cloud 20, AWS 30, Azure 40, Docs 90; default 100)"),
        types: z.array(TypeEntrySchema).optional(),
        docs: z.array(DocEntrySchema).optional(),
        scope: z.enum(["project", "user"]).optional(),
      },
    },
    async ({ scope, ...input }) =>
      guard(async () => {
        const made = await createToolbox(sp().dataDir, input, scope === "user" ? { dir: userToolboxDir(session.home.dir) } : {});
        const tb = (await toolboxes()).toolboxes.find((t) => t.id === made.id);
        return json({ ...made, types: tb?.types.map((t) => t.id) ?? [], docs: tb?.docs.map((t) => t.id) ?? [] });
      }),
  );

  server.registerTool(
    "create_doc",
    {
      description:
        "Make a doc from a doc type's template (list_types: PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) " +
        "and pin it to a module (module + view) or a View (view alone). It goes in the type's folder (docs/ by " +
        "default), named from the title; an existing file is never overwritten. The same as dropping a doc type " +
        "from the Toolbox onto a module. Returns the path and the pin.",
      inputSchema: {
        type: z.string().min(1).describe("a doc type id or name from list_types"),
        title: z.string().optional().describe("default: the module's name and the type, e.g. 'Payments PRD'"),
        view: Ref.view.optional().describe("the View to pin to (or the module's View)"),
        module: z.string().optional().describe("module id or name to pin to"),
        path: z.string().optional().describe("the repo path, e.g. docs/payments/prd.md (default: <folder>/<title>.md)"),
      },
    },
    async ({ type, title, view, module, path }) =>
      guard(async () => {
        const all = await sp().views.listViews();
        const hit = module ? resolveModule(all, module, view) : null;
        const v = hit?.view ?? (view ? resolveView(all, view) : undefined);
        const made = await createDoc(sp(), {
          dirs: { user: userToolboxDir(session.home.dir) },
          type,
          ...(title ? { title } : {}),
          ...(path ? { path } : {}),
          ...(v ? { view: v } : {}),
          ...(hit ? { module: hit.module } : {}),
        });
        return json({ path: made.path, type: made.type.id, title: made.title, ...(made.pin ? { pin: made.pin } : {}) });
      }),
  );

  server.registerTool(
    "layout_view",
    {
      description:
        "Lay out a whole View again, as an architect draws it: top down, one row per module type's tier (users, " +
        "frontend, gateway, API, services side by side, workers and queues, data at the bottom), externals in a " +
        "column on the right, even spacing, connections leaving from the bottom and entering from the top " +
        "(direction: right for left to right). It moves every module, including ones a person placed, so use it only when a person " +
        "asks to tidy the View. To add to a View, use add_module and connect (layout: auto places only what you add).",
      inputSchema: { view: Ref.view, direction: z.enum(["right", "down"]).optional() },
    },
    async ({ view, direction }) =>
      guard(async () => {
        const v = resolveView(await sp().views.listViews(), view);
        if (v.kind === "sequence") throw new UserError(`${v.id} is a sequence View: its participants are laid out left to right already`);
        const hints = typeLayout(v, await loadTypes());
        const laid = await sp().views.save({ ...(await layoutView(v, { ...hints, ...(direction ? { direction } : {}) })), auto_layout: true });
        return text(`laid out ${laid.modules.length} modules on ${laid.id}`);
      }),
  );

  // ---- Swim lanes and sequences (M1) -----------------------------------------

  server.registerTool(
    "set_lanes",
    {
      description:
        "Set a View's swim lanes, top to bottom: one per team or person (e.g. Engineer A, Engineer B). " +
        "Lanes are drawn as horizontal bands; a connection between modules in different lanes is drawn " +
        "as a dependency. Modules in a lane that goes lose their lane. An empty list removes the lanes.",
      inputSchema: {
        view: Ref.view,
        lanes: z
          .array(z.union([z.string(), z.object({ id: z.string().optional(), label: z.string() })]))
          .describe("labels, or {id, label}"),
      },
    },
    async ({ view, lanes }) =>
      guard(async () => {
        const v = await editView(view, (cur) => setLanes(cur, lanes));
        return text(v.lanes ? `lanes on ${v.id}: ${v.lanes.map((l) => `${l.label} (${l.id})`).join(", ")}` : `no lanes on ${v.id}`);
      }),
  );

  server.registerTool(
    "assign_lane",
    {
      description:
        "Put a module in a swim lane (lane id or label), or take it out with an empty lane. On a flow View " +
        "the module moves into the lane's band.",
      inputSchema: { module: Ref.module, in_view: Ref.in_view, lane: z.string().describe("lane id or label; empty clears") },
    },
    async ({ module, in_view, lane }) =>
      guard(async () => {
        const hit = resolveModule(await sp().views.listViews(), module, in_view);
        const v = await sp().views.save(assignLane(hit.view, hit.module.id, lane.trim() ? lane : null));
        const m = v.modules.find((x) => x.id === hit.module.id)!;
        const label = v.lanes?.find((l) => l.id === m.lane)?.label;
        return text(label ? `${m.name} is in lane ${label} (${v.id})` : `${m.name} is in no lane (${v.id})`);
      }),
  );

  server.registerTool(
    "add_message",
    {
      description:
        "Add a message to a sequence View: from one participant (module) to another, with its text " +
        "(e.g. POST /orders, order.created). kind: sync (default), async or reply. at: a 1-based position; " +
        "left out, it goes last.",
      inputSchema: {
        view: Ref.view,
        from: z.string().describe("participant: module id or name"),
        to: z.string().describe("participant: module id or name"),
        text: z.string(),
        kind: MessageKindSchema.optional(),
        at: z.number().int().positive().optional(),
      },
    },
    async ({ view, ...input }) =>
      guard(async () => {
        let id = "";
        let order = 0;
        const v = await editView(view, (cur) => {
          const r = addMessage(cur, input);
          id = r.message.id;
          order = r.view.messages!.indexOf(r.message) + 1;
          return r.view;
        });
        return text(`added message ${id} (#${order}) to ${v.id}`);
      }),
  );

  // ---- Gaps ----------------------------------------------------------------

  server.registerTool(
    "create_gap",
    {
      description:
        "Create a Gap from selected modules on a View. When the repo uses OpenSpec, this also creates the " +
        "change (openspec/changes/<id>/ with proposal.md and tasks.md) and pins it to the Gap; the Gap then " +
        "follows the change (proposed: open, applied: building, archived: done).",
      inputSchema: {
        title: z.string().min(1),
        intent: z.string().optional().describe("why: the outcome wanted"),
        view: Ref.view,
        modules: z.array(z.string()).min(1).describe("module ids or names on that View"),
        milestone: z.string().optional(),
        openspec: z.boolean().optional().describe("force the OpenSpec change on or off"),
        draft: z.boolean().optional().describe("a draft Gap, raised by an audit for a person to confirm (no OpenSpec change)"),
      },
    },
    async (input) => guard(async () => json(await createGap(sp(), input))),
  );

  server.registerTool(
    "list_gaps",
    {
      description: "List Gaps (JSON), optionally for one View, state or milestone. States follow their OpenSpec change.",
      inputSchema: { view: Ref.view.optional(), state: GapStateSchema.optional(), milestone: z.string().optional() },
    },
    async (filter) => guard(async () => json(await listGaps(sp(), filter))),
  );

  server.registerTool(
    "update_gap",
    {
      description:
        "Change a Gap: title, intent, state (open, building, done, cancelled), milestone or modules. " +
        "A Gap with an OpenSpec change is done once the change is archived.",
      inputSchema: {
        gap: z.string().describe("Gap id or title"),
        title: z.string().optional(),
        intent: z.string().optional(),
        state: GapStateSchema.optional(),
        milestone: z.string().optional().describe("empty clears it"),
        modules: z.array(z.string()).optional(),
        draft: z.boolean().optional().describe("false confirms a draft Gap"),
      },
    },
    async ({ gap, ...patch }) => guard(async () => json(await updateGap(sp(), gap, patch))),
  );

  server.registerTool(
    "get_context",
    {
      description:
        "Everything one Gap needs, and nothing else: the Big Picture (top View), the path down to the Gap's " +
        "View, its modules with connections and files, and the specs, changes and docs pinned to them " +
        "(their text included). XML by default, or format=json. Tokens is an estimate.",
      inputSchema: { gap: z.string().describe("Gap id or title"), format: Ref.format },
    },
    async ({ gap, format }) =>
      guard(async () => {
        const ctx = await buildContext(sp(), gap);
        if (format === "json") return text(contextToJson(ctx));
        return text(contextToXml(ctx, await sp().views.list()));
      }),
  );

  // ---- Pins and docs --------------------------------------------------------

  server.registerTool(
    "pin",
    {
      description:
        "Pin a spec, change folder or doc (repo path) to a View, a module, a Feature or a Gap. Pins go in " +
        ".spatial/pins.json; the doc is never rewritten. unpin: true removes the pin.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .describe("e.g. openspec/specs/auth/spec.md, docs/prd.md; in a project, a file in a source is <source_id>:<path> (docs:prd.md)"),
        view: Ref.view.optional().describe("the View (alone: pin to the View; with module/feature: where they are)"),
        module: z.string().optional(),
        feature: z.string().optional().describe("Feature id or name"),
        gap: z.string().optional().describe("Gap id or title"),
        unpin: z.boolean().optional(),
      },
    },
    async ({ path, view, module, feature, gap, unpin }) =>
      guard(async () => {
        const doc = await resolveDocPath(sp(), path);
        const rel = doc.rel;
        const real = doc.source || doc.report ? doc : await resolveDocPath(sp(), await resolveChangePath(sp().root, rel));
        if (!unpin && !(await docExists(sp(), real))) throw new UserError(`${rel} does not exist`);
        const all = await sp().views.listViews();
        let pin: Pin;
        let label: string;
        if (gap) {
          const g = resolveGap(await sp().gaps.all(), gap);
          pin = { path: rel, kind: "gap", gap_id: g.id };
          label = `Gap ${g.title}`;
        } else if (module) {
          const hit = resolveModule(all, module, view);
          pin = { path: rel, kind: "module", view_id: hit.view.id, module_id: hit.module.id };
          label = `${hit.module.name} (${hit.view.id})`;
        } else if (feature) {
          const scope = view ? [resolveView(all, view)] : all;
          const hits = scope.flatMap((v) =>
            (v.features ?? [])
              .filter((f) => f.id === feature || f.name.toLowerCase() === feature.toLowerCase())
              .map((f) => ({ v, f })),
          );
          if (hits.length !== 1)
            throw new UserError(hits.length ? `Feature "${feature}" is on more than one View; pass view` : `no Feature "${feature}"`);
          pin = { path: rel, kind: "feature", view_id: hits[0]!.v.id, feature_id: hits[0]!.f.id };
          label = `Feature ${hits[0]!.f.name}`;
        } else if (view) {
          const v = resolveView(all, view);
          pin = { path: rel, kind: "view", view_id: v.id };
          label = `View ${v.name}`;
        } else throw new UserError("say what to pin to: view, module, feature or gap");
        if (unpin) {
          const n = await sp().pins.remove(pin);
          return text(n ? `unpinned ${rel} from ${label}` : `${rel} was not pinned to ${label}`);
        }
        const added = await sp().pins.add(pin);
        return text(added ? `pinned ${rel} to ${label}` : `${rel} is already pinned to ${label}`);
      }),
  );

  server.registerTool(
    "list_pins",
    {
      description: "List pins (JSON), optionally only those on one View, module, Gap or path.",
      inputSchema: {
        view: Ref.view.optional(),
        module: z.string().optional(),
        gap: z.string().optional(),
        path: z.string().optional(),
      },
    },
    async ({ view, module, gap, path }) =>
      guard(async () => {
        let pins = await sp().pins.list();
        const all = await sp().views.listViews();
        if (view && !module) {
          const v = resolveView(all, view);
          pins = pins.filter((p) => "view_id" in p && p.view_id === v.id);
        }
        if (module) {
          const hit = resolveModule(all, module, view);
          pins = pins.filter((p) => p.kind === "module" && p.view_id === hit.view.id && p.module_id === hit.module.id);
        }
        if (gap) {
          const g = resolveGap(await sp().gaps.all(), gap);
          pins = pins.filter((p) => p.kind === "gap" && p.gap_id === g.id);
        }
        if (path) {
          const rel = (await resolveDocPath(sp(), path)).rel;
          pins = pins.filter((p) => p.path === rel || p.path.startsWith(`${rel}/`));
        }
        return json(pins);
      }),
  );

  server.registerTool(
    "import_docs",
    {
      description:
        "Import an existing docs/ or openspec/ folder (any repo folder): it is read as-is and shown beside " +
        "the canvas. Reports the docs, OpenSpec specs and changes, and Mermaid flowcharts found. With " +
        "draft_views, each flowchart becomes a draft View.",
      inputSchema: { path: z.string().min(1), draft_views: z.boolean().optional() },
    },
    async ({ path, draft_views }) => guard(async () => json(await importDocs(sp(), path, draft_views === true))),
  );

  // ---- Versions ---------------------------------------------------------------

  const Target = {
    view: z.string().optional().describe("View id or name (this, or doc)"),
    doc: z.string().optional().describe("a doc's path in the project (this, or view)"),
  };
  /** The View or doc a version tool is about: exactly one of them. */
  const target = async (a: { view?: string; doc?: string }) => {
    sp(); // "pick a project" comes first
    if (!!a.view === !!a.doc) throw new UserError("pass view or doc (one of them)");
    if (a.view) return { kind: "view" as const, id: resolveView(await sp().views.listViews(), a.view).id };
    return { kind: "doc" as const, id: sp().docs.rel(a.doc!) };
  };

  server.registerTool(
    "list_versions",
    {
      description:
        "Every saved version of a View or doc, newest first: n, when, by (human, or the AI client), its name " +
        "and a one-line summary (modules added, changed, removed). Every save writes one; nothing is deleted.",
      inputSchema: Target,
    },
    async (a) =>
      guard(async () => {
        const t = await target(a);
        return json(t.kind === "view" ? await sp().views.versions.history(t.id) : await sp().docs.history.history(t.id));
      }),
  );

  server.registerTool(
    "get_version",
    {
      description: "Read one version of a View (XML by default, or format=json) or doc (its markdown). Read only: the live one does not change.",
      inputSchema: { ...Target, n: z.number().int().positive(), format: Ref.format },
    },
    async ({ n, format, ...a }) =>
      guard(async () => {
        const t = await target(a);
        if (t.kind === "doc") {
          const v = await sp().docs.history.get(t.id, n);
          return format === "json" ? json(v) : text(v.data);
        }
        const v = await sp().views.versions.get(t.id, n);
        if (format === "json") return json(v);
        return text(viewToXml(v.data, (await sp().views.listViews()).map(summarize)));
      }),
  );

  server.registerTool(
    "restore_version",
    {
      description:
        "Restore a View or doc to version n: it is written as a NEW version (\"restored from v12\"); nothing " +
        "is deleted. With AI changes needing approval it waits in Approvals like any other write.",
      inputSchema: { ...Target, n: z.number().int().positive(), note: z.string().optional() },
    },
    async ({ n, note, ...a }) =>
      guard(async () => {
        const t = await target(a);
        if (t.kind === "view") {
          const v = await sp().views.restore(t.id, n, note ? { note } : {});
          return text(`restored ${v.name} (${v.id}) from v${n}`);
        }
        await sp().docs.restore(t.id, n, note ? { note } : {});
        return text(`restored ${t.id} from v${n}`);
      }),
  );

  server.registerTool(
    "name_version",
    {
      description:
        "Name a version (\"before pre-audit\") so it is easy to find and never pruned. Without n: snapshot the " +
        "View or doc as it is now (saved as a new version if none holds it), e.g. before a big change. " +
        "An empty name clears it.",
      inputSchema: { ...Target, name: z.string(), n: z.number().int().positive().optional() },
    },
    async ({ name, n, ...a }) =>
      guard(async () => {
        const t = await target(a);
        const by = server.server.getClientVersion()?.name || "AI";
        const v = t.kind === "view" ? await sp().views.nameVersion(t.id, name, n, by) : await sp().docs.nameVersion(t.id, name, n, by);
        const { data: _d, ...head } = v;
        return json(head);
      }),
  );

  // ---- Approvals (M1) ---------------------------------------------------------

  server.registerTool(
    "list_approvals",
    {
      description:
        "List Approvals, newest first: one draft per View or Doc, e.g. \"#12 Cursor: amended View Checkout\", " +
        "with its status (pending, approved, denied), its number of revisions and the changed Views and docs. " +
        "Every write to approved content lands in Approvals at once (a write to a file with a pending " +
        "Approval amends that one); there is nothing to send.",
      inputSchema: { status: z.enum(["pending", "approved", "denied"]).optional() },
    },
    async ({ status }) =>
      guard(async () => json((await staging().store.list()).filter((p) => !status || p.status === status).map(summarizeApproval))),
  );

  server.registerTool(
    "get_approval",
    {
      description:
        "Read an Approval: its state in words (\"amended pending approval #12 (3 revisions, from v4)\"), its " +
        "outcome (pending, approved, approved in part, denied), the reviewer's note, its base version, its " +
        "revisions (at, by, summary) and each change (target, ref, op, decision). Without id: the one this " +
        "session last wrote to. full: true adds each change's before (the base) and after (the head).",
      inputSchema: { id: z.string().optional(), full: z.boolean().optional() },
    },
    async ({ id, full }) =>
      guard(async () => {
        const pid = id ?? staging().lastId;
        if (!pid) throw new UserError("this session has no Approval yet; pass id (see list_approvals)");
        const p = await staging().store.get(pid);
        const changes = p.changes.map(({ before, after, ...c }) => (full ? { ...c, before, after } : c));
        const { changes: _c, ...rest } = p;
        return json({ ...rest, rev: p.revisions.length, state: approvalState(p), outcome: outcome(p), changes });
      }),
  );

  // ---- Projects (M1) ----------------------------------------------------------

  registerProjectTools(server, session, guard, json, text, ws, async () => !!(await staging().current()));
  registerSkillPrompts(server, exp);

  return server;
}
