import { loadToolbox, loadTypes, userToolboxDir } from "./types.js";
import { ensureHome } from "./home.js";
import { openFolder as systemOpenFolder } from "./open-folder.js";
import { createDoc } from "./newdoc.js";
import { layoutView, typeLayout } from "./layout.js";
import { flags } from "./flags.js";
import { folderId, newDoc, newView, placeItem, projectTree, renameDoc, restoreItem, saveFolders } from "./tree.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { z, ZodError } from "zod";
import { trailTo } from "./context.js";
import { docSources, draftViewFromDoc, importDocs, mermaidBlocks, walkMarkdown } from "./docs.js";
import { UserError } from "./errors.js";
import { createGap, listGaps, updateGap } from "./gaps.js";
import { findChange, hasOpenSpec, listChanges, listSpecs, readChange, resolveChangePath, taskProgress } from "./openspec.js";
import { absPath, repoPath } from "./paths.js";
import {
  approveItem,
  decideChange,
  denyItem,
  ApprovalStore,
  readSettings,
  summarizeApproval,
  writeSettings,
  StaleError,
} from "./approvals.js";
import { docExists, readDoc, resolveDocPath } from "./project.js";
import { DecisionSchema, GapStateSchema, PinSchema, SettingsSchema, ViewSchema } from "./schema.js";
import { Session } from "./home.js";
import { NoProjectError } from "./scope.js";
import { readStorageConfig, storageInfo, StorageKindSchema, writeStorageConfig, type StorageKind } from "./storage/config.js";
import { NotFoundError, Spatial } from "./storage.js";
import { readOpen } from "./storage/local.js";
import type { EventSourceLike } from "./storage/events.js";
import type { SpatialEvent } from "./watch.js";

/** A project's live changes (ProjectEvents, or a ViewWatcher over its folder). */
export type Watcher = Pick<EventSourceLike, "subscribe" | "close">;
/** Makes the watcher for a project's data, when the canvas switches project. */
export type WatcherFactory = (spatial: Spatial) => Watcher;

/** Settings → Storage: where the choice is saved, and which backend is running now. */
export interface StorageApi {
  /** The home folder (its config.json holds the choice). Without it, the storage routes answer 404. */
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** The backend this process opened. */
  running?: StorageKind;
}

