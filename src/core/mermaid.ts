import type { View } from "./schema.js";

/**
 * A small reader for Mermaid flowcharts (`flowchart LR` / `graph TD`), enough
 * to turn one into a draft View: nodes become modules, edges connections.
 * Anything it does not understand (subgraph, style, click, ...) is skipped.
 */

export type Direction = "LR" | "RL" | "TB" | "BT";

export interface Flow {
  direction: Direction;
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label?: string }[];
}

const SKIP = /^(subgraph|end|classDef|class|style|linkStyle|click|direction|%%)\b/;

// Longest openers first, so `((x))` isn't read as `(` ... `)`.
const SHAPES: [string, string][] = [
  ["(((", ")))"],
  ["((", "))"],
  ["([", "])"],
  ["[[", "]]"],
  ["[(", ")]"],
  ["{{", "}}"],
  ["[/", "]"],
  ["[\\", "]"],
  ["[", "]"],
  ["(", ")"],
  ["{", "}"],
  [">", "]"],
];

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/s, "$1").replace(/[/\\]$/, "").trim();

interface Cursor {
  s: string;
  i: number;
}

function ws(c: Cursor) {
  while (c.i < c.s.length && /\s/.test(c.s[c.i]!)) c.i++;
}

function readNode(c: Cursor, labels: Map<string, string>): string | null {
  ws(c);
  const m = /^[\w$]+/.exec(c.s.slice(c.i));
  if (!m) return null;
  const id = m[0];
  c.i += id.length;
  for (const [open, close] of SHAPES) {
    if (!c.s.startsWith(open, c.i)) continue;
    const end = c.s.indexOf(close, c.i + open.length);
    if (end < 0) return null;
    labels.set(id, unquote(c.s.slice(c.i + open.length, end)));
    c.i = end + close.length;
    break;
  }
  const cls = /^:::[\w-]+/.exec(c.s.slice(c.i));
  if (cls) c.i += cls[0].length;
  if (!labels.has(id)) labels.set(id, "");
  return id;
}

function readGroup(c: Cursor, labels: Map<string, string>): string[] | null {
  const first = readNode(c, labels);
  if (!first) return null;
  const ids = [first];
  for (;;) {
    const save = c.i;
    ws(c);
    if (c.s[c.i] !== "&") return (c.i = save), ids;
    c.i++;
    const next = readNode(c, labels);
    if (!next) return null;
    ids.push(next);
  }
}

/** An edge at the cursor; returns its label ("" for none), or null if there is no edge. */
function readEdge(c: Cursor): string | null {
  const rest = c.s.slice(c.i);
  // A -- text --> B, A -. text .-> B, A == text ==> B
  const texted = /^\s*[<ox]?(--|==|-\.)\s+(.+?)\s+(-{2,}[>ox]|={2,}[>ox]|\.-[>ox]?|-{3,}|={3,})/.exec(rest);
  if (texted) {
    c.i += texted[0].length;
    return unquote(texted[2]!);
  }
  const piped = /^\s*[<ox]?(-{2,}[>ox-]?|={2,}[>ox=]?|-\.+-[>ox]?|~~~)\s*(?:\|([^|]*)\|)?/.exec(rest);
  if (!piped) return null;
  c.i += piped[0].length;
  return piped[2] ? unquote(piped[2]) : "";
}

export function isFlowchart(code: string): boolean {
  return /^\s*(flowchart|graph)\b/.test(code.replace(/^\s*%%.*$/gm, "").trimStart());
}

export function parseFlowchart(code: string): Flow | null {
  const stmts = code
    .split("\n")
    .flatMap((l) => l.split(";"))
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  const head = /^(flowchart|graph)(?:\s+(LR|RL|TB|TD|BT))?\s*$/.exec(stmts[0] ?? "");
  if (!head) return null;
  const d = head[2] ?? "TB";
  const direction: Direction = d === "TD" ? "TB" : (d as Direction);
  const labels = new Map<string, string>();
  const edges: Flow["edges"] = [];
  for (const stmt of stmts.slice(1)) {
    if (SKIP.test(stmt)) continue;
    const c: Cursor = { s: stmt, i: 0 };
    const local = new Map(labels);
    const found: Flow["edges"] = [];
    let left = readGroup(c, local);
    if (!left) continue;
    let ok = true;
    for (;;) {
      ws(c);
      if (c.i >= c.s.length) break;
      const label = readEdge(c);
      const right = label === null ? null : readGroup(c, local);
      if (!right) {
        ok = false;
        break;
      }
      for (const from of left) for (const to of right) found.push({ from, to, ...(label ? { label } : {}) });
      left = right;
    }
    if (!ok) continue;
    for (const [k, v] of local) if (!labels.has(k) || (v && !labels.get(k))) labels.set(k, v);
    edges.push(...found);
  }
  if (labels.size === 0) return null;
  return { direction, nodes: [...labels].map(([id, label]) => ({ id, label: label || id })), edges };
}

/** Lay a flow out in ranks along its direction (a longest-path layering). */
export function layout(flow: Flow): Map<string, { x: number; y: number }> {
  const rank = new Map(flow.nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < flow.nodes.length; pass++) {
    let changed = false;
    for (const e of flow.edges) {
      if (e.from === e.to) continue;
      const r = rank.get(e.from)! + 1;
      if (r > rank.get(e.to)! && r < flow.nodes.length) (rank.set(e.to, r), (changed = true));
    }
    if (!changed) break;
  }
  const maxRank = Math.max(0, ...rank.values());
  const slot = new Map<number, number>();
  const pos = new Map<string, { x: number; y: number }>();
  for (const n of flow.nodes) {
    let r = rank.get(n.id)!;
    if (flow.direction === "RL" || flow.direction === "BT") r = maxRank - r;
    const k = slot.get(r) ?? 0;
    slot.set(r, k + 1);
    const across = flow.direction === "LR" || flow.direction === "RL";
    pos.set(n.id, across ? { x: r * 240, y: k * 120 } : { x: k * 240, y: r * 140 });
  }
  return pos;
}

export function flowToView(flow: Flow, meta: { id: string; name: string; source: string }): View {
  const pos = layout(flow);
  return {
    id: meta.id,
    name: meta.name,
    type: "sub-view",
    draft: true,
    source: meta.source,
    modules: flow.nodes.map((n) => ({ id: n.id, name: n.label, ...pos.get(n.id)! })),
    connections: flow.edges.map((e, i) => ({
      id: `c${i + 1}`,
      from: e.from,
      to: e.to,
      ...(e.label ? { label: e.label } : {}),
    })),
  };
}
