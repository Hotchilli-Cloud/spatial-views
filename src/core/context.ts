import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { resolveGap, syncGap } from "./gaps.js";
import { resolveChangePath } from "./openspec.js";
import { absPath } from "./paths.js";
import { readDoc, resolveDocPath } from "./project.js";
import { type Gap, type Module, type Pin, type View, type ViewSummary } from "./schema.js";
import type { Spatial } from "./storage.js";
import { attr, cdata, esc, viewToXml } from "./xml.js";

/**
 * get_context(gap): only what one piece of work needs. The Big Picture (the
 * top View), the way down to the Gap's View, the Gap's modules with their
 * connections and files, and the specs and docs pinned to any of them.
 */

export type PinKind = "spec" | "change" | "doc" | "file";

export interface ContextDoc {
  path: string;
  kind: PinKind;
  /** What it is pinned to: `gap:<id>`, `module:<id>`, `feature:<id>` or `view:<id>`. */
  pinned_to: string[];
  files: { path: string; text: string; truncated?: boolean }[];
}

export interface GapContext {
  gap: Gap;
  big_picture: View | null;
  path: { view_id: string; view_name: string; module_id: string; module_name: string }[];
  view: { id: string; name: string; type: string };
  modules: (Module & { missing?: true })[];
  connections: { from: string; to: string; from_name: string; to_name: string; label?: string; outside: boolean }[];
  docs: ContextDoc[];
  tokens: number;
}

const MAX_FILE = 100_000;
const MAX_DIR_FILES = 25;

/** A rough token count (about four characters a token), so callers can see the cost. */
export const countTokens = (s: string) => Math.ceil(s.length / 4);

export function pinKind(path: string): PinKind {
  if (path.startsWith("openspec/specs/")) return "spec";
  if (path.startsWith("openspec/changes/")) return "change";
  return path.toLowerCase().endsWith(".md") ? "doc" : "file";
}

/** The top of the picture: the high-level View, else a View no other View links to. */
export function rootView(views: readonly View[]): View | null {
  const linked = new Set(views.flatMap((v) => v.modules.map((m) => m.linked_view_id).filter(Boolean)));
  return views.find((v) => v.type === "high-level") ?? views.find((v) => !linked.has(v.id)) ?? views[0] ?? null;
}

/** The View id a project opens on when project.json names none. */
export const DEFAULT_ROOT_VIEW = "system-overview";

/**
 * The View a project ALWAYS opens on: project.json's root_view_id, else the System Overview, else the
 * top View (one no other View links to). Never the newest or the last one saved or opened.
 */
export function landingView(views: readonly View[], rootId?: string | null): View | null {
  const byId = (id?: string | null) => (id ? views.find((v) => v.id === id) : undefined);
  const linked = new Set(views.flatMap((v) => v.modules.filter((m) => m.linked_view_id !== v.id).map((m) => m.linked_view_id).filter(Boolean)));
  const top = views.filter((v) => !linked.has(v.id));
  return byId(rootId) ?? byId(DEFAULT_ROOT_VIEW) ?? top.find((v) => v.type === "high-level") ?? top[0] ?? rootView(views);
}

/** The modules to drill through, from the root down to `targetId` (empty if it is the root or not reachable). */
export function pathTo(views: readonly View[], rootId: string, targetId: string): GapContext["path"] {
  const byId = new Map(views.map((v) => [v.id, v]));
  const prev = new Map<string, { view: View; module: Module }>();
  const queue = [rootId];
  const seen = new Set(queue);
  while (queue.length) {
    const v = byId.get(queue.shift()!);
    if (!v) continue;
    for (const m of v.modules) {
      const next = m.linked_view_id;
      if (!next || seen.has(next)) continue;
      seen.add(next);
      prev.set(next, { view: v, module: m });
      queue.push(next);
    }
  }
  const steps: GapContext["path"] = [];
  for (let at = targetId; prev.has(at); ) {
    const p = prev.get(at)!;
    steps.unshift({ view_id: p.view.id, view_name: p.view.name, module_id: p.module.id, module_name: p.module.name });
    at = p.view.id;
  }
  return steps;
}

/**
 * The breadcrumb trail to a View, from the data alone (never click history): climb from the View
 * to the modules that link to it, and their Views, up to the System Overview (else the root View,
 * else the topmost View that nothing links to). Shortest way up wins. Ends with `targetId`.
 */
