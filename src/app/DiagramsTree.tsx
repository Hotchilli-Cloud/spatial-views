import ChevronRight from "lucide-react/icons/chevron-right";
import Ellipsis from "lucide-react/icons/ellipsis";
import Plus from "lucide-react/icons/plus";
import Workflow from "lucide-react/icons/workflow";
import X from "lucide-react/icons/x";
import { useEffect, useMemo, useState } from "react";
import { api, type ProjectTree, type TreeItem } from "./api.js";
import { Deleted } from "./DocsTree.js";
import { diagramTree, type DiagramRow } from "./diagram-tree.js";
import { ConfirmDelete, menuAt, NameInput, useDismiss } from "./TreeParts.js";

type Menu = { item: TreeItem; x: number; y: number };

/**
 * The Diagrams panel: every View in the project as a tree (System Overview,
 * its Sub Views by link, and the rest under Other). Click one to open it; the
 * open one is highlighted. "+" adds a Diagram; a row's menu renames or deletes
 * it. Deleting asks first and keeps the View in its versions: Deleted lists
 * them, each with Restore.
 */
export function DiagramsTree(props: {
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
  const [confirm, setConfirm] = useState<TreeItem | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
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
  const remove = (item: TreeItem) =>
    run(async () => {
      await api.deleteView(item.ref);
      props.onDeleted(item);
    });

  // A row is hidden when any row above it on its path is closed.
  const shown = (rows: DiagramRow[]) => rows.filter((r) => ![...closed].some((k) => r.key.startsWith(`${k}/`)));
  const toggle = (key: string) => setClosed((s) => (s.has(key) ? new Set([...s].filter((x) => x !== key)) : new Set([...s, key])));

  const row = (r: DiagramRow) => {
    const i = r.item;
    const isClosed = closed.has(r.key);
    return (
      <li
        key={r.key}
        className={`sv-tree-item${props.activeView === i.ref ? " is-active" : ""}`}
        style={{ paddingLeft: r.depth * 14 }}
        data-testid="sv-diagram"
        data-ref={i.ref}
        data-depth={r.depth}
        aria-current={props.activeView === i.ref ? "page" : undefined}
      >
        {r.children > 0 ? (
          <button
            type="button"
            className={`sv-tree-twist${isClosed ? "" : " is-open"}`}
            aria-label={isClosed ? `Open ${i.name}` : `Close ${i.name}`}
            aria-expanded={!isClosed}
            onClick={() => toggle(r.key)}
          >
            <ChevronRight size={14} aria-hidden />
          </button>
        ) : (
          <span className="sv-tree-twist-gap" aria-hidden />
        )}
        {editing === i.ref ? (
          <NameInput value={i.name} label="Name" onDone={(v) => (setEditing(null), v !== null && void rename(i, v))} />
        ) : (
          <button type="button" className="sv-tree-open" onClick={() => props.onOpenView(i.ref)} onDoubleClick={() => setEditing(i.ref)} title={i.name}>
            <Workflow size={14} aria-hidden />
            <span>{i.name}</span>
          </button>
        )}
        <button
          type="button"
          className="sv-icon-btn sv-tree-more"
          aria-label={`More for ${i.name}`}
          data-testid="sv-tree-more"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu({ item: i, ...menuAt(e.currentTarget) })}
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
      <ul className="sv-tree-items sv-diagram-tree" data-testid="sv-diagram-main">
        {shown(main).map(row)}
      </ul>
      {other.length > 0 && (
        <section className="sv-tree-folder" data-testid="sv-diagram-other">
          <div className="sv-tree-folder-head">
            <button
              type="button"
              className={`sv-tree-twist${closed.has("#other") ? "" : " is-open"}`}
              aria-label={closed.has("#other") ? "Open Other" : "Close Other"}
              aria-expanded={!closed.has("#other")}
              onClick={() => toggle("#other")}
            >
              <ChevronRight size={14} aria-hidden />
            </button>
            <h3>Other</h3>
            <span className="sv-count-muted">{new Set(other.map((r) => r.item.ref)).size}</span>
          </div>
          {!closed.has("#other") && <ul className="sv-tree-items sv-diagram-tree">{shown(other).map(row)}</ul>}
        </section>
      )}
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
          <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), props.onOpenView(menu.item.ref))}>
            Open
          </li>
          <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setEditing(menu.item.ref))}>
            Rename
          </li>
          <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setConfirm(menu.item))}>
            Delete
          </li>
        </ul>
      )}

      {confirm && <ConfirmDelete name={confirm.name} onCancel={() => setConfirm(null)} onDelete={() => (setConfirm(null), void remove(confirm))} />}
    </aside>
  );
}
