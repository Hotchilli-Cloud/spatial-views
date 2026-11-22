import ChevronRight from "lucide-react/icons/chevron-right";
import Ellipsis from "lucide-react/icons/ellipsis";
import Plus from "lucide-react/icons/plus";
import Workflow from "lucide-react/icons/workflow";
import X from "lucide-react/icons/x";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectTree, type TreeItem } from "./api.js";
import { Deleted } from "./DocsTree.js";
import { diagramTree, type DiagramRow } from "./diagram-tree.js";
import { ConfirmDelete, flip, focusRow, menuAt, menuAtPointer, NameInput, useDismiss, useStoredSet, useTreeKeys } from "./TreeParts.js";

type Menu = { kind: "item"; item: TreeItem; key: string; x: number; y: number } | { kind: "other"; x: number; y: number };
/** A Diagram waiting on "Delete 'API'?", with what goes with it. */
type Confirm = { item: TreeItem; notes: string[] };

/** The Other row's key (a View id never starts with #). */
const OTHER = "#other";

/**
 * The Diagrams panel: every View in the project as a tree (System Overview,
 * its Sub Views by link, and the rest under Other). Click one to open it; the
 * open one is highlighted. "+" (at the top, or on Other) adds a Diagram; a row's
 * menu or right-click opens, renames or deletes it. Deleting asks first, naming
 * the modules that link to it (the links go), and keeps the View in its versions: Deleted lists
 * them, each with Restore. What is open or closed is kept per project; the
 * open View's branch opens to show it. Keyboard: arrows, Enter opens, F2 renames.
 */
