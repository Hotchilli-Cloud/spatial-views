import type { Connection, Gap, Message, Module, Pin, View } from "./schema.js";

/**
 * Picture diffs for approvals: what a change does to a View (modules,
 * connections, messages, lanes), a Gap, the pin map and a doc's text.
 * Pure, so the canvas, the review screen and the tests share it.
 */
export type DiffStatus = "added" | "amended" | "deleted" | "same";

export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ItemDiff<T> {
  id: string;
  status: DiffStatus;
  /** The item as drawn: the after one, or the before one when it was deleted. */
  item: T;
  /** The before one, when there was one (the Before side draws this). */
  before?: T;
  changed: FieldChange[];
}

export interface ViewDiff {
  status: DiffStatus;
  /** after, plus everything deleted (at its old place), so one picture shows it all. */
  merged: View;
  modules: Record<string, ItemDiff<Module>>;
  connections: Record<string, ItemDiff<Connection>>;
  messages: Record<string, ItemDiff<Message>>;
  /** View-level fields that changed (name, type, kind, lanes). */
  fields: FieldChange[];
  counts: Record<Exclude<DiffStatus, "same">, number>;
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function fieldChanges<T extends object>(before: T, after: T, fields: (keyof T)[]): FieldChange[] {
  return fields
    .filter((f) => !eq(before[f], after[f]))
    .map((f) => ({ field: String(f), before: before[f] ?? null, after: after[f] ?? null }));
}

function diffItems<T extends { id: string }>(
  before: T[],
  after: T[],
  fields: (keyof T)[],
): { order: T[]; byId: Record<string, ItemDiff<T>> } {
  const old = new Map(before.map((x) => [x.id, x]));
  const now = new Set(after.map((x) => x.id));
  const byId: Record<string, ItemDiff<T>> = {};
  const order: T[] = [];
  for (const a of after) {
    const b = old.get(a.id);
    const changed = b ? fieldChanges(b, a, fields) : [];
    byId[a.id] = { id: a.id, status: !b ? "added" : changed.length ? "amended" : "same", item: a, ...(b ? { before: b } : {}), changed };
    order.push(a);
  }
  for (const b of before) {
    if (now.has(b.id)) continue;
    byId[b.id] = { id: b.id, status: "deleted", item: b, before: b, changed: [] };
    order.push(b);
  }
  return { order, byId };
}

const MODULE_FIELDS: (keyof Module)[] = ["name", "description", "x", "y", "lane", "linked_view_id", "files"];
const CONNECTION_FIELDS: (keyof Connection)[] = ["from", "to", "label"];
const MESSAGE_FIELDS: (keyof Message)[] = ["from", "to", "text", "kind"];

/** Diff two versions of a View (null before: a new View; null after: a removed one). */
export function diffView(before: View | null, after: View | null): ViewDiff {
  const base = (after ?? before)!;
  const b = before ?? { ...base, modules: [], connections: [], messages: base.messages ? [] : undefined };
  const a = after ?? { ...base, modules: [], connections: [], messages: base.messages ? [] : undefined };
  const mods = diffItems(b.modules, a.modules, MODULE_FIELDS);
  const cons = diffItems(b.connections, a.connections, CONNECTION_FIELDS);
  const msgs = diffItems(b.messages ?? [], a.messages ?? [], MESSAGE_FIELDS);
  const fields = before && after ? fieldChanges(before, after, ["name", "type", "kind", "lanes", "features", "draft"]) : [];
  const items: ItemDiff<unknown>[] = [mods, cons, msgs].flatMap((d) => Object.values(d.byId) as ItemDiff<unknown>[]);
  if (!after) for (const x of items) x.status = "deleted";
  const counts: ViewDiff["counts"] = { added: 0, amended: 0, deleted: 0 };
  for (const x of items) if (x.status !== "same") counts[x.status]++;
  const status: DiffStatus = !before ? "added" : !after ? "deleted" : counts.added + counts.amended + counts.deleted + fields.length ? "amended" : "same";
  const merged: View = {
    ...base,
    modules: mods.order,
    connections: cons.order,
    ...(a.messages || b.messages ? { messages: msgs.order } : {}),
  };
  return { status, merged, modules: mods.byId, connections: cons.byId, messages: msgs.byId, fields, counts };
}

/** The Gap fields a reviewer reads, before and after. */
export function diffGap(before: Gap | null, after: Gap | null): { status: DiffStatus; changed: FieldChange[] } {
  if (!before) return { status: "added", changed: [] };
  if (!after) return { status: "deleted", changed: [] };
  const changed = fieldChanges(before, after, ["title", "intent", "state", "milestone", "module_ids", "view_id", "openspec_change"]);
  return { status: changed.length ? "amended" : "same", changed };
}

/** Pins added and removed (a pin has no fields to amend). */
export function diffPins(before: Pin[], after: Pin[]): { pin: Pin; status: "added" | "deleted" }[] {
  const key = (p: Pin) => JSON.stringify(p);
  const old = new Set(before.map(key));
  const now = new Set(after.map(key));
  return [
    ...after.filter((p) => !old.has(key(p))).map((pin) => ({ pin, status: "added" as const })),
    ...before.filter((p) => !now.has(key(p))).map((pin) => ({ pin, status: "deleted" as const })),
  ];
}

// ---- Text --------------------------------------------------------------------

type Op<T> = { op: "same" | "add" | "del"; v: T };

/** A longest-common-subsequence diff; past `limit` cells it gives up and says "all replaced". */
export function diffSeq<T>(a: T[], b: T[], same: (x: T, y: T) => boolean = (x, y) => x === y, limit = 4_000_000): Op<T>[] {
  let start = 0;
  while (start < a.length && start < b.length && same(a[start]!, b[start]!)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && same(a[endA - 1]!, b[endB - 1]!)) (endA--, endB--);
  const head: Op<T>[] = a.slice(0, start).map((v) => ({ op: "same", v }));
  const tail: Op<T>[] = a.slice(endA).map((v) => ({ op: "same", v }));
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const n = A.length;
  const m = B.length;
  let mid: Op<T>[];
  if (n * m > limit) {
    mid = [...A.map((v) => ({ op: "del" as const, v })), ...B.map((v) => ({ op: "add" as const, v }))];
  } else {
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) L[i]![j] = same(A[i]!, B[j]!) ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    mid = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (same(A[i]!, B[j]!)) (mid.push({ op: "same", v: A[i]! }), i++, j++);
      else if (L[i + 1]![j]! >= L[i]![j + 1]!) mid.push({ op: "del", v: A[i++]! });
      else mid.push({ op: "add", v: B[j++]! });
    }
    while (i < n) mid.push({ op: "del", v: A[i++]! });
    while (j < m) mid.push({ op: "add", v: B[j++]! });
  }
  return [...head, ...mid, ...tail];
}