export function trailTo(views: readonly View[], targetId: string, rootId?: string | null): string[] {
  const top = landingView(views, rootId);
  const parents = new Map<string, string[]>();
  for (const v of views)
    for (const m of v.modules)
      if (m.linked_view_id && m.linked_view_id !== v.id) parents.set(m.linked_view_id, [...(parents.get(m.linked_view_id) ?? []), v.id]);
  // Breadth first, upwards: `down` says, for each ancestor, the next View on the way down to the target.
  const down = new Map<string, string>();
  const seen = new Set([targetId]);
  const queue = [targetId];
  let highest: string | null = null;
  let end: string | null = top && top.id === targetId ? targetId : null;
  while (queue.length && !end) {
    const at = queue.shift()!;
    const ups = parents.get(at) ?? [];
    if (!ups.length && !highest) highest = at;
    for (const p of ups) {
      if (seen.has(p)) continue;
      seen.add(p);
      down.set(p, at);
      if (p === top?.id) end = p;
      queue.push(p);
    }
  }
  const from = end ?? highest ?? targetId;
  const trail = [from];
  for (let at = from; at !== targetId; ) trail.push((at = down.get(at)!));
  return trail;
}

/** Which pins touch a Gap: its own, its View's, its modules', and Features that hold its modules. */
export function pinsForGap(pins: readonly Pin[], gap: Gap, view: View | null): Map<string, string[]> {
  const mods = new Set(gap.module_ids);
  const features = new Set(
    (view?.features ?? []).filter((f) => f.module_ids.some((id) => mods.has(id))).map((f) => f.id),
  );
  const out = new Map<string, string[]>();
  const add = (path: string, to: string) => out.set(path, [...(out.get(path) ?? []), to]);
  for (const p of pins) {
    if (p.kind === "gap" && p.gap_id === gap.id) add(p.path, `gap:${gap.id}`);
    if (p.kind === "view" && p.view_id === gap.view_id) add(p.path, `view:${p.view_id}`);
    if (p.kind === "module" && p.view_id === gap.view_id && mods.has(p.module_id)) add(p.path, `module:${p.module_id}`);
    if (p.kind === "feature" && p.view_id === gap.view_id && features.has(p.feature_id))
      add(p.path, `feature:${p.feature_id}`);
  }
  if (gap.openspec_change) {
    const change = `openspec/changes/${gap.openspec_change}`;
    if (!out.has(change)) add(change, `gap:${gap.id}`);
  }
  return out;
}

/** Read a pinned path: a file, or the .md files of a folder (an OpenSpec change, say). */
async function readPinned(spatial: Spatial, path: string): Promise<ContextDoc["files"]> {
  const root = spatial.root;
  // Only what the project may read: a pin outside its sources (a source taken off, a symlink out) reads as nothing.
  const doc = await resolveDocPath(spatial, path).catch(() => null);
  if (!doc) return [];
  // A file in one of the project's sources (`docs:prd.md`): read it where it is.
  if (doc.source || doc.report) {
    // A report is project data (read through the store); a source file is read where it is.
    const text = (await readDoc(spatial, doc)) ?? "";
    if (!text) return [];
    return [text.length > MAX_FILE ? { path: doc.rel, text: text.slice(0, MAX_FILE), truncated: true as const } : { path: doc.rel, text }];
  }
  const real = await resolveChangePath(root, path);
  let abs: string;
  try {
    abs = absPath(root, real);
  } catch {
    return [];
  }
  const s = await stat(abs).catch(() => null);
  if (!s) return [];
  const one = async (rel: string, file: string) => {
    const text = await readFile(file, "utf8").catch(() => "");
    return text.length > MAX_FILE
      ? { path: rel, text: text.slice(0, MAX_FILE), truncated: true as const }
      : { path: rel, text };
  };
  if (s.isFile()) return [await one(real, abs)];
  const files: string[] = [];
  const walk = async (rel: string) => {
    const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= MAX_DIR_FILES) return;
      if (e.isDirectory()) await walk(`${rel}/${e.name}`);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) files.push(`${rel}/${e.name}`);
    }
  };
  await walk(real);
  return Promise.all(files.map((f) => one(f, join(root, f))));
}

