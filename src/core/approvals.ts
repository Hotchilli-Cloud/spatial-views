import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { UserError } from "./errors.js";
import { absPath } from "./paths.js";
import {
  GapSchema,
  PinsFileSchema,
  ApprovalSchema,
  SettingsSchema,
  ViewSchema,
  type ChangeTarget,
  type Decision,
  type Approval,
  type ApprovalChange,
  type Settings,
} from "./schema.js";
import { jsonText, NotFoundError, writeJson, writeText, type Spatial, type Stage } from "./storage.js";

/**
 * Approvals (M1): with "AI changes need approval" on (the default), every MCP
 * write lands at once as a pending change in Approvals: one item per agent run
 * (MCP session), in the active project's data: `<data>/approvals/<id>.json`
 * (`~/.spatial-views/projects/<slug>/approvals/`, or `.spatial/approvals/` in a
 * repo). There is no send step, and the live Views are not touched. A person reviews it from the picture and
 * approves it (applied atomically), denies it, or picks change by change.
 */

const ID = /^[A-Za-z0-9_-]+$/;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ---- Settings ----------------------------------------------------------------

/** A project's settings: `<data>/settings.json`. */
export const settingsFile = (dataDir: string) => join(dataDir, "settings.json");

export async function readSettings(dataDir: string): Promise<Settings> {
  const raw = await readFile(settingsFile(dataDir), "utf8").catch(() => null);
  if (!raw) return SettingsSchema.parse({});
  try {
    return SettingsSchema.parse(JSON.parse(raw));
  } catch {
    return SettingsSchema.parse({});
  }
}

export async function writeSettings(dataDir: string, patch: Partial<Settings>): Promise<Settings> {
  const next = SettingsSchema.parse({ ...(await readSettings(dataDir)), ...patch });
  await writeJson(settingsFile(dataDir), next);
  return next;
}

// ---- The approval files --------------------------------------------------------

export class ApprovalStore {
  readonly dir: string;

  /** `dataDir`: the project's data folder (Spatial.dataDir). */
  constructor(readonly dataDir: string) {
    this.dir = join(dataDir, "approvals");
  }

  file(id: string): string {
    if (!ID.test(id)) throw new NotFoundError(`no approval ${id}`);
    return join(this.dir, `${id}.json`);
  }

  async get(id: string): Promise<Approval> {
    const raw = await readFile(this.file(id), "utf8").catch(() => null);
    if (raw == null) throw new NotFoundError(`no approval ${id}`);
    return ApprovalSchema.parse(JSON.parse(raw));
  }

  async save(p: Approval): Promise<Approval> {
    const clean = ApprovalSchema.parse(p);
    await writeJson(this.file(clean.id), clean);
    return clean;
  }

  /** Newest first. */
  async list(): Promise<Approval[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    const out: Approval[] = [];
    for (const f of files.filter((f) => f.endsWith(".json")))
      await this.get(f.slice(0, -5)).then((p) => out.push(p), () => undefined);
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

  /** `dataDir`: the project's data folder; its approvals/ and settings.json are used. */
  constructor(
    readonly dataDir: string,
    private readonly who: () => string,
    private readonly tool: () => string | undefined,
  ) {
    this.store = new ApprovalStore(dataDir);
  }

  async active(): Promise<boolean> {
    return (await readSettings(this.dataDir)).ai_changes === "approval";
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

/** The file one change writes, and its new text (null: remove the file). */
function plan(spatial: Spatial, c: ApprovalChange): { file: string; text: string | null; live: () => Promise<unknown> } {
  switch (c.target) {
    case "view": {
      const after = c.after === null ? null : ViewSchema.parse(c.after);
      if (after && after.id !== c.ref) throw new UserError(`change ${c.id}: the View's id is not ${c.ref}`);
      return {
        file: spatial.views.fileFor(c.ref),
        text: after && jsonText(after),
        live: () => spatial.views.liveGet(c.ref).catch(() => null),
      };
    }
    case "gap": {
      const after = c.after === null ? null : GapSchema.parse(c.after);
      if (after && after.id !== c.ref) throw new UserError(`change ${c.id}: the Gap's id is not ${c.ref}`);
      return {
        file: spatial.gaps.fileFor(c.ref),
        text: after && jsonText(after),
        live: () => spatial.gaps.liveGet(c.ref).catch(() => null),
      };
    }
    case "pins": {
      const after = c.after === null ? null : PinsFileSchema.parse(c.after);
      return {
        file: spatial.pins.file,
        text: after && jsonText(after),
        live: () => readFile(spatial.pins.file, "utf8").then((r) => PinsFileSchema.parse(JSON.parse(r)), () => null),
      };
    }
    case "doc": {
      const rel = spatial.docs.rel(c.ref);
      if (c.after !== null && typeof c.after !== "string") throw new UserError(`change ${c.id}: a doc change holds text`);
      return { file: absPath(spatial.root, rel), text: c.after as string | null, live: () => spatial.docs.liveRead(rel) };
    }
  }
}

/**
 * Approve: apply every change not denied, all or nothing. Each change must
 * still start from what is live (else it is a conflict and nothing is
 * written); new files are written beside their targets first, then swapped in;
 * if any swap fails, every file already swapped is put back.
 * `spatial` must be a live (unstaged) Spatial.
 */
export async function approveItem(spatial: Spatial, store: ApprovalStore, id: string, note?: string): Promise<Approval> {
  if (spatial.stage) throw new Error("approve needs the live store");
  const p = await store.get(id);
  undecided(p);
  const chosen = p.changes.filter((c) => c.decision !== "denied");
  if (!chosen.length) throw new UserError("every change is denied: deny the Approval instead");

  const steps = chosen.map((c) => ({ c, ...plan(spatial, c) }));
  const conflicts: string[] = [];
  for (const s of steps) {
    const live = await s.live();
    if (!same(live, s.c.before === undefined ? null : s.c.before)) conflicts.push(`${s.c.target} ${s.c.ref}`);
  }
  if (conflicts.length) throw new UserError(`changed since the Approval was made, nothing applied: ${conflicts.join(", ")}`);

  const tag = `${process.pid}.${randomBytes(3).toString("hex")}`;
  const backups: { file: string; old: string | null }[] = [];
  const temps: string[] = [];
  try {
    // 1. Write every new file beside its target. A failure here changes nothing.
    for (const s of steps) {
      if (s.text === null) continue;
      const tmp = `${s.file}.${tag}.tmp`;
      await mkdir(join(s.file, ".."), { recursive: true });
      await writeFile(tmp, s.text, "utf8");
      temps.push(tmp);
    }
    // 2. Swap them in, keeping what was there.
    for (const s of steps) {
      const old = await readFile(s.file, "utf8").catch(() => null);
      backups.push({ file: s.file, old });
      if (s.text === null) {
        if (old !== null) await rm(s.file);
      } else await rename(`${s.file}.${tag}.tmp`, s.file);
    }
  } catch (err) {
    for (const b of backups.reverse()) {
      if (b.old === null) await rm(b.file, { force: true }).catch(() => undefined);
      else await writeText(b.file, b.old).catch(() => undefined);
    }
    for (const t of temps) await rm(t, { force: true }).catch(() => undefined);
    throw err instanceof UserError ? err : new UserError(`could not apply the Approval, nothing changed: ${(err as Error).message}`);
  }

  p.status = "approved";
  p.decided = new Date().toISOString();
  for (const c of chosen) c.decision = "approved";
  if (note?.trim()) p.note = note.trim();
  return store.save(p);
}