/** One run of words inside a changed line. */
export interface Span {
  status: "same" | "added" | "deleted";
  text: string;
}

/** One line of a rendered doc diff. A changed line carries word spans. */
export interface DocLine {
  status: DiffStatus;
  text: string;
  /** For amended lines: the words kept, added and removed, in order. */
  spans?: Span[];
}

/** A line-by-line doc diff; a removed line followed by an added one is shown as one changed line. */
export function diffText(before: string | null, after: string | null): DocLine[] {
  const lines = (s: string | null) => (s == null ? [] : s.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));
  const ops = diffSeq(lines(before), lines(after));
  const out: DocLine[] = [];
  for (let k = 0; k < ops.length; ) {
    if (ops[k]!.op === "same") {
      out.push({ status: "same", text: ops[k]!.v });
      k++;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (k < ops.length && ops[k]!.op !== "same") {
      const o = ops[k++]!;
      (o.op === "del" ? dels : adds).push(o.v);
    }
    const pairs = Math.min(dels.length, adds.length);
    for (let p = 0; p < pairs; p++) out.push({ status: "amended", text: adds[p]!, spans: diffWords(dels[p]!, adds[p]!) });
    for (const t of dels.slice(pairs)) out.push({ status: "deleted", text: t });
    for (const t of adds.slice(pairs)) out.push({ status: "added", text: t });
  }
  return out;
}

/** Word-level spans between two versions of a line (whitespace kept with the word before it). */
export function diffWords(before: string, after: string): Span[] {
  const words = (s: string) => s.match(/\S+\s*|\s+/g) ?? [];
  const spans: Span[] = [];
  for (const o of diffSeq(words(before), words(after))) {
    const status = o.op === "same" ? "same" : o.op === "add" ? "added" : "deleted";
    const last = spans[spans.length - 1];
    if (last && last.status === status) last.text += o.v;
    else spans.push({ status, text: o.v });
  }
  return spans;
}
