import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { UserError } from "./errors.js";
import {
  ApprovalSchema,
  SettingsSchema,
  type ChangeTarget,
  type Decision,
  type Approval,
  type ApprovalChange,
  type Settings,
} from "./schema.js";
import { ConflictError, folderRef, keepVersions, NotFoundError, Spatial, type ProjectRef, type Stage } from "./storage.js";
import { canonical, type Op } from "./storage/types.js";
import { withVersion, type SaveMeta } from "./versions.js";

/**
 * Approvals (M1): with "AI changes need approval" on (the default), every MCP
 * write lands at once as a pending change in Approvals: one item per agent run
 * (MCP session), in the active project's data (`<data>/approvals/<id>.json` in
 * the folder store: `~/.spatial-views/projects/<slug>/approvals/`, or
 * `.spatial/approvals/` in a repo; the approvals table in Postgres). There is no send step, and the live Views are not touched. A person reviews it from the picture and
 * approves it (applied atomically), denies it, or picks change by change.
 */

const ID = /^[A-Za-z0-9_-]+$/;
// Key order is not data: Postgres (jsonb) hands objects back with their keys reordered.
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);

// ---- Settings ----------------------------------------------------------------

/** Where a project's data is: a Spatial, a ProjectRef, or (the folder store) its data folder. */
export type DataTarget = Spatial | ProjectRef | string;

export function refOf(t: DataTarget): ProjectRef {
  if (typeof t === "string") return folderRef(t);
  return t instanceof Spatial ? t.ref : t;
}

/** A project's settings (`<data>/settings.json` in the folder store). */
export const settingsFile = (dataDir: string) => join(dataDir, "settings.json");

export async function readSettings(at: DataTarget): Promise<Settings> {
  const ref = refOf(at);
  const it = await ref.storage.get("settings", ref.project, "settings").catch(() => null);
  if (!it) return SettingsSchema.parse({});
  try {
    return SettingsSchema.parse(it.data);
  } catch {
    return SettingsSchema.parse({});
  }
}

export async function writeSettings(at: DataTarget, patch: Partial<Settings>): Promise<Settings> {
  const ref = refOf(at);
  const next = SettingsSchema.parse({ ...(await readSettings(ref)), ...patch });
  await ref.storage.put("settings", ref.project, "settings", next);
  return next;
}

// ---- The approvals ---------------------------------------------------------------

export class ApprovalStore {
  readonly ref: ProjectRef;

  /** The project's data (a Spatial, or the folder store's data folder). */
  constructor(at: DataTarget) {
    this.ref = refOf(at);
  }

  private check(id: string): string {
    if (!ID.test(id)) throw new NotFoundError(`no approval ${id}`);
    return id;
  }

  async get(id: string): Promise<Approval> {
    const it = await this.ref.storage.get("approval", this.ref.project, this.check(id));
    if (!it) throw new NotFoundError(`no approval ${id}`);
    return ApprovalSchema.parse(it.data);
  }

  async save(p: Approval): Promise<Approval> {
    const clean = ApprovalSchema.parse(p);
    await this.ref.storage.put("approval", this.ref.project, this.check(clean.id), clean);
    return clean;
  }

  /** Drop an Approval that holds nothing any more (no-op when it was never saved). */
  async remove(id: string): Promise<void> {
    if (await this.ref.storage.get("approval", this.ref.project, this.check(id))) await this.ref.storage.delete("approval", this.ref.project, id);
  }

  /** Newest first. */
  async list(): Promise<Approval[]> {
    const out: Approval[] = [];
    for (const it of await this.ref.storage.list("approval", this.ref.project)) {
      try {
        out.push(ApprovalSchema.parse(it.data));
      } catch {
        // A broken item must not hide the others.
      }
    }
    return out.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : a.id < b.id ? 1 : -1));
  }
}

