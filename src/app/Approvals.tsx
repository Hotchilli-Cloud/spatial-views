import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, ReactFlow, useNodesState, type Edge } from "@xyflow/react";
import { diffGap, diffPins, diffText, diffView, type DiffStatus, type FieldChange, type ViewDiff } from "../core/diff.js";
import { linkState } from "../core/links.js";
import type { Gap, PinsFile, Approval, ApprovalChange, Settings, View, ViewSummary } from "../core/schema.js";
import { api, StaleApproval, type ApprovalSummary, type StorageInfo, type StorageKind } from "./api.js";
import { extraNodeTypes, laneNodes, PARTICIPANT_WIDTH, sequenceParts, type ExtraNode } from "./LaneNodes.js";
import { orthoEdges } from "./edges.js";
import { edgeTypes } from "./OrthoEdge.js";
import { ModuleNode, type ModuleNodeType } from "./ModuleNode.js";

/**
 * Approvals on the canvas: the picture diff (new green, amended amber, deleted
 * red, faded and struck through), the review screen, and the Settings dialog
 * (where AI changes go, follow mode, theme).
 */

// ---- Theme ---------------------------------------------------------------------

export type ThemeSetting = "system" | "light" | "dark";
const THEME_KEY = "sv-theme";

/** The theme in use: Settings' choice (kept in localStorage), System follows the OS. */
export function useTheme(): { setting: ThemeSetting; theme: "light" | "dark"; set: (t: ThemeSetting) => void } {
  const [setting, setSetting] = useState<ThemeSetting>(() => (localStorage.getItem(THEME_KEY) as ThemeSetting) || "system");
  const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const [osDark, setOsDark] = useState(() => !!media?.matches);
  useEffect(() => {
    if (!media) return;
    const on = (e: MediaQueryListEvent) => setOsDark(e.matches);
    media.addEventListener("change", on);
    return () => media.removeEventListener("change", on);
  }, [media]);
  const theme = setting === "system" ? (osDark ? "dark" : "light") : setting;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const set = useCallback((t: ThemeSetting) => (localStorage.setItem(THEME_KEY, t), setSetting(t)), []);
  return { setting, theme, set };
}

// ---- Settings --------------------------------------------------------------------

