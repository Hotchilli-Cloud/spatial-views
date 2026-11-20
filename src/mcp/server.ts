import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { VERSION } from "../core/version.js";
import { LinkError, linkModule, unlinkModule } from "../core/links.js";
import { resolveModule, resolveView } from "../core/resolve.js";
import { summarize } from "../core/schema.js";
import { NotFoundError, ViewStore } from "../core/storage.js";
import { viewToXml } from "../core/xml.js";

export interface ServerOptions {
  /** The repo whose `.spatial/` this server reads and writes (default: cwd). */
  root?: string;
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

/** Known errors go back to the AI as tool errors; anything else is a bug and throws. */
async function guard<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LinkError || err instanceof NotFoundError) return fail(err.message);
    throw err;
  }
}

/**
 * The Spatial Views MCP server. More tools (create_view, add_module, gaps,
 * pins, get_context, ...) are registered here as the M0 tasks land.
 */
export function createServer(opts: ServerOptions = {}): McpServer {
  const store = new ViewStore(opts.root ?? process.cwd());
  const server = new McpServer({ name: "spatial-views", version: VERSION });

  server.registerTool(
    "list_views",
    { description: "List the Views in .spatial/ (id, name, type, module count)." },
    async () => text(JSON.stringify(await store.list(), null, 2)),
  );

  server.registerTool(
    "get_view",
    {
      description:
        "Read one View, as XML by default or format=json. A linked module carries its sub-view " +
        "(LinkedView / LinkedViewName in XML, linked_view_id in JSON); a link to a missing View says Missing.",
      inputSchema: { view: z.string().describe("View id or name"), format: z.enum(["xml", "json"]).optional() },
    },
    async ({ view, format }) =>
      guard(async () => {
        const views = await store.listViews();
        const v = resolveView(views, view);
        if (format === "json") return text(JSON.stringify(v, null, 2));
        return text(viewToXml(v, views.map(summarize)));
      }),
  );

  server.registerTool(
    "link_module",
    {
      description:
        "Link a module to a sub-view, so double-clicking it on the canvas drills into that View. " +
        "Linking an already linked module changes its link.",
      inputSchema: {
        module: z.string().describe("module id or name"),
        view: z.string().describe("the target View, id or name"),
        in_view: z.string().optional().describe("the View the module is in, when its name is not unique"),
      },
    },
    async ({ module, view, in_view }) =>
      guard(async () => {
        const views = await store.listViews();
        const target = resolveView(views, view);
        const hit = resolveModule(views, module, in_view);
        await store.save(linkModule(hit.view, hit.module.id, target.id));
        return text(`linked ${hit.module.name} (${hit.view.id}) to ${target.name} (${target.id})`);
      }),
  );

  server.registerTool(
    "unlink_module",
    {
      description: "Remove a module's link to its sub-view. The sub-view itself is kept.",
      inputSchema: {
        module: z.string().describe("module id or name"),
        in_view: z.string().optional().describe("the View the module is in, when its name is not unique"),
      },
    },
    async ({ module, in_view }) =>
      guard(async () => {
        const hit = resolveModule(await store.listViews(), module, in_view);
        if (!hit.module.linked_view_id) return text(`${hit.module.name} has no link`);
        await store.save(unlinkModule(hit.view, hit.module.id));
        return text(`removed the link from ${hit.module.name} (${hit.view.id})`);
      }),
  );

  return server;
}