/** A short summary of an Approval, for lists. */
export function summarizeApproval(p: Approval) {
  return {
    id: p.id,
    title: p.title,
    author: p.author,
    created: p.created,
    status: p.status,
    ...(p.decided ? { decided: p.decided } : {}),
    changes: p.changes.length,
    views: [...new Set(p.changes.filter((c) => c.target === "view").map((c) => c.ref))],
    docs: [...new Set(p.changes.filter((c) => c.target === "doc").map((c) => c.ref))],
  };
}

/** What an agent should do next, in words a Skill can act on. */
export function outcome(p: Approval): string {
  switch (p.status) {
    case "pending":
      return "pending: waiting for a person to approve or deny it";
    case "approved": {
      const denied = p.changes.filter((c) => c.decision === "denied").length;
      return denied ? `approved in part: ${p.changes.length - denied} applied, ${denied} denied` : "approved: every change is live";
    }
    case "denied":
      return "denied: nothing was applied";
  }
}

const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

// ---- The item's title ------------------------------------------------------------

const AGENTS: Record<string, string> = {
  "claude-code": "Claude Code",
  "claude-ai": "Claude",
  cursor: "Cursor",
  "cursor-vscode": "Cursor",
  windsurf: "Windsurf",
  vscode: "VS Code",
  "visual-studio-code": "VS Code",
};