/**
 * The canvas's local HTTP API over the active project (127.0.0.1 only):
 *   GET  /api/storage            {kind, from, where, url_set, running}: the saved choice (never the URL)
 *   PUT  /api/storage            {kind: folder | postgres, url?}: save it (used from the next start)
 *   GET  /api/projects           {projects, active}: every project, and the active one's slug
 *   POST /api/projects           create a project ({name}) and switch to it
 *   POST /api/projects/use       switch project ({project}: slug or name)
 *   GET  /api/project            the active project: name, slug, sources, audits
 *   GET  /api/views              summaries
 *   GET  /api/views/:id          one View (JSON)
 *   PUT  /api/views/:id          save a View
 *   GET  /api/home               {view_id}: the View the project always opens on (root_view_id, else System Overview)
 *   GET  /api/toolbox            the toolboxes: {toolboxes: [{id, name, icon, enabled, types, docs}], types, docs, errors}
 *   POST /api/toolbox/open-folder open the user's toolboxes folder (~/SpatialViews/toolboxes) in the file manager: {dir}
 *   POST /api/docs/new           a doc from a doc type's template, pinned ({type, view_id, module_id?, title?})
 *   GET  /api/views/:id/versions        the history, newest first ({n, at, by, name?, note?, summary})
 *   GET  /api/views/:id/versions/:n     one version, with its data (read only)
 *   POST /api/views/:id/versions/:n/restore   write it as a new version ({note?})
 *   PUT  /api/views/:id/versions[/:n]   name it ({name}; null clears); no n: snapshot the View as it is now
 *   /api/doc-versions[/:n][/restore]?path=   the same for a doc
 *   POST /api/views/:id/layout   Tidy layout: lay the View out ({direction?: right | down, sizes?: {id: {w, h}}, view?, save?});
 *                                `view` lays out that draft instead of the stored View; `save: false` returns it unsaved
 *   GET  /api/open               the View open_view asked for, with its breadcrumb trail
 *   GET  /api/trail?view=        the breadcrumb trail from the top View down to a View
 *   GET  /api/gaps               every Gap (states follow their OpenSpec change)
 *   POST /api/gaps               create a Gap from modules (and its OpenSpec change)
 *   PATCH /api/gaps/:id          change a Gap
 *   GET  /api/pins               the pin map
 *   POST /api/pins               add a pin; POST /api/pins/remove removes one
 *   GET  /api/docs               doc sources, their .md files, and OpenSpec specs and changes
 *   GET  /api/doc?path=          one .md file, with its Mermaid blocks
 *   GET  /api/project-doc?path=  one of the project's own docs (the Project panel's editor): {path, text}
 *   PUT  /api/doc?path=          save a doc ({text}); a new version
 *   POST /api/doc/delete         delete a doc ({path}); kept in its versions, so it can be restored
 *   POST /api/doc/rename         rename a doc ({path, title}): its first heading
 *   GET  /api/tree               the Project panel: folders, docs and Views in them, deleted items, doc types
 *   PUT  /api/tree/folders       the folders, in order ({folders: [{id?, name, parent?}]}; no id: a new folder; parent: the folder it sits in)
 *   POST /api/tree/place         put a doc or View in a folder ({kind, ref, folder})
 *   POST /api/tree/new-doc       a doc from a doc type's template ({type, title?, folder?})
 *   POST /api/tree/new-view      an empty View ({name?, folder?})
 *   POST /api/tree/restore       restore a deleted doc or View from its newest version ({kind, ref})
 *   POST /api/views/:id/delete   delete a View; kept in its versions, so it can be restored
 *   GET  /api/openspec/changes/:id   a change: proposal, tasks, design and delta specs
 *   POST /api/import             import a docs folder ({path})
 *   POST /api/draft-view         a draft View from a Mermaid flowchart ({path, index})
 *   GET  /api/settings           {ai_changes: approval | direct, follow, disabled_toolboxes}; PUT changes them
 *   GET  /api/approvals          approval summaries, newest first
 *   GET  /api/approvals/:id      one approval, every change with its before and after
 *   POST /api/approvals/:id/changes/:cid   {decision: approved | denied | null}
 *   POST /api/approvals/:id/approve        apply the head, atomically, as a new version ({note, rev}; 409 if amended since rev)
 *   POST /api/approvals/:id/deny           discard the draft; the live content stays ({note})
 *   GET  /api/events             Server-Sent Events, one per change in the project's data, from
 *                                MCP or anyone: `view`, `gap` and `approval` ({id, removed}),
 *                                `pins`, `settings`, `open_view` (open_view asked to show a View),
 *                                and `project` (the canvas switched project)
 *   GET  /api/flags              {experimental}: SPATIAL_VIEWS_EXPERIMENTAL=1 shows Gaps and Features
 * Every other route needs an active project: with none it answers 409. Settings and
 * Approvals are the active project's (`<data>/settings.json`, `<data>/approvals/`).
 * Returns false for any other path, so the caller can serve the app.
 *
 * Only requests addressed to this machine are answered (a Host check against
 * DNS rebinding), and writes must be JSON (so another site's page can't post here).
 */
export interface ApiOptions {
  /** Opens a folder in the file manager (Settings, "Open toolboxes folder"). Default: the system's. */
  openFolder?: (dir: string) => Promise<void>;
}

