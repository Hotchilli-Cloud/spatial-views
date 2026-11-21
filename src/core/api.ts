import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { z, ZodError } from "zod";
import { pathTo, rootView } from "./context.js";
import { docSources, draftViewFromDoc, importDocs, mermaidBlocks, walkMarkdown } from "./docs.js";
import { UserError } from "./errors.js";
import { createGap, listGaps, updateGap } from "./gaps.js";
import { findChange, hasOpenSpec, listChanges, listSpecs, readChange, resolveChangePath, taskProgress } from "./openspec.js";
import { absPath, repoPath } from "./paths.js";
import { resolveDocPath } from "./project.js";
import { GapStateSchema, PinSchema, ViewSchema } from "./schema.js";
import type { Spatial } from "./storage.js";
import { NotFoundError } from "./storage.js";
import type { SpatialEvent, ViewWatcher } from "./watch.js";

/**
 * The canvas's local HTTP API over `.spatial/` (127.0.0.1 only):
 *   GET  /api/views              summaries
 *   GET  /api/views/:id          one View (JSON)
 *   PUT  /api/views/:id          save a View
 *   GET  /api/open               the View open_view asked for, with its breadcrumb trail
 *   GET  /api/trail?view=        the breadcrumb trail from the top View down to a View
 *   GET  /api/gaps               every Gap (states follow their OpenSpec change)
 *   POST /api/gaps               create a Gap from modules (and its OpenSpec change)
 *   PATCH /api/gaps/:id          change a Gap
 *   GET  /api/pins               the pin map
 *   POST /api/pins               add a pin; POST /api/pins/remove removes one
 *   GET  /api/docs               doc sources, their .md files, and OpenSpec specs and changes
 *   GET  /api/doc?path=          one .md file, with its Mermaid blocks
 *   GET  /api/openspec/changes/:id   a change: proposal, tasks, design and delta specs
 *   POST /api/import             import a docs folder ({path})
 *   POST /api/draft-view         a draft View from a Mermaid flowchart ({path, index})
 *   GET  /api/events             Server-Sent Events, one per change in .spatial/, from
 *                                MCP or anyone: `view` and `gap` ({id, removed}),
 *                                `pins`, and `open_view` (open_view asked to show a View)
 * Returns false for any other path, so the caller can serve the app.
 *
 * Only requests addressed to this machine are answered (a Host check against
 * DNS rebinding), and writes must be JSON (so another site's page can't post here).
 */