export function DiagramsTree(props: {
  /** The project's slug: the open and closed rows are kept per project. */
  project: string;
  tree: ProjectTree | null;
  activeView: string | null;
  onOpenView: (id: string) => void;
  /** Something changed: reload the tree and the Views. */
  onChanged: () => Promise<void>;
  /** A View was deleted: leave it if it is open. */
  onDeleted: (item: TreeItem) => void;
  onError: (msg: string) => void;
  onClose: () => void;
}) {
  const [home, setHome] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [closed, setClosed] = useStoredSet(`sv.tree.diagrams.${props.project}`);
  const root = useRef<HTMLDivElement>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  useDismiss(!!menu, () => setMenu(null));

  // The System Overview may move (root_view_id): ask again whenever the tree does.
  useEffect(() => {
    let live = true;
    void api.home().then(
      (h) => live && setHome(h.view_id),
      () => undefined,
    );
    return () => void (live = false);
  }, [props.tree]);

  const views = useMemo(() => props.tree?.items.filter((i) => i.kind === "view") ?? [], [props.tree]);
  const { main, other } = useMemo(() => diagramTree(views, home), [views, home]);
  const deleted = props.tree?.deleted.filter((i) => i.kind === "view") ?? [];

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await props.onChanged();
    } catch (e) {
      props.onError((e as Error).message);
    }
  };
  const add = () =>
    run(async () => {
      const v = await api.newView("diagrams");
      await props.onChanged();
      props.onOpenView(v.id);
      setEditing(v.id);
    });
  const rename = (item: TreeItem, name: string) =>
    run(async () => {
      if (!name.trim() || name.trim() === item.name) return;
      await api.save({ ...(await api.get(item.ref)), name: name.trim() });
    });
  /** Ask first, naming each module that links to it: those links go with it. */
  const askDelete = (item: TreeItem) =>
    run(async () => {
      const from = views.filter((v) => v.ref !== item.ref && v.links?.includes(item.ref));
      const notes: string[] = [];
      for (const f of from)
        for (const m of (await api.get(f.ref)).modules) if (m.linked_view_id === item.ref) notes.push(`Linked from ${f.name} › ${m.name}; the link will be removed.`);
      setConfirm({ item, notes });
    });
  const remove = (item: TreeItem) =>
    run(async () => {
      await api.deleteView(item.ref);
      props.onDeleted(item);
    });

  // A row is hidden when any row above it on its path is closed.
  const shown = (rows: DiagramRow[]) => rows.filter((r) => ![...closed].some((k) => r.key.startsWith(`${k}/`)));
  const toggle = (key: string, open?: boolean) => setClosed((s) => flip(s, key, open));
  const parentOf = (r: DiagramRow, inOther: boolean) => (r.depth > 0 ? r.key.slice(0, r.key.lastIndexOf("/")) : inOther ? OTHER : undefined);

  // The open View's branch opens to show it: once each time another View opens (or first appears in the tree).
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    const id = props.activeView;
    if (!id || revealed.current === id) return;
    const at = [...main, ...other].filter((r) => r.item.ref === id);
    if (!at.length) return;
    revealed.current = id;
    const inOther = !main.some((r) => r.item.ref === id);
    setClosed((s) => {
      const keep = [...s].filter((k) => !at.some((r) => r.key.startsWith(`${k}/`)) && !(inOther && k === OTHER));
      return keep.length === s.size ? s : new Set(keep);
    });
    requestAnimationFrame(() => root.current?.querySelector(`[data-tree-row][aria-current]`)?.scrollIntoView?.({ block: "nearest" }));
  }, [props.activeView, main, other, setClosed]);

  const byKey = (key: string) => [...main, ...other].find((r) => r.key === key);
  const onKeyDown = useTreeKeys({
    toggle: (key, open) => toggle(key, open),
    open: (key) => {
      if (key === OTHER) return toggle(OTHER);
      const r = byKey(key);
      if (r) props.onOpenView(r.item.ref);
    },
    rename: (key) => {
      const r = byKey(key);
      if (r) setEditing(r.key);
    },
  });

  const row = (inOther: boolean) => (r: DiagramRow) => {
    const i = r.item;
    const isClosed = closed.has(r.key);
    const active = props.activeView === i.ref;
    return (
      <li
        key={r.key}
        className={`sv-tree-item${active ? " is-active" : ""}`}
        style={{ paddingLeft: r.depth * 14 }}
        data-testid="sv-diagram"
        data-ref={i.ref}
        data-depth={r.depth}
        data-tree-row=""
        data-key={r.key}
        data-parent={parentOf(r, inOther)}
        role="treeitem"
        tabIndex={-1}
        aria-level={r.depth + 1}
        aria-selected={active}
        aria-expanded={r.children > 0 ? !isClosed : undefined}
        aria-current={active ? "page" : undefined}
        onContextMenu={(e) => setMenu({ kind: "item", item: i, key: r.key, ...menuAtPointer(e) })}
      >
        {r.children > 0 ? (
          <button
            type="button"
            className={`sv-tree-twist${isClosed ? "" : " is-open"}`}
            aria-label={isClosed ? `Open ${i.name}` : `Close ${i.name}`}
            aria-expanded={!isClosed}
            tabIndex={-1}
            onClick={() => toggle(r.key)}
          >
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : (
          <span className="sv-tree-twist-gap" aria-hidden />
        )}
        {editing === r.key || editing === i.ref ? (
          <NameInput value={i.name} label="Name" onDone={(v) => (setEditing(null), focusRow(root.current, r.key), v !== null && void rename(i, v))} />
        ) : (
          <button
            type="button"
            className="sv-tree-open"
            tabIndex={-1}
            onClick={() => props.onOpenView(i.ref)}
            onDoubleClick={() => setEditing(r.key)}
            title={i.name}
          >
            <Workflow size={14} aria-hidden />
            <span>{i.name}</span>
          </button>
        )}
        <button
          type="button"
          className="sv-icon-btn sv-tree-more"
          aria-label={`More for ${i.name}`}
          data-testid="sv-tree-more"
          tabIndex={-1}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu({ kind: "item", item: i, key: r.key, ...menuAt(e.currentTarget) })}
        >
          <Ellipsis size={15} aria-hidden />
        </button>
      </li>
    );
  };

  return (
    <aside className="sv-project" aria-label="Diagrams" data-testid="sv-diagrams">
      <div className="sv-props-head">
        <h2>Diagrams</h2>
        <button type="button" className="sv-icon-btn" aria-label="New diagram" title="New diagram" data-testid="sv-diagram-new" onClick={() => void add()}>
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" className="sv-icon-btn" aria-label="Close the Diagrams panel" onClick={props.onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div
        ref={root}
        className="sv-tree-root"
        role="tree"
        aria-label="Diagrams"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={(e) => e.target === e.currentTarget && (e.currentTarget.querySelector<HTMLElement>("[data-tree-row][aria-current]") ?? e.currentTarget.querySelector<HTMLElement>("[data-tree-row]"))?.focus()}
      >
        <ul className="sv-tree-items sv-diagram-tree" role="group" data-testid="sv-diagram-main">
          {shown(main).map(row(false))}
        </ul>
        {other.length > 0 && (
          <section className="sv-tree-folder" data-testid="sv-diagram-other">
            <div
              className="sv-tree-folder-head"
              data-tree-row=""
              data-key={OTHER}
              role="treeitem"
              tabIndex={-1}
              aria-level={1}
              aria-expanded={!closed.has(OTHER)}
              onContextMenu={(e) => setMenu({ kind: "other", ...menuAtPointer(e) })}
            >
              <button
                type="button"
                className={`sv-tree-twist${closed.has(OTHER) ? "" : " is-open"}`}
                aria-label={closed.has(OTHER) ? "Open Other" : "Close Other"}
                aria-expanded={!closed.has(OTHER)}
                tabIndex={-1}
                onClick={() => toggle(OTHER)}
              >
                <ChevronRight size={14} aria-hidden />
              </button>
              <h3 title="Other">Other</h3>
              <span className="sv-count-muted">{new Set(other.map((r) => r.item.ref)).size}</span>
              <button
                type="button"
                className="sv-icon-btn sv-tree-add"
                aria-label="Add to Other"
                title="New diagram"
                data-testid="sv-tree-add"
                tabIndex={-1}
                onClick={() => void add()}
              >
                <Plus size={15} aria-hidden />
              </button>
            </div>
            {!closed.has(OTHER) && (
              <ul className="sv-tree-items sv-diagram-tree" role="group">
                {shown(other).map(row(true))}
              </ul>
            )}
          </section>
        )}
      </div>
      {deleted.length > 0 && (
        <Deleted
          items={deleted}
          open={showDeleted}
          onToggle={() => setShowDeleted((s) => !s)}
          onRestore={(i) => void run(() => api.restore("view", i.ref))}
          icon={<Workflow size={14} aria-hidden />}
        />
      )}

      {menu && (
        <ul
          className="sv-menu"
          role="menu"
          style={{ left: Math.max(8, menu.x), top: menu.y }}
          data-testid="sv-tree-menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {menu.kind === "other" ? (
            <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), void add())}>
              New diagram
            </li>
          ) : (
            <>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), props.onOpenView(menu.item.ref))}>
                Open
              </li>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setEditing(menu.key))}>
                Rename
              </li>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), void askDelete(menu.item))}>
                Delete
              </li>
            </>
          )}
        </ul>
      )}

      {confirm && (
        <ConfirmDelete name={confirm.item.name} notes={confirm.notes} onCancel={() => setConfirm(null)} onDelete={() => (setConfirm(null), void remove(confirm.item))} />
      )}
    </aside>
  );
}
