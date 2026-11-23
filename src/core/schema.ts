import { z } from "zod";
import { TypeEntrySchema, ToolboxFileSchema } from "./types.js";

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
  /** Its module type (types/<id>.yaml): the icon, colour, size and properties schema. */
  type: z.string().min(1).optional(),
  /** Its property values, by the type's property names. */
  properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

/** A point on the canvas (a bend in a connection). */
export const PointSchema = z.object({ x: z.number(), y: z.number() });

export const ConnectionSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  /** Bend points a person placed, in order from `from` to `to`. Left out: routed automatically (orthogonal). */
  bends: z.array(PointSchema).optional(),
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
  /** The positions are still the auto-layout's: the AI may lay the View out again. Cleared once a person moves anything. */
  auto_layout: z.boolean().optional(),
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
  /** The folder name under `~/SpatialViews/projects/` (home projects). */
  slug: z.string().optional(),
  created: z.string(),
  /** The View the project always opens on (set by create_project and pre-audit; default system-overview). */
  root_view_id: Id.optional(),
  sources: z.array(SourceSchema).default([]),
  audits: z.array(AuditSchema).default([]),
});

// ---- Approvals (M1) ---------------------------------------------------------

/** What one change in an Approval is about: a View, a Gap, the pin map or a doc (repo path). */
export const ChangeTargetSchema = z.enum(["view", "gap", "pins", "doc"]);
export const ChangeOpSchema = z.enum(["create", "update", "delete"]);
export const DecisionSchema = z.enum(["approved", "denied"]);
export const ApprovalStatusSchema = z.enum(["pending", "approved", "denied"]);

/**
 * One change in an Approval: the whole before and after of one file, so the
 * review screen can draw both. Every MCP write to the same file in an Approval
 * folds into one change (the first before, the last after).
 */
export const ApprovalChangeSchema = z.object({
  id: Id,
  target: ChangeTargetSchema,
  /** View id, Gap id, "pins", or the doc's repo path. */
  ref: z.string().min(1),
  op: ChangeOpSchema,
  /** JSON for views, gaps and pins; text for docs. null: did not exist / removed. */
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  /** The MCP tools that made it, in order. */
  tools: z.array(z.string()).default([]),
  at: z.string(),
  /** The reviewer's call on this one change (none: goes with the whole Approval). */
  decision: DecisionSchema.optional(),
});

/** One amendment the AI made to a pending draft. */
export const RevisionSchema = z.object({
  /** 1, 2, 3, ... in order. */
  n: z.number().int().positive(),
  at: z.string(),
  /** Who made it (the MCP client's name). */
  by: z.string().min(1),
  /** What it changed, e.g. "1 module added; 1 connection added". */
  summary: z.string(),
  /** The MCP tool that made it. */
  tool: z.string().optional(),
});

/**
 * `<data>/approvals/<id>.json`: a draft of one View or Doc (or a Gap, or the
 * pin map), pending for a person and never live until approved. No send
 * step: each AI write lands here at once, and a write to a file that already
 * has a pending Approval folds into it as a new revision. Its one change
 * holds the base (`before`: the live content, at `base_version`) and the head
 * (`after`: the latest draft). Older Approvals may hold several changes.
 */
export const ApprovalSchema = z.object({
  id: Id,
  /** People's number for it in the project: #12. */
  n: z.number().int().positive().optional(),
  /** Generated from the changes, e.g. "Cursor: amended View Checkout". */
  title: z.string().min(1),
  /** The IDE that made it (the MCP client's name: claude-code, cursor, ...). */
  author: z.string().min(1),
  created: z.string(),
  status: ApprovalStatusSchema.default("pending"),
  /** The agent run (MCP server session) that last amended it. */
  session: z.string().optional(),
  decided: z.string().optional(),
  /** A note from the reviewer, read back by get_approval. */
  note: z.string().optional(),
  /** The version of the live content the draft starts from (Views and Docs; null: none yet). */
  base_version: z.number().int().positive().nullable().optional(),
  /** Each amendment, oldest first. Approve names the one it saw (rev = their count). */
  revisions: z.array(RevisionSchema).default([]),
  changes: z.array(ApprovalChangeSchema).default([]),
});

/** `<data>/settings.json`: a project's settings. */
export const SettingsSchema = z.object({
  /** approval (default): "AI changes need approval", writes land in Approvals. direct: "Apply directly" (M0). */
  ai_changes: z.enum(["approval", "direct"]).default("approval"),
  /** The canvas opens the View the AI is changing and shows the change as it happens. */
  follow: z.boolean().default(true),
  /** Toolbox ids turned off for this project (they leave the canvas's bar; modules of their types still draw). */
  disabled_toolboxes: z.array(z.string()).default([]),
  /** How many unnamed versions each View and Doc keeps (the newest; named ones always stay). Unset or null: all of them. */
  keep_versions: z.number().int().positive().nullable().optional(),
  /**
   * How the project writes its specs. spatial-views (default): PRD, MDD and Gap
   * docs from the doc-type templates. openspec: openspec/specs and
   * openspec/changes in the OpenSpec layout; new docs are OpenSpec changes.
   */
  spec_format: z.enum(["spatial-views", "openspec"]).default("spatial-views"),
  /**
   * The Project panel's folders (Specs, Docs, Diagrams, Logic, Software, Cloud
   * by default; people add, rename and nest them: a folder's parent is the folder it sits in) and where each doc ("doc:<path>")
   * or View ("view:<id>") was put. Anything not placed goes in its default folder.
   */
  tree: z
    .object({
      folders: z.array(z.object({ id: z.string().min(1), name: z.string().min(1).max(60), parent: z.string().min(1).optional() })).optional(),
      place: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
});

export type ChangeTarget = z.infer<typeof ChangeTargetSchema>;
export type Decision = z.infer<typeof DecisionSchema>;
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;
export type ApprovalChange = z.infer<typeof ApprovalChangeSchema>;
export type Approval = z.infer<typeof ApprovalSchema>;
export type Revision = z.infer<typeof RevisionSchema>;
export type Settings = z.infer<typeof SettingsSchema>;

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
export type Point = z.infer<typeof PointSchema>;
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
    project: one("project", "Spatial Views: a project and its sources (~/SpatialViews/projects/<slug>/project.json)", ProjectSchema),
    approval: one("approval", "Spatial Views: an Approval: a pending AI draft of one View or Doc, with its revisions (<data>/approvals/<id>.json)", ApprovalSchema),
    settings: one("settings", "Spatial Views: a project's settings (<data>/settings.json)", SettingsSchema),
    toolbox: one("toolbox", "Spatial Views: a toolbox (toolboxes/<id>.yaml): its module types and doc types", ToolboxFileSchema),
    type: one("type", "Spatial Views: a module type, as written in a toolbox's types list", TypeEntrySchema),
  };
}
