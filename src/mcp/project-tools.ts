import { basename, resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readSettings } from "../core/approvals.js";
import { UserError } from "../core/errors.js";
import type { Session, Workspace } from "../core/home.js";
import { AuditKindSchema, localPath, SourceKindSchema } from "../core/project.js";
import { realPath, ScopeError } from "../core/scope.js";
import { samePath } from "../core/paths.js";
import { resolveView } from "../core/resolve.js";
import { compactScan, scanSource } from "../core/scan.js";
import { findRelated, parentsOf, siblingFolders } from "../core/suggest.js";
import type { Source } from "../core/schema.js";

type Guard = <T>(fn: () => Promise<T>) => Promise<T | { content: { type: "text"; text: string }[]; isError: boolean }>;
type Out = (data: unknown) => { content: { type: "text"; text: string }[] };

export const PROJECT_TOOL_NAMES = [
  "list_projects",
  "create_project",
  "use_project",
  "get_project",
  "add_source",
  "remove_source",
  "list_sources",
  "record_audit",
  "save_report",
  "scan_source",
  "suggest_sources",
] as const;

/** The tools that work with no project in use. Every other tool refuses until use_project. */
export const NO_PROJECT_TOOLS = ["list_projects", "create_project", "use_project"] as const;

/**
 * The Project tools (PRD §9.1, §9.3). The project is the boundary: the server
 * reads only the folders added with add_source, and never writes to them.
 * Everything the project makes goes in its own folder.
 */
