import { z } from "zod";

/**
 * A View as stored in `.spatial/views/<id>.json`. React Flow reads the
 * modules and connections directly; the AI is served the same data as XML.
 */
export const ViewTypeSchema = z.enum(["high-level", "repo", "sub-view", "feature"]);

export const ModuleSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  x: z.number().default(0),
  y: z.number().default(0),
  /** The sub-view this module drills into (the View hierarchy). */
  linked_view_id: z.string().min(1).optional(),
});

export const ConnectionSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
});

export const ViewSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/, "a View id is letters, digits, - and _"),
  name: z.string(),
  type: ViewTypeSchema.default("sub-view"),
  modules: z.array(ModuleSchema).default([]),
  connections: z.array(ConnectionSchema).default([]),
});

export type ViewType = z.infer<typeof ViewTypeSchema>;
export type Module = z.infer<typeof ModuleSchema>;
export type Connection = z.infer<typeof ConnectionSchema>;
export type View = z.infer<typeof ViewSchema>;

/** The short form used by list_views and the canvas's View picker. */
export interface ViewSummary {
  id: string;
  name: string;
  type: ViewType;
  modules: number;
}

export function summarize(view: View): ViewSummary {
  return { id: view.id, name: view.name, type: view.type, modules: view.modules.length };
}