export function createApiHandler(target: Spatial | Session, watch?: Watcher | WatcherFactory, opts: StorageApi & ApiOptions = {}) {
  const session = target instanceof Session ? target : Session.fixed(target);
  // Live events come from the active project's watcher; switching project swaps it.
  const listeners = new Set<(name: string, data: unknown) => void>();
  const emit = (name: string, data: unknown) => listeners.forEach((fn) => fn(name, data));
  let watcher: Watcher | null = null;
  let off: (() => void) | null = null;
  const attach = (w: Watcher | null) => {
    off?.();
    watcher = w;
    // `open` is EventSource's own connection event, so open_view requests go out as `open_view`.
    off = w ? w.subscribe((e: SpatialEvent) => emit(e.type === "open" ? "open_view" : e.type, e)) : null;
  };
  if (typeof watch === "function") {
    if (session.hasProject) attach(watch(session.spatial));
    session.onChange((ws) => {
      const old = watcher;
      attach(ws ? watch(ws.spatial) : null);
      old?.close();
      emit("project", { slug: ws?.slug ?? null });
    });
  } else if (watch) attach(watch);
  const live = typeof watch === "function" || watch !== undefined;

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

    if (path === "/api/events" && req.method === "GET" && live) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write("retry: 1000\n: connected\n\n");
      const fn = (name: string, data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      listeners.add(fn);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => (listeners.delete(fn), clearInterval(ping)));
      return true;
    }
    const route = `${req.method} ${path}`;
    try {
      // ---- Storage (Settings → Storage; works with no project active)
      if ((route === "GET /api/storage" || route === "PUT /api/storage") && opts.home) {
        if (route === "PUT /api/storage") {
          const body = z.object({ kind: StorageKindSchema, url: z.string().optional() }).strict().parse(await readJson(req));
          await writeStorageConfig(opts.home, body);
        }
        const info = storageInfo(await readStorageConfig(opts.home, opts.env ?? process.env));
        return send(200, { ...info, ...(opts.running ? { running: opts.running } : {}) }), true;
      }

      // ---- Projects (work with no project active)
      if (route === "GET /api/flags") return send(200, flags()), true;
      // The user's toolboxes folder (~/SpatialViews/toolboxes): made if missing, opened in the file manager.
      if (route === "POST /api/toolbox/open-folder") {
        const dir = userToolboxDir(session.home.dir);
        await ensureHome(session.home.dir);
        await (opts.openFolder ?? systemOpenFolder)(dir);
        return send(200, { dir }), true;
      }
      if (route === "GET /api/projects") {
        const projects = await session.list();
        return send(200, { projects, active: projects.find((p) => p.active)?.slug ?? null }), true;
      }
      if (route === "POST /api/projects") {
        const { name } = z.object({ name: z.string() }).parse(await readJson(req));
        const ws = await session.create(name);
        return send(201, await ws.info()), true;
      }
      if (route === "POST /api/projects/use") {
        const { project } = z.object({ project: z.string() }).parse(await readJson(req));
        const ws = await session.use(project);
        return send(200, await ws.info()), true;
      }

      // Everything else is the active project's.
      const spatial = session.spatial;
      const store = spatial.views;
      const approvals = new ApprovalStore(spatial);
      if (route === "GET /api/project") return send(200, await session.current.info()), true;

      // Where the project opens: always its root View (never the last one saved or opened).
      if (route === "GET /api/home") {
        const home = await session.current.landing();
        return send(200, { view_id: home?.id ?? null }), true;
      }

      if (route === "GET /api/open") {
        const want = await readOpen(spatial.localDir);
        if (!want.view_id || !(await store.has(want.view_id))) return send(404, { error: "nothing to open" }), true;
        return send(200, { view_id: want.view_id, at: want.at, trail: trailTo(await store.listViews(), want.view_id, (await session.current.landing())?.id) }), true;
      }

      if (route === "GET /api/trail") {
        const target = url.searchParams.get("view") ?? "";
        if (!(await store.has(target))) throw new NotFoundError(`no View ${target}`);
        return send(200, trailTo(await store.listViews(), target, (await session.current.landing())?.id)), true;
      }

      // ---- Settings and approvals
      if (route === "GET /api/settings") return send(200, await readSettings(spatial)), true;
      if (route === "PUT /api/settings") {
        const patch = SettingsSchema.partial().strict().parse(await readJson(req));
        return send(200, await writeSettings(spatial, patch)), true;
      }
      if (route === "GET /api/approvals") return send(200, (await approvals.list()).map(summarizeApproval)), true;
      const prM = /^(GET|POST) \/api\/approvals\/([^/]+)(?:\/(approve|deny)|\/changes\/([^/]+))?$/.exec(route);
      if (prM) {
        const [, method, rawId, action, changeId] = prM;
        const id = decodeURIComponent(rawId!);
        if (method === "GET" && !action && !changeId) return send(200, await approvals.get(id)), true;
        if (method === "POST" && changeId) {
          const { decision } = z.object({ decision: DecisionSchema.nullable() }).parse(await readJson(req));
          return send(200, await decideChange(approvals, id, decodeURIComponent(changeId), decision)), true;
        }
        if (method === "POST" && action) {
          // rev: how many revisions the person saw; approve refuses (409) if the AI amended it since.
          const { note, rev } = z.object({ note: z.string().optional(), rev: z.number().int().nonnegative().optional() }).parse(await readJson(req));
          try {
            const p = action === "approve" ? await approveItem(spatial, approvals, id, note, rev) : await denyItem(approvals, id, note);
            return send(200, p), true;
          } catch (err) {
            if (err instanceof StaleError) return send(409, { error: err.message, stale: true, rev: err.rev }), true;
            throw err;
          }
        }
        return send(405, { error: "method not allowed" }), true;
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
        const doc = await resolveDocPath(spatial, pin.path);
        pin.path = doc.rel;
        if (route.endsWith("/remove")) return send(200, { removed: await spatial.pins.remove(pin) }), true;
        const real = doc.source || doc.report ? doc : await resolveDocPath(spatial, await resolveChangePath(spatial.root, pin.path));
        if (!(await docExists(spatial, real))) throw new UserError(`${pin.path} does not exist`);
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
        const doc = await resolveDocPath(spatial, url.searchParams.get("path") ?? "");
        const rel = doc.source ? doc.rel : await resolveChangePath(spatial.root, doc.rel);
        if (!rel.toLowerCase().endsWith(".md") || rel.startsWith(".spatial-local/"))
          throw new UserError("only .md docs are served");
        const text = await readDoc(spatial, doc.source || doc.report ? doc : await resolveDocPath(spatial, rel));
        if (text === null) throw new NotFoundError(`no doc ${rel}`);
        const mermaid = mermaidBlocks(text).map(({ index, title, flowchart }) => ({ index, title, flowchart }));
        return send(200, { path: rel, text, mermaid }), true;
      }
      if (route === "GET /api/project-doc") {
        const path = spatial.docs.rel(url.searchParams.get("path") ?? "");
        const text = await spatial.docs.liveRead(path);
        if (text === null) throw new NotFoundError(`no doc ${path}`);
        return send(200, { path, text }), true;
      }
      if (route === "PUT /api/doc") {
        const { text } = z.object({ text: z.string().max(2_000_000) }).parse(await readJson(req));
        const path = spatial.docs.rel(url.searchParams.get("path") ?? "");
        if ((await spatial.docs.liveRead(path)) === null) throw new NotFoundError(`no doc ${path}`);
        return send(200, { path: await spatial.docs.write(path, text) }), true;
      }
      if (route === "POST /api/doc/delete") {
        const { path: p } = z.object({ path: z.string().min(1) }).parse(await readJson(req));
        return send(200, { path: await spatial.docs.remove(p) }), true;
      }
      if (route === "POST /api/doc/rename") {
        const b = z.object({ path: z.string().min(1), title: z.string().min(1).max(200) }).parse(await readJson(req));
        return send(200, { path: await renameDoc(spatial, b.path, b.title) }), true;
      }
      // ---- The Project panel
      if (route === "GET /api/tree") return send(200, await projectTree(spatial)), true;
      if (route === "PUT /api/tree/folders") {
        const b = z.object({ folders: z.array(z.object({ id: z.string().min(1).optional(), name: z.string().min(1).max(60), parent: z.string().min(1).optional() })) }).parse(await readJson(req));
        const taken = b.folders.flatMap((f) => (f.id ? [{ id: f.id, name: f.name }] : []));
        const out: { id: string; name: string; parent?: string }[] = [];
        for (const f of b.folders) {
          const id = f.id ?? folderId(f.name, [...taken, ...out]);
          out.push({ id, name: f.name, ...(f.parent ? { parent: f.parent } : {}) });
        }
        return send(200, await saveFolders(spatial, out)), true;
      }
      if (route === "POST /api/tree/place") {
        const b = z.object({ kind: z.enum(["doc", "view"]), ref: z.string().min(1), folder: z.string().min(1) }).parse(await readJson(req));
        await placeItem(spatial, b.kind, b.kind === "doc" ? spatial.docs.rel(b.ref) : b.ref, b.folder);
        return send(200, { ok: true }), true;
      }
      if (route === "POST /api/tree/new-doc") {
        const b = z.object({ type: z.string().min(1), title: z.string().max(200).optional(), folder: z.string().optional() }).parse(await readJson(req));
        return send(201, await newDoc(spatial, b)), true;
      }
      if (route === "POST /api/tree/new-view") {
        const b = z.object({ name: z.string().max(200).optional(), folder: z.string().optional() }).parse(await readJson(req));
        return send(201, await newView(spatial, b)), true;
      }
      if (route === "POST /api/tree/restore") {
        const b = z.object({ kind: z.enum(["doc", "view"]), ref: z.string().min(1) }).parse(await readJson(req));
        await restoreItem(spatial, b.kind, b.ref);
        return send(200, { ok: true }), true;
      }
      const delM = /^POST \/api\/views\/([^/]+)\/delete$/.exec(route);
      if (delM) {
        await store.delete(decodeURIComponent(delM[1]!));
        return send(200, { ok: true }), true;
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

      // ---- The toolboxes (toolboxes/*.yaml: built-in, user, project)
      if (route === "GET /api/toolbox") return send(200, await loadToolbox(spatial.dataDir, { user: userToolboxDir(session.home.dir) })), true;
      if (route === "POST /api/docs/new") {
        const b = z
          .object({ type: z.string().min(1), view_id: z.string().optional(), module_id: z.string().optional(), title: z.string().optional() })
          .parse(await readJson(req));
        const view = b.view_id ? await spatial.views.get(b.view_id) : undefined;
        const module = b.module_id ? view?.modules.find((m) => m.id === b.module_id) : undefined;
        if (b.module_id && !module) throw new NotFoundError(`no module ${b.module_id} on ${b.view_id}`);
        return send(201, await createDoc(spatial, { dirs: { user: userToolboxDir(session.home.dir) }, type: b.type, ...(b.title ? { title: b.title } : {}), ...(view ? { view } : {}), ...(module ? { module } : {}) })), true;
      }

      // ---- Versions (Views and Docs): read, name, restore (restore writes a new version)
      const vm = /^\/api\/(?:views\/([^/]+)\/versions|doc-versions)(?:\/(\d+))?(?:\/(restore))?$/.exec(path);
      if (vm) {
        const n = vm[2] ? Number(vm[2]) : undefined;
        const isView = vm[1] !== undefined;
        const of = isView ? decodeURIComponent(vm[1]!) : spatial.docs.rel(url.searchParams.get("path") ?? "");
        if (isView && !(await store.has(of)) && !(await store.versions.latest(of))) throw new NotFoundError(`no View ${of}`);
        const versions = isView ? store.versions : spatial.docs.history;
        if (req.method === "GET" && n === undefined && !vm[3]) return send(200, await versions.history(of)), true;
        if (req.method === "GET" && n !== undefined && !vm[3]) return send(200, await versions.get(of, n)), true;
        if (req.method === "POST" && n !== undefined && vm[3]) {
          const { note } = z.object({ note: z.string().optional() }).parse(await readJson(req));
          if (isView) return send(200, await store.restore(of, n, note ? { note } : {})), true;
          await spatial.docs.restore(of, n, note ? { note } : {});
          return send(200, { path: of, restored_from: n }), true;
        }
        if (req.method === "PUT" && !vm[3]) {
          const { name } = z.object({ name: z.string().max(120).nullable() }).parse(await readJson(req));
          const v = isView ? await store.nameVersion(of, name, n) : await spatial.docs.nameVersion(of, name, n);
          const { data: _d, ...head } = v;
          return send(200, head), true;
        }
        return send(405, { error: "method not allowed" }), true;
      }

      // ---- Views
      // Tidy layout (a person asked): lay out the whole View on the server, where ELK runs.
      const lm = /^POST \/api\/views\/([^/]+)\/layout$/.exec(route);
      if (lm) {
        const b = z
          .object({
            direction: z.enum(["right", "down"]).optional(),
            sizes: z.record(z.string(), z.object({ w: z.number().positive(), h: z.number().positive() })).optional(),
            // The canvas lays out its unsaved draft and keeps the result as a draft too.
            view: ViewSchema.optional(),
            save: z.boolean().optional(),
          })
          .parse(await readJson(req));
        const id = decodeURIComponent(lm[1]!);
        if (b.view && b.view.id !== id) return send(400, { error: "view id does not match the path" }), true;
        const v = b.view ?? (await store.get(id));
        if (v.kind === "sequence") return send(400, { error: "a sequence View is laid out already" }), true;
        // The types give each module its tier (its row) and send externals to the side; measured sizes win.
        const hints = typeLayout(v, await loadTypes(spatial.dataDir, { user: userToolboxDir(session.home.dir) }));
        const laid = await layoutView(v, { ...hints, ...(b.direction ? { direction: b.direction } : {}), ...(b.sizes ? { sizes: b.sizes } : {}) });
        if (b.save === false) return send(200, { ...laid, auto_layout: true }), true;
        return send(200, await store.save({ ...laid, auto_layout: true })), true;
      }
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
      if (err instanceof NoProjectError) return send(409, { error: err.message }), true;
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