export async function buildContext(spatial: Spatial, gapRef: string): Promise<GapContext> {
  const gap = await syncGap(spatial, resolveGap(await spatial.gaps.all(), gapRef));
  const views = await spatial.views.listViews();
  const view = views.find((v) => v.id === gap.view_id) ?? null;
  const root = rootView(views);
  const mods = new Set(gap.module_ids);
  const modules: GapContext["modules"] = gap.module_ids.map(
    (id) => view?.modules.find((m) => m.id === id) ?? { id, name: id, x: 0, y: 0, missing: true },
  );
  const nameIn = (id: string) => view?.modules.find((m) => m.id === id)?.name ?? id;
  const connections = (view?.connections ?? [])
    .filter((c) => mods.has(c.from) || mods.has(c.to))
    .map((c) => ({
      from: c.from,
      to: c.to,
      from_name: nameIn(c.from),
      to_name: nameIn(c.to),
      ...(c.label ? { label: c.label } : {}),
      outside: !(mods.has(c.from) && mods.has(c.to)),
    }));
  const docs: ContextDoc[] = [];
  for (const [path, pinned_to] of pinsForGap(await spatial.pins.list(), gap, view)) {
    docs.push({ path, kind: pinKind(path), pinned_to, files: await readPinned(spatial, path) });
  }
  return {
    gap,
    big_picture: root && root.id !== gap.view_id ? root : null,
    path: root ? pathTo(views, root.id, gap.view_id) : [],
    view: view ? { id: view.id, name: view.name, type: view.type } : { id: gap.view_id, name: gap.view_id, type: "missing" },
    modules,
    connections,
    docs,
    tokens: 0,
  };
}

export function contextToJson(ctx: GapContext): string {
  const body = JSON.stringify({ ...ctx, tokens: 0 }, null, 2);
  return JSON.stringify({ ...ctx, tokens: countTokens(body) }, null, 2);
}

export function contextToXml(ctx: GapContext, all: readonly ViewSummary[] = []): string {
  const { gap } = ctx;
  const L: string[] = [];
  L.push(
    `  <Gap${attr("Id", gap.id)}${attr("Title", gap.title)}${attr("State", gap.state)}` +
      `${attr("Milestone", gap.milestone)}${attr("OpenSpecChange", gap.openspec_change)}>`,
  );
  if (gap.intent) L.push(`    <Intent>${esc(gap.intent)}</Intent>`);
  L.push(`  </Gap>`);
  if (ctx.big_picture) L.push(`  <BigPicture>`, viewToXml(ctx.big_picture, all, "    "), `  </BigPicture>`);
  if (ctx.path.length) {
    L.push(`  <Path>`);
    for (const s of ctx.path)
      L.push(`    <Step${attr("View", s.view_name)}${attr("ViewId", s.view_id)}${attr("Module", s.module_name)}${attr("ModuleId", s.module_id)}/>`);
    L.push(`  </Path>`);
  }
  L.push(`  <Scope${attr("View", ctx.view.name)}${attr("ViewId", ctx.view.id)}${attr("Type", ctx.view.type)}>`);
  for (const m of ctx.modules) {
    L.push(`    <Module${attr("Id", m.id)}${attr("Name", m.name)}${m.missing ? ` Missing="true"` : ""}>`);
    if (m.description) L.push(`      <Description>${esc(m.description)}</Description>`);
    for (const f of m.files ?? []) L.push(`      <File${attr("Path", f)}/>`);
    for (const c of ctx.connections.filter((c) => c.from === m.id))
      L.push(`      <Connection${attr("GoTo", c.to_name)}${attr("Value", c.label)}${c.outside ? ` Outside="true"` : ""}/>`);
    for (const c of ctx.connections.filter((c) => c.to === m.id && c.outside))
      L.push(`      <ConnectionFrom${attr("From", c.from_name)}${attr("Value", c.label)} Outside="true"/>`);
    L.push(`    </Module>`);
  }
  L.push(`  </Scope>`);
  if (ctx.docs.length) {
    L.push(`  <Pinned>`);
    for (const d of ctx.docs) {
      const head = `    <Doc${attr("Path", d.path)}${attr("Kind", d.kind)}${attr("PinnedTo", d.pinned_to.join(" "))}`;
      if (d.files.length === 0) {
        L.push(`${head} Missing="true"/>`);
        continue;
      }
      L.push(`${head}>`);
      for (const f of d.files)
        L.push(`      <File${attr("Path", f.path)}${f.truncated ? ` Truncated="true"` : ""}>${cdata(f.text)}</File>`);
      L.push(`    </Doc>`);
    }
    L.push(`  </Pinned>`);
  }
  const body = L.join("\n");
  const tokens = countTokens(body) + 12;
  return `<Context${attr("Gap", gap.id)} Tokens="${tokens}">\n${body}\n</Context>`;
}
