import { z } from "zod";

/**
 * The data in `.spatial/`, one JSON file per View and per Gap, plus pins.json.
 * React Flow reads the modules and connections directly; the AI is served the
 * same data as XML. `npm run schema` writes these as JSON Schema to schema/.
 */
const Id = z.string().regex(/^[A-Za-z0-9_-]+$/, "an id is letters, digits, - and _");

export const ViewTypeSchema = z.enum(["high-level", "repo", "sub-view", "feature"]);

export const ModuleSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  x: z.number().default(0),
  y: z.number().default(0),
  description: z.string().optional(),
  /** The sub-view this module drills into (the View hierarchy). */
  linked_view_id: z.string().min(1).optional(),
  /** Source files on the module, repo-relative. */
  files: z.array(z.string().min(1)).optional(),
  /** The swim lane (a lane id on this View) the module sits in: who owns the work. */
  lane: z.string().min(1).optional(),
});

export const ConnectionSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
});

/** A Feature: a named group of modules on one View (made with the lasso). */
export const FeatureSchema = z.object({
  id: Id,
  name: z.string().min(1),
  module_ids: z.array(z.string().min(1)).default([]),
});

/** A swim lane: one per team or person, drawn as a horizontal band. */
export const LaneSchema = z.object({
  id: Id,
  label: z.string().min(1),
});

/** flow (the default): modules and connections. sequence: participants (the modules, left to right) and ordered messages. */
export const ViewKindSchema = z.enum(["flow", "sequence"]);

export const MessageKindSchema = z.enum(["sync", "async", "reply"]);

/** One message in a sequence View, from one participant to another, in order. */
export const MessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  text: z.string(),
  kind: MessageKindSchema.optional(),
});

export const ViewSchema = z.object({
  id: Id,
  name: z.string(),
  type: ViewTypeSchema.default("sub-view"),
  /** sequence: the modules are the participants and `messages` the ordered calls. Left out: flow. */
  kind: ViewKindSchema.optional(),
  /** Swim lanes, top to bottom. */
  lanes: z.array(LaneSchema).optional(),
  /** Sequence Views: the messages, in order. */
  messages: z.array(MessageSchema).optional(),
  modules: z.array(ModuleSchema).default([]),
  connections: z.array(ConnectionSchema).default([]),
  features: z.array(FeatureSchema).optional(),
  /** A View drafted by import (from a Mermaid flowchart), not yet reviewed. */
  draft: z.boolean().optional(),
  /** Where a drafted View came from: `<path>#<n>` (the n-th Mermaid block). */
  source: z.string().optional(),
});

export const GapStateSchema = z.enum(["open", "building", "done", "cancelled"]);

/** A Gap, one per file in `.spatial/gaps/<id>.json`. */
export const GapSchema = z.object({
  id: Id,
  title: z.string().min(1),
  intent: z.string().default(""),
  view_id: z.string().min(1),
  module_ids: z.array(z.string().min(1)).default([]),
  state: GapStateSchema.default("open"),
  /** The OpenSpec change (openspec/changes/<id>/) this Gap follows. */
  openspec_change: z.string().optional(),
  milestone: z.string().optional(),
  /** Raised by an audit (drift, a missing requirement) and not yet confirmed by a person. */
  draft: z.boolean().optional(),
});

/** A pin maps a repo path (a spec, a change folder, any .md) to a part of the picture. */
export const PinSchema = z.discriminatedUnion("kind", [
  z.object({ path: z.string().min(1), kind: z.literal("view"), view_id: z.string().min(1) }),
  z.object({
    path: z.string().min(1),
    kind: z.literal("module"),
    view_id: z.string().min(1),
    module_id: z.string().min(1),
  }),
  z.object({
    path: z.string().min(1),
    kind: z.literal("feature"),
    view_id: z.string().min(1),
    feature_id: z.string().min(1),
  }),
  z.object({ path: z.string().min(1), kind: z.literal("gap"), gap_id: z.string().min(1) }),
]);

