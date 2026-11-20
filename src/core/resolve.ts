import type { Module, View } from "./schema.js";
import { LinkError } from "./links.js";

/** Find a View by id, or else by name (case-insensitive). */
export function resolveView(views: readonly View[], ref: string): View {
  const byId = views.find((v) => v.id === ref);
  if (byId) return byId;
  const byName = views.filter((v) => v.name.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1)
    throw new LinkError(`more than one View is named "${ref}": ${byName.map((v) => v.id).join(", ")}; use the id`);
  throw new LinkError(`no View "${ref}"`);
}

/**
 * Find a module by id, or else by name, across every View (or only `inView`).
 * An ambiguous name is refused with the Views it is in, so the caller can say which.
 */
export function resolveModule(
  views: readonly View[],
  ref: string,
  inView?: string,
): { view: View; module: Module } {
  const scope = inView ? [resolveView(views, inView)] : views;
  const hits: { view: View; module: Module }[] = [];
  for (const view of scope) for (const m of view.modules) if (m.id === ref) hits.push({ view, module: m });
  if (hits.length === 0)
    for (const view of scope)
      for (const m of view.modules)
        if (m.name.toLowerCase() === ref.toLowerCase()) hits.push({ view, module: m });
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1)
    throw new LinkError(
      `module "${ref}" is in more than one View (${hits.map((h) => h.view.id).join(", ")}); pass in_view`,
    );
  throw new LinkError(`no module "${ref}"${inView ? ` in View ${inView}` : ""}`);
}
