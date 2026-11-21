import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../core/errors.js";
import { AuditKindSchema, ProjectStore, SourceKindSchema } from "../core/project.js";
import { resolveView } from "../core/resolve.js";
import { compactScan, scanSource } from "../core/scan.js";
import type { Spatial } from "../core/storage.js";

type Guard = <T>(fn: () => Promise<T>) => Promise<T | { content: { type: "text"; text: string }[]; isError: boolean }>;
type Out = (data: unknown) => { content: { type: "text"; text: string }[] };

export const PROJECT_TOOL_NAMES = [
  "create_project",
  "get_project",
  "add_source",
  "list_sources",
  "record_audit",
  "save_report",
  "scan_source",
] as const;

/** The Project tools (PRD §9.1, §9.3). Sources are only ever read; reports go in .spatial/reports/. */
export function registerProjectTools(server: McpServer, spatial: Spatial, guard: Guard, json: Out, text: (t: string) => ReturnType<Out>): ProjectStore {
  const project = new ProjectStore(spatial.root);

  server.registerTool(
    "create_project",
    {
      description:
        "Make this folder a Spatial Views project: writes .spatial/project.json {name, created, sources, audits}. " +
        "Fails if there is one already.",
      inputSchema: { name: z.string().min(1) },
    },
    async ({ name }) => guard(async () => json(await project.create(name))),
  );

  server.registerTool(
    "get_project",
    { description: "Read .spatial/project.json: the name, the sources (with last_audit_sha) and past audits." },
    async () => guard(async () => json(await project.get())),
  );

  server.registerTool(
    "add_source",
    {
      description:
        "Register a folder as a read-only source: a repo, docs or diagrams. Windows (c:\\git\\api) or POSIX " +
        "paths. Without kind: repo if it has .git, diagrams if its name says so, else docs. The source is " +
        "never written to. Adding the same folder again returns the source already there.",
      inputSchema: {
        path: z.string().min(1),
        kind: SourceKindSchema.optional(),
        id: z.string().optional().describe("a file-safe id; made from the folder name if left out"),
      },
    },
    async (input) =>
      guard(async () => {
        const { source, added } = await project.addSource(input);
        return json({ added, source });
      }),
  );

  server.registerTool(
    "list_sources",
    {
      description: "List the project's sources (id, kind, path, added, last_audit_sha), optionally of one kind.",
      inputSchema: { kind: SourceKindSchema.optional() },
    },
    async ({ kind }) =>
      guard(async () => json((await project.get()).sources.filter((s) => !kind || s.kind === kind))),
  );

  server.registerTool(
    "record_audit",
    {
      description:
        "Record that an audit ran (pre-audit, update-state or post-audit), with its report. Each source it " +
        "read gets last_audit_sha: the sha given in shas, else the repo's current commit, else the time " +
        "(docs and diagrams). update-state reads changes since that.",
      inputSchema: {
        kind: AuditKindSchema,
        report: z.string().optional().describe("a report saved with save_report (name or .spatial/reports/<name>.md)"),
        sources: z.array(z.string()).optional().describe("the source ids read (default: all)"),
        shas: z.record(z.string(), z.string()).optional().describe("source id -> commit sha"),
      },
    },
    async (input) => guard(async () => json(await project.recordAudit(input))),
  );

  server.registerTool(
    "save_report",
    {
      description:
        "Write a markdown report to .spatial/reports/<name>.md (never anywhere else) and pin it to a View: " +
        "the one given, else the High Level View. Use for onboarding, changes and audit-report.",
      inputSchema: {
        name: z.string().min(1).describe("e.g. onboarding, changes-2026-11-21, audit-report"),
        markdown: z.string().min(1),
        view: z.string().optional().describe("View id or name to pin to (default: the high-level View)"),
      },
    },
    async ({ name, markdown, view }) =>
      guard(async () => {
        const all = await spatial.views.listViews();
        const target = view ? resolveView(all, view) : all.find((v) => v.type === "high-level");
        if (view && !target) throw new UserError(`no View ${view}`);
        const path = await project.saveReport(name, markdown);
        if (!target) return text(`wrote ${path}; not pinned (no high-level View yet; pass view, or pin it later)`);
        await spatial.pins.add({ path, kind: "view", view_id: target.id });
        return text(`wrote ${path}, pinned to View ${target.name} (${target.id})`);
      }),
  );

  server.registerTool(
    "scan_source",
    {
      description:
        "Read one source (read-only, size-capped) so you can draw it. Repos: tree, languages, manifests, " +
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
        const p = await project.get();
        const s = await project.source(source_id);
        const others = p.sources.filter((x) => x.id !== s.id).map((x) => x.id);
        const abs = project.sourcePath(s);
        const r = await scanSource(abs, s.kind, others, max_files ? { maxFiles: max_files } : {});
        return json({ source: s, ...compactScan(r) });
      }),
  );

  return project;
}