/** The agent's name as people say it: cursor -> Cursor, claude-code -> Claude Code. */
export function agentName(client: string): string {
  const k = client.trim().toLowerCase();
  if (AGENTS[k]) return AGENTS[k];
  return k ? k.split(/[-_\s]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : "AI";
}

const NOUN: Record<ChangeTarget, [string, string]> = {
  view: ["View", "Views"],
  gap: ["Gap", "Gaps"],
  doc: ["Doc", "Docs"],
  pins: ["pin map", "pin maps"],
};
const VERB = { create: "new", update: "amended", delete: "deleted" } as const;

/** What an Approval holds, in a line: "Cursor: 2 new Views, 1 amended Doc". */
export function approvalTitle(author: string, changes: Pick<ApprovalChange, "target" | "op">[]): string {
  const counts = new Map<string, { n: number; op: ApprovalChange["op"]; target: ChangeTarget }>();
  for (const c of changes) {
    const k = `${c.op} ${c.target}`;
    const e = counts.get(k) ?? { n: 0, op: c.op, target: c.target };
    e.n++;
    counts.set(k, e);
  }
  const order = (["view", "gap", "doc", "pins"] as const).flatMap((t) => (["create", "update", "delete"] as const).map((o) => `${o} ${t}`));
  const parts = order.filter((k) => counts.has(k)).map((k) => {
    const e = counts.get(k)!;
    return `${e.n} ${VERB[e.op]} ${NOUN[e.target][e.n === 1 ? 0 : 1]}`;
  });
  return `${agentName(author)}: ${parts.join(", ") || "no changes"}`;
}

// ---- Staging: the Stage for one agent run ----------------------------------------

/**
 * One agent run's writes: one MCP session is one Approval item. The first
 * write opens it as pending, later writes fold into it, and it shows in
 * Approvals straight away (nothing to send). Once a person decides it, the
 * next write opens a new item. It is re-read from disk on each call, so a
 * decision made on the canvas is seen straight away.
 */
export class Staging implements Stage {
  readonly store: ApprovalStore;
  readonly session = newId("s");
  private pendingId: string | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  /** Called after each staged write (the server uses it to note the tool and the Approval). */
  onWrite?: (p: Approval, change: ApprovalChange) => void;

  /** The project's data: its approvals and settings are used. */
  constructor(
    at: DataTarget,
    private readonly who: () => string,
    private readonly tool: () => string | undefined,
  ) {
    this.store = new ApprovalStore(at);
  }

  async active(): Promise<boolean> {
    return (await readSettings(this.store.ref)).ai_changes === "approval";
  }

  /** This run's pending Approval, if it has one. */
  async current(): Promise<Approval | null> {
    if (!this.pendingId) return null;
    const p = await this.store.get(this.pendingId).catch(() => null);
    if (p && p.status === "pending") return p;
    this.pendingId = null;
    return null;
  }

  /** The id of the Approval this run last wrote to (pending or decided). */
  lastId: string | null = null;

  async read(target: ChangeTarget, ref: string) {
    const p = await this.current();
    const c = p?.changes.find((x) => x.target === target && x.ref === ref);
    return c ? { value: c.after } : undefined;
  }

  async pending(target: ChangeTarget, ref: string): Promise<boolean> {
    const holds = (p: Approval) => p.status === "pending" && p.changes.some((x) => x.target === target && x.ref === ref);
    const mine = await this.current();
    if (mine && holds(mine)) return true;
    return (await this.store.list()).some(holds);
  }

  async all(target: ChangeTarget) {
    const p = await this.current();
    return (p?.changes ?? []).filter((x) => x.target === target).map((x) => ({ ref: x.ref, value: x.after }));
  }

  write(target: ChangeTarget, ref: string, before: unknown, after: unknown): Promise<void> {
    const run = this.lock.then(() => this.record(target, ref, before ?? null, after ?? null));
    this.lock = run.catch(() => undefined);
    return run;
  }

  private async record(target: ChangeTarget, ref: string, before: unknown, after: unknown): Promise<void> {
    const now = new Date().toISOString();
    let p = await this.current();
    if (!p) {
      p = {
        id: newId("a"),
        title: approvalTitle(this.who(), []),
        author: this.who(),
        created: now,
        status: "pending",
        session: this.session,
        changes: [],
      };
      this.pendingId = p.id;
    }
    const tool = this.tool();
    let c = p.changes.find((x) => x.target === target && x.ref === ref);
    if (!c) {
      const n = p.changes.reduce((m, x) => Math.max(m, Number(/^c(\d+)$/.exec(x.id)?.[1] ?? 0)), 0) + 1;
      c = { id: `c${n}`, target, ref, op: "update", before, after, tools: [], at: now };
      p.changes.push(c);
    }
    c.after = after;
    c.at = now;
    if (tool) c.tools.push(tool);
    c.op = c.before === null ? "create" : c.after === null ? "delete" : "update";
    // Made then removed, or put back as it was: nothing left to review.
    if ((c.before === null && c.after === null) || same(c.before, c.after)) p.changes = p.changes.filter((x) => x !== c);
    p.title = approvalTitle(p.author, p.changes);
    // Nothing left to review: no Approval (an audit that changes nothing makes nothing).
    if (!p.changes.length) {
      await this.store.remove(p.id);
      this.pendingId = null;
      return;
    }
    const saved = await this.store.save(p);
    this.lastId = saved.id;
    this.onWrite?.(saved, c);
  }
}

// ---- Review --------------------------------------------------------------------

const undecided = (p: Approval) => {
  if (p.status === "approved" || p.status === "denied") throw new UserError(`Approval ${p.id} is already ${p.status}`);
};

/** Approve or deny one change (null: back to undecided). Nothing is applied until the Approval is approved. */
export async function decideChange(store: ApprovalStore, id: string, changeId: string, decision: Decision | null): Promise<Approval> {
  const p = await store.get(id);
  undecided(p);
  const c = p.changes.find((x) => x.id === changeId);
  if (!c) throw new NotFoundError(`no change ${changeId} in approval ${id}`);
  if (decision) c.decision = decision;
  else delete c.decision;
  return store.save(p);
}

/** Deny the whole Approval: nothing is applied. */
export async function denyItem(store: ApprovalStore, id: string, note?: string): Promise<Approval> {
  const p = await store.get(id);
  undecided(p);
  p.status = "denied";
  p.decided = new Date().toISOString();
  for (const c of p.changes) c.decision = "denied";
  if (note?.trim()) p.note = note.trim();
  return store.save(p);
}

/** What is live for one change now (its value and version), and the writes that apply it. */
async function plan(spatial: Spatial, c: ApprovalChange, meta: SaveMeta): Promise<{ live: unknown; ops: Op[] }> {
  switch (c.target) {
    case "view":
    case "gap": {
      const store = c.target === "view" ? spatial.views : spatial.gaps;
      const after = c.after === null ? null : (c.after as { id?: unknown });
      if (after && after.id !== c.ref) throw new UserError(`change ${c.id}: the ${c.target === "view" ? "View" : "Gap"}'s id is not ${c.ref}`);
      const cur = await store.liveItem(c.ref).catch(() => null);
      // A View's new version goes in the same transaction, saved as the AI that made it.
      const ops = c.target === "view" ? await spatial.views.ops(c.ref, c.after, cur?.version ?? null, meta) : [store.op(c.ref, c.after, cur?.version ?? null)];
      return { live: cur?.value ?? null, ops };
    }
    case "pins": {
      const cur = await spatial.pins.liveItem().catch(() => null);
      return { live: cur?.value ?? null, ops: [spatial.pins.op(c.after, cur?.version ?? null)] };
    }
    case "doc": {
      const rel = spatial.docs.rel(c.ref);
      if (c.after !== null && typeof c.after !== "string") throw new UserError(`change ${c.id}: a doc change holds text`);
      const cur = await spatial.docs.liveItem(rel);
      return { live: cur?.value ?? null, ops: await spatial.docs.ops([{ rel, text: c.after as string | null, expected: cur?.version ?? null }], meta) };
    }
  }
}

/**
 * Approve: apply every change not denied, all or nothing, in one transaction
 * of the store. Each change must still start from what is live (else it is a
 * conflict and nothing is written), and each write expects the version that was
 * checked, so a write by anyone in between fails the lot too.
 * `spatial` must be a live (unstaged) Spatial.
 */
export async function approveItem(spatial: Spatial, store: ApprovalStore, id: string, note?: string): Promise<Approval> {
  if (spatial.stage) throw new Error("approve needs the live store");
  const p = await store.get(id);
  undecided(p);
  const chosen = p.changes.filter((c) => c.decision !== "denied");
  if (!chosen.length) throw new UserError("every change is denied: deny the Approval instead");

  const meta: SaveMeta = { by: p.author, note: `approved ${p.id}` };
  const build = async () => {
    const conflicts: string[] = [];
    const ops: Op[] = [];
    for (const c of chosen) {
      const s = await plan(spatial, c, meta);
      if (!same(s.live, c.before === undefined ? null : c.before)) conflicts.push(`${c.target} ${c.ref}`);
      ops.push(...s.ops);
    }
    if (conflicts.length) throw new UserError(`changed since the Approval was made, nothing applied: ${conflicts.join(", ")}`);
    return ops;
  };

  try {
    // A version number another client took first is retried; any other miss fails the lot.
    await withVersion(spatial.storage, build, `approval ${p.id}`);
  } catch (err) {
    if (err instanceof ConflictError) throw new UserError(`changed since the Approval was made, nothing applied: ${err.kind} ${err.id}`);
    throw err instanceof UserError ? err : new UserError(`could not apply the Approval, nothing changed: ${(err as Error).message}`);
  }
  for (const c of chosen) {
    if (c.target === "view" && c.after !== null) await spatial.views.versions.prune(c.ref, await keepVersions(spatial.ref));
    if (c.target === "doc" && c.after !== null) await spatial.docs.history.prune(spatial.docs.rel(c.ref), await keepVersions(spatial.ref));
  }

  p.status = "approved";
  p.decided = new Date().toISOString();
  for (const c of chosen) c.decision = "approved";
  if (note?.trim()) p.note = note.trim();
  return store.save(p);
}
