import type { TreeItem } from "./api.js";
import { homeOf } from "./nav.js";

/** One row of the Diagrams tree: a View at a depth, and whether it has Sub Views under it. */
export interface DiagramRow {
  item: TreeItem;
  depth: number;
  /** The path of View ids down to it, so a View linked from two places has a row (and a twisty) at each. */
  key: string;
  children: number;
}

/**
 * The Diagrams tree: the System Overview, then its Sub Views by link (depth
 * first, each View once per path, never round a loop); every View not reached
 * from it goes under Other, with its own Sub Views under it.
 */
export function diagramTree(views: TreeItem[], homeId: string | null | undefined): { main: DiagramRow[]; other: DiagramRow[] } {
  const byId = new Map(views.map((v) => [v.ref, v]));
  const kids = (v: TreeItem) => (v.links ?? []).filter((id) => byId.has(id));
  const reached = new Set<string>();
  /** Views already under the System Overview: Other doesn't list them again. */
  let inMain = new Set<string>();
  const walk = (v: TreeItem, depth: number, path: string[], out: DiagramRow[]) => {
    reached.add(v.ref);
    const next = kids(v).filter((id) => !path.includes(id) && !inMain.has(id));
    out.push({ item: v, depth, key: [...path, v.ref].join("/"), children: next.length });
    for (const id of next) walk(byId.get(id)!, depth + 1, [...path, v.ref], out);
  };
  const main: DiagramRow[] = [];
  const home = homeOf(
    views.map((v) => ({ id: v.ref, ...(v.view_type ? { type: v.view_type } : {}) })),
    homeId,
  );
  if (home) walk(byId.get(home.id)!, 0, [], main);
  inMain = new Set(reached);

  // Other: the Views the System Overview doesn't lead to. The ones no other such View links to come first, as roots.
  const rest = views.filter((v) => !reached.has(v.ref));
  const linked = new Set(rest.flatMap((v) => kids(v)));
  const other: DiagramRow[] = [];
  for (const v of [...rest.filter((v) => !linked.has(v.ref)), ...rest]) if (!reached.has(v.ref)) walk(v, 0, [], other);
  return { main, other };
}