export function SettingsDialog(props: {
  settings: Settings | null;
  theme: ThemeSetting;
  onTheme: (t: ThemeSetting) => void;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}) {
  const s = props.settings;
  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="sv-picker sv-dialog" role="dialog" aria-label="Settings" onKeyDown={(e) => e.key === "Escape" && props.onClose()}>
        <div className="sv-picker-title">Settings</div>
        <div className="sv-dialog-body sv-settings">
          <fieldset aria-label="Project">
            <legend>Project</legend>
            <label className="sv-settings-row">
              Spec format
              <select
                aria-label="Spec format"
                data-testid="sv-spec-format"
                value={s?.spec_format ?? "spatial-views"}
                onChange={(e) => props.onChange({ spec_format: e.target.value as Settings["spec_format"] })}
              >
                <option value="spatial-views">Spatial Views Spec (PRD, MDD, Gap)</option>
                <option value="openspec">OpenSpec (specs and changes)</option>
              </select>
            </label>
          </fieldset>
          <fieldset aria-label="AI changes">
            <label>
              <input
                type="radio"
                name="ai_changes"
                checked={s?.ai_changes !== "direct"}
                onChange={() => props.onChange({ ai_changes: "approval" })}
              />
              AI changes need approval
            </label>
            <label>
              <input type="radio" name="ai_changes" checked={s?.ai_changes === "direct"} onChange={() => props.onChange({ ai_changes: "direct" })} />
              Apply directly
            </label>
          </fieldset>
          <label>
            <input type="checkbox" checked={s?.follow !== false} onChange={(e) => props.onChange({ follow: e.target.checked })} />
            Follow the AI on the canvas
          </label>
          <label className="sv-settings-row">
            Versions per View
            <select
              aria-label="Versions per View"
              data-testid="sv-keep-versions"
              value={s?.keep_versions ?? ""}
              onChange={(e) => props.onChange({ keep_versions: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">Keep all</option>
              {[...new Set([50, 200, 1000, ...(s?.keep_versions ? [s.keep_versions] : [])])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  Last {n}, plus named
                </option>
              ))}
            </select>
          </label>
          <StorageSettings />
          <fieldset>
            <legend>Theme</legend>
            {(["system", "light", "dark"] as const).map((t) => (
              <label key={t}>
                <input type="radio" name="theme" checked={props.theme === t} onChange={() => props.onTheme(t)} />
                {t[0]!.toUpperCase() + t.slice(1)}
              </label>
            ))}
          </fieldset>
        </div>
        <div className="sv-dialog-actions">
          <button type="button" className="sv-btn sv-btn-primary" onClick={props.onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** Settings → Storage: Folder (one person) or Postgres (teams). Used from the next start. */
function StorageSettings() {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [kind, setKind] = useState<StorageKind>("folder");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api.storage().then(
      (i) => (setInfo(i), setKind(i.kind)),
      () => setInfo(null),
    );
  }, []);
  if (!info) return null;
  const locked = info.from === "env";
  const dirty = kind !== info.kind || url.trim() !== "";
  const save = () =>
    void api.saveStorage({ kind, ...(kind === "postgres" && url.trim() ? { url: url.trim() } : {}) }).then(
      (i) => (setInfo(i), setKind(i.kind), setUrl(""), setError(null)),
      (e) => setError((e as Error).message),
    );
  return (
    <fieldset aria-label="Storage">
      <legend>Storage</legend>
      {(["folder", "postgres"] as const).map((k) => (
        <label key={k}>
          <input type="radio" name="storage" disabled={locked} checked={kind === k} onChange={() => setKind(k)} />
          {k === "folder" ? "Folder" : "Postgres"}
        </label>
      ))}
      {kind === "postgres" && !locked && (
        <input
          type="password"
          className="sv-settings-url"
          aria-label="Database URL"
          autoComplete="off"
          spellCheck={false}
          placeholder={info.where ? `saved: ${info.where}` : "postgres://host:5432/db"}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      )}
      {locked && <div className="sv-settings-note">Set by SPATIAL_VIEWS_STORAGE{info.where ? ` (${info.where})` : ""}</div>}
      {!locked && dirty && (
        <button type="button" className="sv-btn" onClick={save}>
          Save
        </button>
      )}
      {info.running && info.running !== info.kind && !dirty && <div className="sv-settings-note">Restart Spatial Views to switch</div>}
      {error && <div className="sv-settings-note">{error}</div>}
    </fieldset>
  );
}

// ---- The picture diff ------------------------------------------------------------

const nodeTypes = { module: ModuleNode, ...extraNodeTypes };
export type Side = "before" | "after" | "overlay";

/** React Flow nodes and edges for one side of a View diff, coloured by status. */
export function diffGraph(diff: ViewDiff, side: Side, views: ViewSummary[]) {
  const keep = (s: DiffStatus | undefined) => side === "overlay" || (side === "before" ? s !== "added" : s !== "deleted");
  const m = diff.merged;
  // The Before side draws amended items as they were; After and Overlay as they will be.
  const pick = <T,>(d: Record<string, { status: DiffStatus; before?: T }>, x: T & { id: string }): T =>
    side === "before" ? (d[x.id]?.before ?? x) : x;
  const view: View = {
    ...m,
    modules: m.modules.filter((x) => keep(diff.modules[x.id]?.status)).map((x) => pick(diff.modules, x)),
    connections: m.connections.filter((x) => keep(diff.connections[x.id]?.status)).map((x) => pick(diff.connections, x)),
    ...(m.messages ? { messages: m.messages.filter((x) => keep(diff.messages[x.id]?.status)).map((x) => pick(diff.messages, x)) } : {}),
  };
  const seq = view.kind === "sequence" ? sequenceParts(view) : null;
  const extras: ExtraNode[] = seq ? seq.nodes : laneNodes(view);
  const modules = view.modules.map(
    (x): ModuleNodeType => ({
      id: x.id,
      type: "module",
      position: seq?.positions.get(x.id) ?? { x: x.x, y: x.y },
      draggable: false,
      connectable: false,
      ...(seq ? { style: { width: PARTICIPANT_WIDTH } } : {}),
      data: { name: x.name, link: linkState(x, views), diff: diff.modules[x.id]?.status },
    }),
  );
  // Flow edges are routed once the modules are measured (DiffCanvas); sequence messages are coloured here.
  const raw: Edge[] = seq ? seq.edges : [];
  const edges = raw.map((e) => {
    const id = seq ? String((e.data as { message?: string } | undefined)?.message) : e.id;
    const st = (seq ? diff.messages : diff.connections)[id]?.status;
    if (!st || st === "same") return e;
    const color = `var(--sv-${st}-border)`;
    return {
      ...e,
      className: `${e.className ?? ""} sv-edge-${st}`.trim(),
      ...(e.markerEnd && typeof e.markerEnd === "object" ? { markerEnd: { ...e.markerEnd, color } } : {}),
      data: { ...e.data, diff: st },
    };
  });
  return { nodes: [...extras, ...modules], edges, view, flow: !seq };
}

export function DiffCanvas(props: {
  diff: ViewDiff;
  side: Side;
  views: ViewSummary[];
  theme: "light" | "dark";
  label?: string;
  onModule?: (id: string) => void;
  testId?: string;
}) {
  const graph = useMemo(() => diffGraph(props.diff, props.side, props.views), [props.diff, props.side, props.views]);
  const [nodes, setNodes, onNodesChange] = useNodesState(graph.nodes);
  useEffect(() => setNodes(graph.nodes), [graph, setNodes]);
  const edges: Edge[] = useMemo(
    () => (graph.flow ? orthoEdges(graph.view, nodes, { diff: props.diff.connections }) : graph.edges),
    [graph, nodes, props.diff],
  );
  return (
    <div className="sv-diff-canvas" data-testid={props.testId ?? `sv-diff-${props.side}`} data-side={props.side}>
      {props.label && <div className="sv-diff-label">{props.label}</div>}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnDoubleClick={false}
        onNodeClick={(_e, n) => n.type === "module" && props.onModule?.(n.id)}
        fitView
        fitViewOptions={{ padding: "10%" }}
        minZoom={0.1}
        // Fit again once the grid has its final width and the nodes are measured.
        onInit={(rf) => void setTimeout(() => void rf.fitView({ padding: "10%" }), 60)}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export function viewDiffOf(c: ApprovalChange): ViewDiff {
  return diffView((c.before as View | null) ?? null, (c.after as View | null) ?? null);
}

const show = (v: unknown) => (v == null || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v));

function Fields(props: { changes: FieldChange[]; testId?: string }) {
  return (
    <table className="sv-fields" data-testid={props.testId}>
      <tbody>
        {props.changes.map((f) => (
          <tr key={f.field}>
            <th>{f.field}</th>
            <td>{f.before == null || f.before === "" ? <span className="sv-muted">—</span> : <del className="sv-span-deleted">{show(f.before)}</del>}</td>
            <td>{f.after == null || f.after === "" ? <span className="sv-muted">—</span> : <ins className="sv-span-added">{show(f.after)}</ins>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ViewChange(props: { change: ApprovalChange; views: ViewSummary[]; theme: "light" | "dark" }) {
  const diff = useMemo(() => viewDiffOf(props.change), [props.change]);
  const [mode, setMode] = useState<"side" | "overlay">("side");
  const [picked, setPicked] = useState<string | null>(null);
  const pick = (id: string) => setPicked((p) => (p === id ? null : id));
  const mod = picked ? diff.modules[picked] : undefined;
  const { added, amended, deleted } = diff.counts;
  return (
    <>
      <div className="sv-change-tools">
        <span className="sv-counts">
          {added > 0 && <span className="sv-chip sv-chip-added">{added} new</span>}
          {amended > 0 && <span className="sv-chip sv-chip-amended">{amended} amended</span>}
          {deleted > 0 && <span className="sv-chip sv-chip-deleted">{deleted} deleted</span>}
        </span>
        <div className="sv-seg" role="group" aria-label="Compare">
          <button type="button" aria-pressed={mode === "side"} onClick={() => setMode("side")}>
            Side by side
          </button>
          <button type="button" aria-pressed={mode === "overlay"} onClick={() => setMode("overlay")}>
            Overlay
          </button>
        </div>
      </div>
      {diff.fields.length > 0 && <Fields changes={diff.fields} testId="sv-view-fields" />}
      {mode === "side" ? (
        <div className="sv-diff-pair">
          {props.change.before ? (
            <DiffCanvas diff={diff} side="before" views={props.views} theme={props.theme} label="Before" onModule={pick} />
          ) : (
            <div className="sv-diff-canvas sv-diff-none">New View</div>
          )}
          {props.change.after ? (
            <DiffCanvas diff={diff} side="after" views={props.views} theme={props.theme} label="After" onModule={pick} />
          ) : (
            <div className="sv-diff-canvas sv-diff-none">View removed</div>
          )}
        </div>
      ) : (
        <DiffCanvas diff={diff} side="overlay" views={props.views} theme={props.theme} onModule={pick} />
      )}
      {mod && mod.status === "amended" && (
        <div className="sv-module-changes" data-testid="sv-module-changes">
          <div className="sv-module-changes-title">{mod.item.name}</div>
          <Fields changes={mod.changed} />
        </div>
      )}
    </>
  );
}

/** A rendered doc diff: headings, lists and paragraphs, coloured; no +/- lines. */
export function DocDiff(props: { before: string | null; after: string | null }) {
  const lines = useMemo(() => diffText(props.before, props.after), [props.before, props.after]);
  let fence = false;
  return (
    <div className="sv-docdiff" data-testid="sv-docdiff">
      {lines.map((l, i) => {
        const raw = l.text;
        if (/^\s*```/.test(raw)) {
          fence = !fence;
          return null;
        }
        const h = !fence && /^(#{1,6})\s+/.exec(raw);
        const li = !fence && /^(\s*)([-*+]|\d+\.)\s+/.exec(raw);
        const cut = h ? h[0].length : li ? li[0].length : 0;
        const kind = fence ? "code" : h ? `h${h[1]!.length}` : li ? "li" : raw.trim() ? "p" : "blank";
        const body = l.spans
          ? l.spans.map((s, k) => {
              const t = k === 0 ? s.text.slice(Math.min(cut, s.text.length)) : s.text;
              if (s.status === "same") return <span key={k}>{t}</span>;
              if (s.status === "added")
                return (
                  <ins key={k} className="sv-span-added">
                    {t}
                  </ins>
                );
              return (
                <del key={k} className="sv-span-deleted">
                  {t}
                </del>
              );
            })
          : raw.slice(cut);
        return (
          <div key={i} className={`sv-dl sv-dl-${kind} sv-line-${l.status}`} data-status={l.status}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function GapChange(props: { change: ApprovalChange }) {
  const before = props.change.before as Gap | null;
  const after = props.change.after as Gap | null;
  const d = diffGap(before, after);
  const g = (after ?? before)!;
  return (
    <div className={`sv-gapcard sv-card-${d.status}`} data-diff={d.status}>
      <div className="sv-gapcard-title">{g.title}</div>
      {d.status === "amended" ? (
        <Fields changes={d.changed} />
      ) : (
        <div className="sv-gapcard-meta">
          {g.intent && <div>{g.intent}</div>}
          <div>
            {g.state} · {g.view_id}: {g.module_ids.join(", ")}
            {g.milestone ? ` · ${g.milestone}` : ""}
          </div>
        </div>
      )}
    </div>
  );
}

function PinsChange(props: { change: ApprovalChange }) {
  const list = diffPins((props.change.before as PinsFile | null)?.pins ?? [], (props.change.after as PinsFile | null)?.pins ?? []);
  if (!list.length) return <div className="sv-muted">Doc folders changed</div>;
  return (
    <ul className="sv-pinlist">
      {list.map(({ pin, status }, i) => (
        <li key={i} className={`sv-line-${status === "added" ? "added" : "deleted"}`} data-status={status}>
          {pin.path} → {"gap_id" in pin ? `Gap ${pin.gap_id}` : "module_id" in pin ? `${pin.module_id} (${pin.view_id})` : "feature_id" in pin ? `Feature ${pin.feature_id}` : `View ${pin.view_id}`}
        </li>
      ))}
    </ul>
  );
}

const OP: Record<ApprovalChange["op"], { label: string; status: "added" | "amended" | "deleted" }> = {
  create: { label: "new", status: "added" },
  update: { label: "amended", status: "amended" },
  delete: { label: "deleted", status: "deleted" },
};

function changeTitle(c: ApprovalChange, nameOf: (id: string) => string) {
  const v = (c.after ?? c.before) as { name?: string; title?: string } | null;
  if (c.target === "view") return `View ${v?.name ?? nameOf(c.ref)}`;
  if (c.target === "gap") return `Gap ${v?.title ?? c.ref}`;
  if (c.target === "pins") return "Pins";
  return c.ref;
}

// ---- The review screen -------------------------------------------------------------

export function ApprovalReview(props: {
  views: ViewSummary[];
  theme: "light" | "dark";
  open?: string | null;
  onClose: () => void;
  onApplied: () => void;
}) {
  const [list, setList] = useState<ApprovalSummary[]>([]);
  const [id, setId] = useState<string | null>(props.open ?? null);
  const [p, setShown] = useState<Approval | null>(null);
  // A newer head than the one on screen: the person reloads the diff to see it.
  const [fresh, setFresh] = useState<Approval | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useRef<Approval | null>(null);
  const setP = useCallback((next: Approval | null) => {
    shown.current = next;
    setShown(next);
    setFresh(null);
  }, []);
  /** A newer copy of the open Approval: shown at once, unless the AI amended the draft on screen. */
  const update = useCallback(
    (next: Approval) => {
      const cur = shown.current;
      if (cur && cur.id === next.id && cur.status === "pending" && next.status === "pending" && next.revisions.length !== cur.revisions.length) setFresh(next);
      else setP(next);
    },
    [setP],
  );

  const refresh = useCallback(async () => {
    const l = await api.approvals();
    setList(l);
    setId((cur) => cur ?? l.find((x) => x.status === "pending")?.id ?? l[0]?.id ?? null);
  }, []);
  useEffect(() => void refresh().catch(() => undefined), [refresh]);
  useEffect(() => {
    if (props.open) setId(props.open);
  }, [props.open]);
  useEffect(() => {
    setError(null);
    if (!id) return setP(null);
    void api.approval(id).then(setP, () => setP(null));
  }, [id, setP]);
  // Live: the AI may still be adding to it.
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(api.eventsUrl);
    es.addEventListener("approval", (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as { id: string };
      void refresh().catch(() => undefined);
      if (e.id === id) void api.approval(e.id).then(update, () => undefined);
    });
    return () => es.close();
  }, [id, refresh, update]);

  const act = async (fn: () => Promise<Approval>, applied = false) => {
    setBusy(true);
    setError(null);
    try {
      setP(await fn());
      await refresh();
      if (applied) props.onApplied();
    } catch (e) {
      // The AI amended it since: say so, with the newer head ready to load.
      if (e instanceof StaleApproval && p) await api.approval(p.id).then((next) => setFresh(next), () => setError(e.message));
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (v: string) => props.views.find((x) => x.id === v)?.name ?? v;
  const decided = p?.status === "approved" || p?.status === "denied";
  const denied = p?.changes.filter((c) => c.decision === "denied").length ?? 0;
  const total = p?.changes.length ?? 0;
  // A draft of one file: one diff, base to head, decided as a whole.
  const draft = total === 1;
  const revs = p?.revisions ?? [];

  return (
    <div className="sv-review" data-testid="sv-review">
      <aside className="sv-review-list" aria-label="Approvals">
        <div className="sv-review-list-head">
          <h2>Approvals</h2>
          <button type="button" className="sv-icon-btn" aria-label="Close approvals" onClick={props.onClose}>
            ×
          </button>
        </div>
        {list.length === 0 && <div className="sv-muted sv-pad">Nothing to approve.</div>}
        <ul>
          {list.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                className={`sv-review-row${x.id === id ? " is-on" : ""}`}
                data-testid="sv-approval-row"
                onClick={() => setId(x.id)}
              >
                <span className="sv-review-row-title">
                  {x.n ? `#${x.n} ` : ""}
                  {x.title}
                </span>
                <span className="sv-review-row-meta">
                  <span className={`sv-status sv-status-${x.status}`}>{x.status}</span>
                  {new Date(x.created).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="sv-review-main">
        {p && (
          <>
            <header className="sv-review-head">
              <div>
                <h1>
                  {p.n ? <span className="sv-approval-n">#{p.n} </span> : null}
                  {p.title}
                </h1>
                <div className="sv-muted">
                  {new Date(p.created).toLocaleString()} ·{" "}
                  {draft ? (
                    <>
                      {p.base_version ? `from v${p.base_version} · ` : ""}
                      {revs.length} {revs.length === 1 ? "revision" : "revisions"}
                    </>
                  ) : (
                    <>
                      {total} {total === 1 ? "change" : "changes"}
                    </>
                  )}{" "}
                  ·{" "}
                  <span className={`sv-status sv-status-${p.status}`} data-testid="sv-approval-status">
                    {p.status}
                  </span>
                </div>
              </div>
              {!decided && (
                <div className="sv-review-actions">
                  <button type="button" className="sv-btn sv-btn-deny" disabled={busy} onClick={() => void act(() => api.deny(p.id))}>
                    {draft ? "Deny" : "Deny all"}
                  </button>
                  <button
                    type="button"
                    className="sv-btn sv-btn-approve"
                    disabled={busy || denied === total}
                    onClick={() => void act(() => api.approve(p.id, revs.length), true)}
                  >
                    {draft ? "Approve" : denied ? `Approve ${total - denied} of ${total}` : "Approve all"}
                  </button>
                </div>
              )}
            </header>
            {fresh && (
              <div className="sv-stale" role="alert" data-testid="sv-approval-stale">
                Updated since you opened it:{" "}
                <button type="button" className="sv-stale-reload" data-testid="sv-approval-reload" onClick={() => setP(fresh)}>
                  reload diff
                </button>
              </div>
            )}
            {error && (
              <div className="sv-error" role="alert">
                {error}
              </div>
            )}
            {revs.length > 0 && (
              <details className="sv-revisions" data-testid="sv-revisions">
                <summary>
                  {revs.length} {revs.length === 1 ? "revision" : "revisions"}
                </summary>
                <ol>
                  {revs.map((r) => (
                    <li key={r.n} data-testid="sv-revision">
                      <span className="sv-muted">{new Date(r.at).toLocaleString()}</span> <span className="sv-revision-by">{r.by}</span>{" "}
                      <span>{r.summary}</span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {p.changes.map((c) => (
              <article
                key={c.id}
                className={`sv-change${c.decision === "denied" ? " is-denied" : ""}`}
                data-testid="sv-change"
                data-target={c.target}
                data-ref={c.ref}
              >
                <div className="sv-change-head">
                  <span className={`sv-chip sv-chip-${OP[c.op].status}`}>{OP[c.op].label}</span>
                  <h3>{changeTitle(c, nameOf)}</h3>
                  {decided ? (
                    c.decision && <span className={`sv-status sv-status-${c.decision}`}>{c.decision}</span>
                  ) : draft ? null : (
                    <div className="sv-seg" role="group" aria-label={`Decide ${changeTitle(c, nameOf)}`}>
                      <button
                        type="button"
                        aria-pressed={c.decision === "approved"}
                        disabled={busy}
                        onClick={() => void act(() => api.decide(p.id, c.id, c.decision === "approved" ? null : "approved"))}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        aria-pressed={c.decision === "denied"}
                        disabled={busy}
                        onClick={() => void act(() => api.decide(p.id, c.id, c.decision === "denied" ? null : "denied"))}
                      >
                        Deny
                      </button>
                    </div>
                  )}
                </div>
                {c.target === "view" && <ViewChange change={c} views={props.views} theme={props.theme} />}
                {c.target === "doc" && <DocDiff before={c.before as string | null} after={c.after as string | null} />}
                {c.target === "gap" && <GapChange change={c} />}
                {c.target === "pins" && <PinsChange change={c} />}
              </article>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
