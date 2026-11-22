import { useCallback, useEffect, useState } from "react";
import type { Gap, Module, Pin, View } from "../core/schema.js";
import { api, type ChangeDoc, type ChangeEntry, type DocFile, type DocsIndex } from "./api.js";
import { Markdown, splitDeltas } from "./Markdown.js";

export type PanelState =
  | { kind: "gaps" }
  | { kind: "docs" }
  | { kind: "sources" }
  | { kind: "settings" }
  | { kind: "versions" }
  | { kind: "doc"; path: string }
  | { kind: "change"; id: string }
  | { kind: "module"; moduleId: string };

const NO_MILESTONE = "No milestone";

export const isSpecPath = (p: string) => p.startsWith("openspec/");
const changeIdOf = (p: string) => /^openspec\/changes\/(?:archive\/\d{4}-\d{2}-\d{2}-)?([^/]+)\/?$/.exec(p)?.[1];

/** Group Gaps by milestone, in name order, with "No milestone" last. */
export function byMilestone(gaps: readonly Gap[]): [string, Gap[]][] {
  const groups = new Map<string, Gap[]>();
  for (const g of gaps) {
    const k = g.milestone || NO_MILESTONE;
    groups.set(k, [...(groups.get(k) ?? []), g]);
  }
  return [...groups].sort(([a], [b]) =>
    a === NO_MILESTONE ? 1 : b === NO_MILESTONE ? -1 : a.localeCompare(b, undefined, { numeric: true }),
  );
}

/** What is pinned to one module, its Gaps, and its history (archived changes). */
export interface ModuleInfo {
  module: Module;
  specs: string[];
  docs: string[];
  gaps: Gap[];
  history: { id: string; title?: string; archived_on?: string }[];
}

export function moduleInfo(
  view: View,
  mod: Module,
  pins: readonly Pin[],
  gaps: readonly Gap[],
  changes: readonly ChangeEntry[],
): ModuleInfo {
  const features = new Set((view.features ?? []).filter((f) => f.module_ids.includes(mod.id)).map((f) => f.id));
  const paths = [
    ...new Set(
      pins
        .filter(
          (p) =>
            (p.kind === "module" && p.view_id === view.id && p.module_id === mod.id) ||
            (p.kind === "feature" && p.view_id === view.id && features.has(p.feature_id)),
        )
        .map((p) => p.path),
    ),
  ];
  const mine = gaps.filter((g) => g.view_id === view.id && g.module_ids.includes(mod.id));
  const archived = new Map(changes.filter((c) => c.archived).map((c) => [c.id, c]));
  const history = new Map<string, ModuleInfo["history"][number]>();
  for (const g of mine) {
    const c = g.openspec_change ? archived.get(g.openspec_change) : undefined;
    if (c) history.set(c.id, { id: c.id, title: g.title, ...(c.archived_on ? { archived_on: c.archived_on } : {}) });
  }
  for (const p of paths) {
    const id = changeIdOf(p);
    const c = id ? archived.get(id) : undefined;
    if (c && !history.has(c.id)) history.set(c.id, { id: c.id, ...(c.archived_on ? { archived_on: c.archived_on } : {}) });
  }
  return {
    module: mod,
    specs: paths.filter(isSpecPath).filter((p) => !(changeIdOf(p) && archived.has(changeIdOf(p)!))),
    docs: paths.filter((p) => !isSpecPath(p)),
    gaps: mine.filter((g) => g.state === "open" || g.state === "building"),
    history: [...history.values()].sort((a, b) => (b.archived_on ?? "").localeCompare(a.archived_on ?? "")),
  };
}

function StateChip({ state }: { state: string }) {
  return <span className={`sv-chip sv-chip-${state}`}>{state}</span>;
}

function Row(props: { label: string; meta?: React.ReactNode; onClick: () => void; testid?: string; active?: boolean }) {
  return (
    <li>
      <button
        type="button"
        className={`sv-row${props.active ? " is-active" : ""}`}
        onClick={props.onClick}
        data-testid={props.testid}
      >
        <span className="sv-row-label">{props.label}</span>
        {props.meta && <span className="sv-muted">{props.meta}</span>}
      </button>
    </li>
  );
}

