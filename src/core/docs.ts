import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { UserError } from "./errors.js";
import { slugId } from "./links.js";
import { flowToView, isFlowchart, parseFlowchart } from "./mermaid.js";
import { hasOpenSpec, listChanges, listSpecs } from "./openspec.js";
import { absPath, repoPath } from "./paths.js";
import { readDoc, resolveDocPath } from "./project.js";
import { realInside } from "./scope.js";
import type { View } from "./schema.js";
import type { Spatial } from "./storage.js";

/** Doc folders: docs/ and openspec/ when they exist, plus any import_docs added. */
export const DEFAULT_SOURCES = ["docs", "openspec"];

const SKIP_DIRS = new Set(["node_modules", ".git", ".spatial", ".spatial-local", "dist"]);
const MAX_FILES = 2000;

const isDir = async (p: string) => (await stat(p).catch(() => null))?.isDirectory() === true;

/** Every .md under a repo folder (repo-relative, sorted). */
export async function walkMarkdown(root: string, rel: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    if (out.length >= MAX_FILES) return;
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = dir === "." ? e.name : `${dir}/${e.name}`;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name)) await walk(p);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".md") && out.length < MAX_FILES) out.push(p);
    }
  };
  await walk(rel);
  return out;
}

export async function docSources(spatial: Spatial): Promise<string[]> {
  const extra = (await spatial.pins.read()).sources;
  const all = [...new Set([...DEFAULT_SOURCES, ...extra])];
  const out: string[] = [];
  for (const s of all) if (await isDir(join(spatial.root, s))) out.push(s);
  return out;
}

export interface MermaidBlock {
  /** 1-based, among every ```mermaid block in the file. */
  index: number;
  code: string;
  /** The nearest heading above the block. */
  title?: string;
  flowchart: boolean;
}

export function mermaidBlocks(md: string): MermaidBlock[] {
  const out: MermaidBlock[] = [];
  let heading: string | undefined;
  let inBlock: { lang: string; lines: string[] } | null = null;
  for (const line of md.split("\n")) {
    const fence = /^\s*(```|~~~)\s*([\w-]*)/.exec(line);
    if (inBlock) {
      if (fence && !fence[2]) {
        if (inBlock.lang === "mermaid") {
          const code = inBlock.lines.join("\n");
          out.push({ index: out.length + 1, code, flowchart: isFlowchart(code), ...(heading ? { title: heading } : {}) });
        }
        inBlock = null;
      } else inBlock.lines.push(line);
      continue;
    }
    if (fence) {
      inBlock = { lang: fence[2]!.toLowerCase(), lines: [] };
      continue;
    }
    const h = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) heading = h[1];
  }
  return out;
}

/** A draft View from the n-th Mermaid block of a doc. */
export async function draftViewFromDoc(spatial: Spatial, path: string, index: number): Promise<View> {
  const doc = await resolveDocPath(spatial, path);
  const rel = doc.rel;
  const md = await readDoc(spatial, doc);
  if (md === null) throw new UserError(`cannot read ${rel}`);
  const block = mermaidBlocks(md).find((b) => b.index === index);
  if (!block) throw new UserError(`${rel} has no Mermaid block ${index}`);
  const flow = block.flowchart ? parseFlowchart(block.code) : null;
  if (!flow) throw new UserError(`Mermaid block ${index} in ${rel} is not a flowchart`);
  const source = `${rel}#${index}`;
  const views = await spatial.views.listViews();
  // Drafting the same block again opens the View made before; it is never overwritten.
  const existing = views.find((v) => v.source === source);
  if (existing) return existing;
  const name = block.title ?? basename(rel, ".md");
  const id = slugId(`${basename(rel, ".md")}-${name}`, views.map((v) => v.id));
  return spatial.views.save(flowToView(flow, { id, name, source }));
}

export interface ImportReport {
  source: string;
  docs: string[];
  openspec?: { specs: number; changes: number; archived: number };
  flowcharts: { source: string; title?: string; view_id?: string }[];
  draft_views: string[];
}

/**
 * Import an existing docs/ or openspec/ folder: it is read as-is (nothing is
 * rewritten) and added to the doc sources. With draftViews, every Mermaid
 * flowchart becomes a draft View (one per block; importing again keeps it).
 */
export async function importDocs(spatial: Spatial, path: string, draftViews = false): Promise<ImportReport> {
  if (spatial.mode === "home")
    throw new UserError("in a project, docs are read where they are: scan_source the docs source, then pin each doc as <source_id>:<path>");
  const rel = repoPath(spatial.root, path);
  await realInside({ id: "repo", abs: spatial.root }, absPath(spatial.root, rel));
  if (!(await isDir(join(spatial.root, rel)))) throw new UserError(`${rel} is not a folder`);
  if (!DEFAULT_SOURCES.includes(rel) && rel !== ".") await spatial.pins.addSource(rel);
  const docs = await walkMarkdown(spatial.root, rel);
  const report: ImportReport = { source: rel, docs, flowcharts: [], draft_views: [] };
  if (rel === "openspec" || (rel === "." && (await hasOpenSpec(spatial.root)))) {
    const changes = await listChanges(spatial.root);
    report.openspec = {
      specs: (await listSpecs(spatial.root)).length,
      changes: changes.filter((c) => !c.archived).length,
      archived: changes.filter((c) => c.archived).length,
    };
  }
  const views = await spatial.views.listViews();
  for (const doc of docs) {
    const md = await readFile(join(spatial.root, doc), "utf8");
    for (const b of mermaidBlocks(md).filter((b) => b.flowchart)) {
      const source = `${doc}#${b.index}`;
      const entry: ImportReport["flowcharts"][number] = { source, ...(b.title ? { title: b.title } : {}) };
      const have = views.find((v) => v.source === source);
      if (draftViews) {
        try {
          const v = await draftViewFromDoc(spatial, doc, b.index);
          entry.view_id = v.id;
          report.draft_views.push(v.id);
        } catch {
          // A flowchart we cannot read is listed without a View.
        }
      } else if (have) entry.view_id = have.id;
      report.flowcharts.push(entry);
    }
  }
  return report;
}