export function registerProjectTools(
  server: McpServer,
  session: Session,
  guard: Guard,
  json: Out,
  text: (t: string) => ReturnType<Out>,
  /** The active project as the tools see it (the server passes it with its writes staged). */
  current: () => Workspace = () => session.current,
  /** True when this agent run already has changes waiting in Approvals. */
  hasPending: () => Promise<boolean> = async () => false,
): void {
  const ws = current;
  const spatial = () => ws().spatial;

  const summary = async () => {
    const w = ws();
    const p = await w.info();
    // How the project writes specs (Settings → Project → Spec format): the Skills follow it.
    const { spec_format } = await readSettings(w.spatial);
    return { ...p, spec_format, views: await w.spatial.views.list() };
  };

  server.registerTool(
    "list_projects",
    {
      description:
        "List the Spatial Views projects (slug, name, which one is active). Start every Skill here, then " +
        "use_project. A new install has none: create_project makes one.",
    },
    async () => guard(async () => json(await session.list())),
  );

  server.registerTool(
    "create_project",
    {
      description:
        "Create a project in the Spatial Views home folder (~/SpatialViews/projects/<slug>/) with an empty " +
        "System Overview View, and make it the active project. Then add_source each repo, docs or diagrams folder.",
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) =>
      guard(async () => {
        await session.create(name);
        return json({ ...(await summary()), active: true });
      }),
  );

  server.registerTool(
    "use_project",
    {
      description:
        "Make a project the active one (slug or name, from list_projects). Every other tool works on the " +
        "active project only, and reads only its sources.",
      inputSchema: { project: z.string().min(1).describe("slug or name") },
    },
    async ({ project }) =>
      guard(async () => {
        await session.use(project);
        return json({ active: true, ...(await summary()) });
      }),
  );

  server.registerTool(
    "get_project",
    {
      description:
        "The active project: name, slug, its sources (with last_audit_sha), past audits, its Views, and spec_format: " +
        "spatial-views (specs are PRD, MDD and Gap docs) or openspec (openspec/specs and openspec/changes).",
    },
    async () => guard(async () => json(await summary())),
  );

  server.registerTool(
    "add_source",
    {
      description:
        "Add a folder to the active project as a read-only source: a repo, docs or diagrams. Give the full " +
        "path, Windows (c:\\git\\api) or POSIX. Without kind: repo if it has .git, diagrams if its name says " +
        "so, else docs. A repo gets a module on the System Overview. The server only ever reads it, and " +
        "reads no folder that is not a source. Adding the same folder again returns the source already there.",
      inputSchema: {
        path: z.string().min(1),
        kind: SourceKindSchema.optional(),
        id: z.string().optional().describe("a file-safe id; made from the folder name if left out"),
        name: z.string().optional().describe("what to call it (default: the folder name)"),
      },
    },
    async (input) => guard(async () => json(await ws().addSource(input))),
  );

  server.registerTool(
    "remove_source",
    {
      description:
        "Take a source off the active project (id or path), and its module off the System Overview. The " +
        "folder itself is not touched. After this the server no longer reads it.",
      inputSchema: { source: z.string().min(1).describe("source id or path") },
    },
    async ({ source }) => guard(async () => json(await ws().removeSource(source))),
  );

  server.registerTool(
    "list_sources",
    {
      description: "List the active project's sources (id, name, kind, path, added, last_audit_sha), optionally of one kind.",
      inputSchema: { kind: SourceKindSchema.optional() },
    },
    async ({ kind }) =>
      guard(async () => json((await ws().project.get()).sources.filter((s) => !kind || s.kind === kind))),
  );

  server.registerTool(
    "record_audit",
    {
      description:
        "Record that an audit ran (pre-audit, update-state or post-audit), with its report. Each source it " +
        "read gets last_audit_sha: the sha given in shas, else the repo's current commit, else the time " +
        "(docs and diagrams). update-state reads changes since that. A pre-audit also sets the project's " +
        "root_view_id (the System Overview), the View the project always opens on.",
      inputSchema: {
        kind: AuditKindSchema,
        report: z.string().optional().describe("a report saved with save_report (its name, or reports/<name>.md)"),
        sources: z.array(z.string()).optional().describe("the source ids read (default: all)"),
        shas: z.record(z.string(), z.string()).optional().describe("source id -> commit sha"),
      },
    },
    async (input) =>
      guard(async () => {
        const w = ws();
        // A pre-audit sets root_view_id: the project always opens on its System Overview.
        const root = input.kind === "pre-audit" ? (await w.landing())?.id : undefined;
        return json(await w.project.recordAudit({ ...input, ...(root ? { root_view_id: root } : {}) }));
      }),
  );

  server.registerTool(
    "save_report",
    {
      description:
        "Write a markdown report to the project's reports/<name>.md (never anywhere else, never into a source) " +
        "and pin it to a View: the one given, else the System Overview. Use for onboarding, changes and audit-report.",
      inputSchema: {
        name: z.string().min(1).describe("e.g. onboarding, changes-2026-11-21, audit-report"),
        markdown: z.string().min(1),
        view: z.string().optional().describe("View id or name to pin to (default: the System Overview)"),
      },
    },
    async ({ name, markdown, view }) =>
      guard(async () => {
        const all = await spatial().views.listViews();
        const target = view ? resolveView(all, view) : await ws().overview(false);
        if (view && !target) throw new UserError(`no View ${view}`);
        // A report goes with the run's changes: with approvals on, it waits in the same Approval.
        // An audit that changed nothing has no Approval, so its report is written straight away
        // (to the project's reports/, never to a source) and no empty Approval is made.
        const w = (await hasPending()) ? ws() : session.current;
        await w.project.get();
        const path = await w.spatial.docs.write(w.project.reportRel(name), markdown.endsWith("\n") ? markdown : markdown + "\n");
        if (!target) return text(`wrote ${path}; not pinned (no System Overview yet; pass view, or pin it later)`);
        await w.spatial.pins.add({ path, kind: "view", view_id: target.id });
        return text(`wrote ${path}, pinned to View ${target.name} (${target.id})`);
      }),
  );

  server.registerTool(
    "scan_source",
    {
      description:
        "Read one of the active project's sources (read-only, size-capped) so you can draw it. Only a " +
        "source id (or its path) from list_sources: any other folder is refused. Symlinks are not followed. " +
        "Repos: tree, languages, manifests, " +
        "entry points, HTTP routes, queue and DB use, and calls to other sources (target is the source id). " +
        "Docs: the .md files (kind prd, sdd, tdd, pbi, openspec-spec, ...) and OpenSpec specs and changes. " +
        "Diagrams: Mermaid and draw.io parsed to nodes and edges (sequence diagrams to participants and " +
        "messages); images, PDFs and Miro CSVs are listed for you to open and read. Empty lists are left " +
        "out; truncated says a cap was hit.",
      inputSchema: {
        source_id: z.string().min(1).describe("a source id from list_sources"),
        max_files: z.number().int().positive().max(20000).optional().describe("files walked (default 5000)"),
      },
    },
    async ({ source_id, max_files }) =>
      guard(async () => {
        const w = ws();
        const p = await w.project.get();
        const s = p.sources.find((x) => x.id === source_id) ?? (await sourceByPath(w, source_id));
        if (!s) throw new ScopeError(`${source_id} is not a source of ${p.name}. Allowed: ${await w.allowed()}`);
        const others = p.sources.filter((x) => x.id !== s.id).map((x) => x.id);
        const abs = await realPath(w.project.sourcePath(s));
        const r = await scanSource(abs, s.kind, others, max_files ? { maxFiles: max_files } : {});
        return json({ source: s, ...compactScan(r) });
      }),
  );

  server.registerTool(
    "suggest_sources",
    {
      description:
        "Which other repos does this source point at? Read-only, and only inside the source (a source id " +
        "from list_sources). Evidence: internal package dependencies, API base URLs and hostnames, queue and " +
        "topic names, git remotes and submodules, docker-compose and k8s service names, and docs that name " +
        "another repo. Returns [{name, evidence: [{file, line, text}], candidate_paths}]. candidate_paths " +
        "are folders next to the project's sources whose name matches, found by listing those folders only: " +
        "nothing inside them is read. Adds nothing: ask the user, then add_source the ones they want.",
      inputSchema: { source_id: z.string().min(1).describe("a source id from list_sources") },
    },
    async ({ source_id }) =>
      guard(async () => {
        const w = ws();
        const p = await w.project.get();
        const s = p.sources.find((x) => x.id === source_id) ?? (await sourceByPath(w, source_id));
        if (!s) throw new ScopeError(`${source_id} is not a source of ${p.name}. Allowed: ${await w.allowed()}`);
        const real = await Promise.all(p.sources.map((x) => realPath(w.project.sourcePath(x))));
        const mine = new Set(real.map((x) => resolve(x)));
        const siblings = (await siblingFolders(parentsOf(real))).filter((x) => !mine.has(resolve(x)));
        const self = p.sources.flatMap((x, i) => [x.id, x.name ?? x.id, basename(real[i]!)]);
        const abs = real[p.sources.findIndex((x) => x.id === s.id)]!;
        return json(await findRelated(abs, { self, siblings }));
      }),
  );

}

/** The source whose folder is exactly this path, as written or by the source's real path (no other folder is looked at). */
async function sourceByPath(w: Workspace, path: string): Promise<Source | undefined> {
  const p = await w.project.get();
  let want: string;
  try {
    want = resolve(localPath(w.spatial.root, path));
  } catch {
    return undefined;
  }
  for (const s of p.sources) {
    const at = resolve(w.project.sourcePath(s));
    if (s.path === path.trim() || samePath(at, want) || samePath(await realPath(at), want)) return s;
  }
  return undefined;
}