function Section(props: { title: string; children: React.ReactNode; empty?: string; count?: number }) {
  return (
    <section className="sv-section">
      <h3>{props.title}</h3>
      {props.count === 0 && props.empty ? <p className="sv-muted sv-empty-note">{props.empty}</p> : <ul>{props.children}</ul>}
    </section>
  );
}

export function GapsPanel(props: {
  gaps: Gap[];
  view: View | null;
  nameOf: (viewId: string) => string;
  activeGap: string | null;
  onGap: (g: Gap) => void;
  onFeature: (moduleIds: string[]) => void;
}) {
  const groups = byMilestone(props.gaps.filter((g) => g.state !== "cancelled"));
  const features = props.view?.features ?? [];
  return (
    <div data-testid="sv-gaps-panel">
      {groups.length === 0 && <p className="sv-muted sv-empty-note">No Gaps.</p>}
      {groups.map(([milestone, gaps]) => (
        <Section key={milestone} title={milestone}>
          {gaps.map((g) => (
            <Row
              key={g.id}
              label={g.title}
              testid="sv-gap-row"
              active={props.activeGap === g.id}
              meta={
                <>
                  {g.view_id !== props.view?.id && <span>{props.nameOf(g.view_id)} · </span>}
                  <StateChip state={g.state} />
                </>
              }
              onClick={() => props.onGap(g)}
            />
          ))}
        </Section>
      ))}
      {features.length > 0 && (
        <Section title="Features on this view">
          {features.map((f) => (
            <Row key={f.id} label={f.name} meta={`${f.module_ids.length} modules`} onClick={() => props.onFeature(f.module_ids)} />
          ))}
        </Section>
      )}
    </div>
  );
}

export function DocsPanel(props: {
  index: DocsIndex | null;
  onOpen: (p: PanelState) => void;
  onImport: (path: string) => Promise<void>;
}) {
  const [path, setPath] = useState("");
  const { index } = props;
  const active = index?.openspec?.changes.filter((c) => !c.archived) ?? [];
  const archived = index?.openspec?.changes.filter((c) => c.archived) ?? [];
  return (
    <div data-testid="sv-docs-panel">
      <form
        className="sv-import"
        onSubmit={(e) => {
          e.preventDefault();
          if (path.trim()) void props.onImport(path.trim()).then(() => setPath(""));
        }}
      >
        <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="Import a folder, e.g. docs/" aria-label="Folder to import" />
        <button type="submit">Import</button>
      </form>
      {index?.openspec && (
        <>
          <Section title="OpenSpec specs" count={index.openspec.specs.length} empty="No specs yet.">
            {index.openspec.specs.map((s) => (
              <Row key={s.path} label={s.capability} onClick={() => props.onOpen({ kind: "doc", path: s.path })} />
            ))}
          </Section>
          <Section title="OpenSpec changes" count={active.length} empty="No open changes.">
            {active.map((c) => (
              <Row
                key={c.path}
                label={c.id}
                meta={c.progress.total ? `${c.progress.done}/${c.progress.total} tasks` : undefined}
                onClick={() => props.onOpen({ kind: "change", id: c.id })}
              />
            ))}
          </Section>
          {archived.length > 0 && (
            <Section title="Archived changes">
              {archived.map((c) => (
                <Row key={c.path} label={c.id} meta={c.archived_on} onClick={() => props.onOpen({ kind: "change", id: c.id })} />
              ))}
            </Section>
          )}
        </>
      )}
      {index?.docs
        .filter((d) => d.source !== "openspec")
        .map((d) => (
          <Section key={d.source} title={`${d.source}/`} count={d.files.length} empty="No .md files.">
            {d.files.map((f) => (
              <Row key={f} label={f.slice(d.source.length + 1)} onClick={() => props.onOpen({ kind: "doc", path: f })} />
            ))}
          </Section>
        ))}
      {index && index.sources.length === 0 && <p className="sv-muted sv-empty-note">No docs/ or openspec/ folder.</p>}
    </div>
  );
}

