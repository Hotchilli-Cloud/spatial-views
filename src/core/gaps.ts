import { findModule } from "./edit.js";
import { UserError } from "./errors.js";
import { slugId } from "./links.js";
import { changeState, createChange, findChange, gapStateFor, hasOpenSpec, listChanges } from "./openspec.js";
import { resolveView } from "./resolve.js";
import type { Gap, GapState } from "./schema.js";
import type { Spatial } from "./storage.js";

/** A Gap by id, or else by title (case-insensitive). */
export function resolveGap(gaps: readonly Gap[], ref: string): Gap {
  const byId = gaps.find((g) => g.id === ref);
  if (byId) return byId;
  const byTitle = gaps.filter((g) => g.title.toLowerCase() === ref.toLowerCase());
  if (byTitle.length === 1) return byTitle[0]!;
  if (byTitle.length > 1) throw new UserError(`more than one Gap is titled "${ref}"; use the id`);
  throw new UserError(`no Gap "${ref}"`);
}

export interface CreateGapInput {
  title: string;
  intent?: string;
  view: string;
  modules: string[];
  milestone?: string;
  /** Make an OpenSpec change too. Default: when the repo has openspec/ (never for a draft). */
  openspec?: boolean;
  /** A draft Gap (raised by an audit, e.g. drift): a person confirms it before it is worked on. */
  draft?: boolean;
}

/**
 * A Gap from selected modules. With OpenSpec, the change folder is created
 * (openspec/changes/<id>/) and pinned to the Gap, and the Gap follows it.
 */
export async function createGap(spatial: Spatial, input: CreateGapInput): Promise<Gap> {
  const title = input.title.trim();
  if (!title) throw new UserError("a Gap needs a title");
  const views = await spatial.views.listViews();
  const view = resolveView(views, input.view);
  if (input.modules.length === 0) throw new UserError("select at least one module for the Gap");
  const modules = [...new Map(input.modules.map((r) => findModule(view, r)).map((m) => [m.id, m])).values()];
  const withSpec = input.openspec ?? (input.draft ? false : await hasOpenSpec(spatial.root));
  const taken = [
    ...(await spatial.gaps.all()).map((g) => g.id),
    ...(withSpec ? (await listChanges(spatial.root)).map((c) => c.id) : []),
  ];
  const id = slugId(title, taken);
  const gap: Gap = {
    id,
    title,
    intent: input.intent?.trim() ?? "",
    view_id: view.id,
    module_ids: modules.map((m) => m.id),
    state: "open",
    ...(input.milestone ? { milestone: input.milestone } : {}),
    ...(input.draft ? { draft: true } : {}),
  };
  if (withSpec) {
    const path = await createChange(spatial.root, {
      id,
      title,
      intent: gap.intent,
      view: view.name,
      modules: modules.map((m) => m.name),
    }, (rel, text) => spatial.docs.write(rel, text));
    gap.openspec_change = id;
    await spatial.pins.add({ path, kind: "gap", gap_id: id });
  }
  return spatial.gaps.save(gap);
}

/** Bring a Gap's state in line with its OpenSpec change, and save it if that moved it. */
export async function syncGap(spatial: Spatial, gap: Gap): Promise<Gap> {
  if (!gap.openspec_change) return gap;
  const state = gapStateFor(await changeState(spatial.root, gap.openspec_change), gap.state);
  if (state === gap.state) return gap;
  return spatial.gaps.save({ ...gap, state });
}

export async function listGaps(
  spatial: Spatial,
  filter: { view?: string; state?: GapState; milestone?: string } = {},
): Promise<Gap[]> {
  const viewId = filter.view ? resolveView(await spatial.views.listViews(), filter.view).id : undefined;
  const out: Gap[] = [];
  for (const g of await spatial.gaps.all()) {
    const gap = await syncGap(spatial, g);
    if (viewId && gap.view_id !== viewId) continue;
    if (filter.state && gap.state !== filter.state) continue;
    if (filter.milestone !== undefined && (gap.milestone ?? "") !== filter.milestone) continue;
    out.push(gap);
  }
  return out;
}

export interface GapPatch {
  title?: string;
  intent?: string;
  state?: GapState;
  milestone?: string;
  modules?: string[];
  /** false confirms a draft Gap. */
  draft?: boolean;
}

export async function updateGap(spatial: Spatial, ref: string, patch: GapPatch): Promise<Gap> {
  const gap = resolveGap(await spatial.gaps.all(), ref);
  const next: Gap = { ...gap };
  if (patch.title !== undefined) {
    if (!patch.title.trim()) throw new UserError("a Gap needs a title");
    next.title = patch.title.trim();
  }
  if (patch.intent !== undefined) next.intent = patch.intent;
  if (patch.milestone !== undefined) {
    if (patch.milestone) next.milestone = patch.milestone;
    else delete next.milestone;
  }
  if (patch.modules !== undefined) {
    const view = await spatial.views.get(gap.view_id);
    if (patch.modules.length === 0) throw new UserError("a Gap needs at least one module");
    next.module_ids = [...new Set(patch.modules.map((r) => findModule(view, r).id))];
  }
  if (patch.state !== undefined) next.state = patch.state;
  if (patch.draft === false) delete next.draft;
  else if (patch.draft === true) next.draft = true;
  // A Gap with a change can't be marked done before the change is archived.
  if (patch.state === "done" && gap.openspec_change) {
    const c = await findChange(spatial.root, gap.openspec_change);
    if (c && !c.archived)
      throw new UserError(`archive the OpenSpec change ${gap.openspec_change} first (openspec archive ${gap.openspec_change})`);
  }
  return spatial.gaps.save(next);
}