export function createApiHandler(spatial: Spatial, watcher?: ViewWatcher) {
  const store = spatial.views;
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    if (!path.startsWith("/api/")) return false;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (host && !["127.0.0.1", "localhost", "[::1]"].includes(host)) return send(403, { error: "local only" }), true;
    if (req.method !== "GET" && !(req.headers["content-type"] ?? "").includes("application/json"))
      return send(415, { error: "send JSON" }), true;

    if (path === "/api/events" && req.method === "GET" && watcher) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write("retry: 1000\n: connected\n\n");
      // `open` is EventSource's own connection event, so open_view requests go out as `open_view`.
      const name = (e: SpatialEvent) => (e.type === "open" ? "open_view" : e.type);
      const off = watcher.subscribe((e) => res.write(`event: ${name(e)}\ndata: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => (off(), clearInterval(ping)));
      return true;
    }
    const route = `${req.method} ${path}`;
    try {
      if (route === "GET /api/open") {
        const raw = await readFile(spatial.openFile, "utf8").catch(() => null);
        const want = raw ? (JSON.parse(raw) as { view_id?: string; at?: string }) : {};
        if (!want.view_id || !(await store.has(want.view_id))) return send(404, { error: "nothing to open" }), true;
        const views = await store.listViews();
        const root = rootView(views);
        const steps = root ? pathTo(views, root.id, want.view_id) : [];
        return send(200, { view_id: want.view_id, at: want.at, trail: [...steps.map((s) => s.view_id), want.view_id] }), true;
      }

      if (route === "GET /api/trail") {
        const target = url.searchParams.get("view") ?? "";
        if (!(await store.has(target))) throw new NotFoundError(`no View ${target}`);
        const views = await store.listViews();
        const root = rootView(views);
        const steps = root ? pathTo(views, root.id, target) : [];
        return send(200, [...steps.map((s) => s.view_id), target]), true;
      }

      // ---- Gaps
      if (route === "GET /api/gaps") return send(200, await listGaps(spatial)), true;
      if (route === "POST /api/gaps") {
        const body = z
          .object({
            title: z.string(),
            intent: z.string().optional(),
            view: z.string(),
            modules: z.array(z.string()),
            milestone: z.string().optional(),
          })
          .parse(await readJson(req));
        return send(201, await createGap(spatial, body)), true;
      }
      const gapM = /^PATCH \/api\/gaps\/([^/]+)$/.exec(route);
      if (gapM) {
        const patch = z
          .object({
            title: z.string().optional(),
            intent: z.string().optional(),
            state: GapStateSchema.optional(),
            milestone: z.string().optional(),
            modules: z.array(z.string()).optional(),
          })
          .parse(await readJson(req));
        return send(200, await updateGap(spatial, decodeURIComponent(gapM[1]!), patch)), true;
      }

      // ---- Pins
      if (route === "GET /api/pins") return send(200, await spatial.pins.read()), true;
      if (route === "POST /api/pins" || route === "POST /api/pins/remove") {
        const pin = PinSchema.parse(await readJson(req));
        const doc = await resolveDocPath(spatial.root, pin.path);
        pin.path = doc.rel;
        if (route.endsWith("/remove")) return send(200, { removed: await spatial.pins.remove(pin) }), true;
        const real = doc.source ? doc.abs : absPath(spatial.root, await resolveChangePath(spatial.root, pin.path));
        if (!(await stat(real).catch(() => null)))
          throw new UserError(`${pin.path} does not exist`);
        return send(200, { added: await spatial.pins.add(pin) }), true;
      }

      // ---- Docs and OpenSpec
      if (route === "GET /api/docs") {
        const sources = await docSources(spatial);
        const docs = [];
        for (const s of sources) docs.push({ source: s, files: await walkMarkdown(spatial.root, s) });
        let openspec = null;
        if (await hasOpenSpec(spatial.root)) {
          const changes = [];
          for (const c of await listChanges(spatial.root)) {
            const tasks = await readFile(absPath(spatial.root, `${c.path}/tasks.md`), "utf8").catch(() => "");
            changes.push({ ...c, progress: taskProgress(tasks) });
          }
          openspec = { specs: await listSpecs(spatial.root), changes };
        }
        return send(200, { sources, docs, openspec }), true;
      }
      if (route === "GET /api/doc") {
        const doc = await resolveDocPath(spatial.root, url.searchParams.get("path") ?? "");
        const rel = doc.source ? doc.rel : await resolveChangePath(spatial.root, doc.rel);
        if (!rel.toLowerCase().endsWith(".md") || rel.startsWith(".spatial-local/"))
          throw new UserError("only .md docs are served");
        const text = await readFile(doc.source ? doc.abs : absPath(spatial.root, rel), "utf8").catch(() => {
          throw new NotFoundError(`no doc ${rel}`);
        });
        const mermaid = mermaidBlocks(text).map(({ index, title, flowchart }) => ({ index, title, flowchart }));
        return send(200, { path: rel, text, mermaid }), true;
      }
      const chM = /^GET \/api\/openspec\/changes\/([^/]+)$/.exec(route);
      if (chM) {
        const entry = await findChange(spatial.root, decodeURIComponent(chM[1]!));
        if (!entry) throw new NotFoundError(`no OpenSpec change ${chM[1]}`);
        return send(200, await readChange(spatial.root, entry)), true;
      }
      if (route === "POST /api/import") {
        const { path: p } = z.object({ path: z.string() }).parse(await readJson(req));
        return send(200, await importDocs(spatial, p, false)), true;
      }
      if (route === "POST /api/draft-view") {
        const b = z.object({ path: z.string(), index: z.number().int().min(1) }).parse(await readJson(req));
        return send(200, await draftViewFromDoc(spatial, b.path, b.index)), true;
      }

      // ---- Views
      const m = /^\/api\/views(?:\/([^/]+))?$/.exec(path);
      if (!m) return send(404, { error: "not found" }), true;
      const id = m[1] ? decodeURIComponent(m[1]) : undefined;
      if (req.method === "GET" && !id) return send(200, await store.list()), true;
      if (req.method === "GET" && id) return send(200, await store.get(id)), true;
      if (req.method === "PUT" && id) {
        const view = ViewSchema.parse(await readJson(req));
        if (view.id !== id) return send(400, { error: "the body's id must match the path" }), true;
        return send(200, await store.save(view)), true;
      }
      return send(405, { error: "method not allowed" }), true;
    } catch (err) {
      if (err instanceof NotFoundError) return send(404, { error: err.message }), true;
      if (err instanceof UserError) return send(400, { error: err.message }), true;
      if (err instanceof ZodError) return send(400, { error: err.issues.map((i) => i.message).join("; ") }), true;
      if (err instanceof SyntaxError) return send(400, { error: String(err.message) }), true;
      return send(500, { error: "internal error" }), true;
    }
  };
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 5_000_000) throw new SyntaxError("body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