export function DocView(props: { path: string; onDraft: (path: string, index: number) => void }) {
  const [doc, setDoc] = useState<DocFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { path, onDraft } = props;
  useEffect(() => {
    setDoc(null);
    setError(null);
    api.doc(path).then(setDoc, (e: Error) => setError(e.message));
  }, [path]);
  const actions = useCallback(
    (i: number) => {
      if (!doc?.mermaid.find((b) => b.index === i)?.flowchart) return null;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sv-btn sv-draft-btn";
      b.textContent = "Make draft View";
      b.onclick = () => onDraft(doc.path, i);
      return b;
    },
    [doc, onDraft],
  );
  if (error) return <p className="sv-muted sv-empty-note">{error}</p>;
  if (!doc) return null;
  return (
    <article data-testid="sv-doc">
      <div className="sv-path">{doc.path}</div>
      <Markdown text={doc.text} actions={actions} />
    </article>
  );
}

export function ChangeView(props: { id: string }) {
  const [c, setC] = useState<ChangeDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setC(null);
    api.change(props.id).then(setC, (e: Error) => setError(e.message));
  }, [props.id]);
  if (error) return <p className="sv-muted sv-empty-note">{error}</p>;
  if (!c) return null;
  return (
    <article data-testid="sv-change">
      <div className="sv-path">
        {c.path} {c.archived && <span className="sv-chip sv-chip-done">archived {c.archived_on}</span>}
      </div>
      {c.proposal && <Markdown text={c.proposal} />}
      {c.tasks && (
        <>
          <h3 className="sv-sub">
            Tasks <span className="sv-muted">{c.progress.done}/{c.progress.total}</span>
          </h3>
          <Markdown text={c.tasks} />
        </>
      )}
      {c.design && (
        <>
          <h3 className="sv-sub">Design</h3>
          <Markdown text={c.design} />
        </>
      )}
      {c.deltas.map((d) => (
        <section key={d.path} className="sv-delta-spec">
          <h3 className="sv-sub">Spec delta: {d.capability}</h3>
          {splitDeltas(d.text).map((part, i) => (
            <div
              key={i}
              className={part.op ? `sv-delta sv-delta-${part.op.toLowerCase()}` : undefined}
              data-testid={part.op ? `sv-delta-${part.op.toLowerCase()}` : undefined}
            >
              <Markdown text={part.text} />
            </div>
          ))}
        </section>
      ))}
    </article>
  );
}

export function ModulePanel(props: { info: ModuleInfo; onOpen: (p: PanelState) => void; onGap: (g: Gap) => void; showGaps?: boolean }) {
  const { info } = props;
  const openPath = (p: string) => {
    const id = changeIdOf(p);
    props.onOpen(id ? { kind: "change", id } : { kind: "doc", path: p });
  };
  return (
    <div data-testid="sv-module-panel">
      <Section title="Specs" count={info.specs.length} empty="No specs pinned.">
        {info.specs.map((p) => (
          <Row key={p} label={p.replace(/^openspec\//, "")} onClick={() => openPath(p)} />
        ))}
      </Section>
      <Section title="Docs" count={info.docs.length} empty="No docs pinned.">
        {info.docs.map((p) => (
          <Row key={p} label={p} onClick={() => openPath(p)} />
        ))}
      </Section>
      {props.showGaps !== false && (
        <Section title="Open Gaps" count={info.gaps.length} empty="No open Gaps.">
          {info.gaps.map((g) => (
            <Row key={g.id} label={g.title} meta={<StateChip state={g.state} />} onClick={() => props.onGap(g)} />
          ))}
        </Section>
      )}
      {info.history.length > 0 && (
        <Section title="History">
          {info.history.map((h) => (
            <Row
              key={h.id}
              testid="sv-history-row"
              label={h.title ?? h.id}
              meta={h.archived_on}
              onClick={() => props.onOpen({ kind: "change", id: h.id })}
            />
          ))}
        </Section>
      )}
    </div>
  );
}