/** `.spatial/pins.json`. The docs themselves are never rewritten to hold pins. */
export const PinsFileSchema = z.object({
  /** Extra doc folders added by import_docs (docs/ and openspec/ are always read). */
  sources: z.array(z.string().min(1)).default([]),
  pins: z.array(PinSchema).default([]),
});

// ---- Projects (M1) ------------------------------------------------------

export const SourceKindSchema = z.enum(["repo", "docs", "diagrams"]);
export const AuditKindSchema = z.enum(["pre-audit", "update-state", "post-audit"]);

export const SourceSchema = z.object({
  id: Id,
  /** What people call it (the folder name unless given). */
  name: z.string().optional(),
  kind: SourceKindSchema,
  /** As given: Windows (`c:\git\api`) or POSIX (`/home/me/api`), or relative to the project. */
  path: z.string().min(1),
  added: z.string(),
  /** The commit (repos) or ISO time (docs, diagrams) of the last audit that read this source. */
  last_audit_sha: z.string().optional(),
});

export const AuditSchema = z.object({
  kind: AuditKindSchema,
  at: z.string(),
  /** The report, as pinned: `reports/<name>.md` (`.spatial/reports/<name>.md` in a single-repo project). */
  report: z.string().optional(),
});

export const ProjectSchema = z.object({
  name: z.string().min(1),
  /** The folder name under `~/.spatial-views/projects/` (home projects). */
  slug: z.string().optional(),
  created: z.string(),
  sources: z.array(SourceSchema).default([]),
  audits: z.array(AuditSchema).default([]),
});

export type SourceKind = z.infer<typeof SourceKindSchema>;
export type AuditKind = z.infer<typeof AuditKindSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type Audit = z.infer<typeof AuditSchema>;
export type Project = z.infer<typeof ProjectSchema>;

export type ViewType = z.infer<typeof ViewTypeSchema>;
export type ViewKind = z.infer<typeof ViewKindSchema>;
export type Lane = z.infer<typeof LaneSchema>;
export type MessageKind = z.infer<typeof MessageKindSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type Module = z.infer<typeof ModuleSchema>;
export type Connection = z.infer<typeof ConnectionSchema>;
export type Feature = z.infer<typeof FeatureSchema>;
export type View = z.infer<typeof ViewSchema>;
export type GapState = z.infer<typeof GapStateSchema>;
export type Gap = z.infer<typeof GapSchema>;
export type Pin = z.infer<typeof PinSchema>;
export type PinsFile = z.infer<typeof PinsFileSchema>;

/** The short form used by list_views and the canvas's View picker. */
export interface ViewSummary {
  id: string;
  name: string;
  type: ViewType;
  modules: number;
  draft?: boolean;
  kind?: "sequence";
}

export function summarize(view: View): ViewSummary {
  const s: ViewSummary = { id: view.id, name: view.name, type: view.type, modules: view.modules.length };
  if (view.draft) s.draft = true;
  if (view.kind === "sequence") s.kind = "sequence";
  return s;
}

/** Where the published JSON Schemas live (schema/*.schema.json in the repo). */
export const SCHEMA_BASE = "https://raw.githubusercontent.com/Hotchilli-Cloud/spatial-views/main/schema/";

/** The JSON Schemas for the file kinds in `.spatial/`. */
export function jsonSchemas(): Record<string, object> {
  const one = (name: string, title: string, schema: z.ZodType) => ({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${SCHEMA_BASE}${name}.schema.json`,
    title,
    ...(z.toJSONSchema(schema, { io: "input", target: "draft-2020-12" }) as Record<string, unknown>),
  });
  return {
    view: one("view", "Spatial Views: a View (.spatial/views/<id>.json)", ViewSchema),
    gap: one("gap", "Spatial Views: a Gap (.spatial/gaps/<id>.json)", GapSchema),
    pins: one("pins", "Spatial Views: the pin map (.spatial/pins.json)", PinsFileSchema),
    project: one("project", "Spatial Views: a project and its sources (~/.spatial-views/projects/<slug>/project.json)", ProjectSchema),
  };
}
