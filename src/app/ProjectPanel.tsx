import ChevronRight from "lucide-react/icons/chevron-right";
import Ellipsis from "lucide-react/icons/ellipsis";
import FileText from "lucide-react/icons/file-text";
import FolderPlus from "lucide-react/icons/folder-plus";
import Plus from "lucide-react/icons/plus";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Workflow from "lucide-react/icons/workflow";
import X from "lucide-react/icons/x";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, type ProjectTree, type TreeFolder, type TreeItem } from "./api.js";

type Menu = { kind: "add"; folder: TreeFolder; x: number; y: number } | { kind: "item"; item: TreeItem; fixed: boolean; x: number; y: number };
type Editing = { kind: "item"; key: string; name: string } | { kind: "folder"; id: string | null; name: string };

const keyOf = (i: TreeItem) => `${i.kind}:${i.ref}`;

/**
 * The Project panel: the project's docs and diagrams (Views) in folders (Specs,
 * Docs, Diagrams, Logic, Software, Cloud; people add and rename them). "+" on a
 * folder adds a doc from a doc type's template (PRD, MDD, Gap, plain doc) or a
 * diagram; click an item to open it; its menu renames, moves or deletes it.
 * Deleting asks first and keeps the item in its versions: Deleted lists them,
 * each with Restore.
 */
export function ProjectPanel(props: {
  tree: ProjectTree | null;
  activeView: string | null;
  activeDoc: string | null;
  onOpenDoc: (item: TreeItem) => void;
  onOpenView: (id: string) => void;
  /** Something changed: reload the tree (and the Views). */
  onChanged: () => Promise<void>;
  /** A doc was renamed: its editor, if open, follows. */
  onRenamed?: (item: TreeItem, name: string) => void;
    /** An item was deleted: close it if it is open. */
  onDeleted: (item: TreeItem) => void;
  onError: (msg: string) => void;
  onClose: () => void;
}) {
  const { tree } = props;
  const [menu, setMenu] = useState<Menu | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirm, setConfirm] = useState<TreeItem | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [showDeleted, setShowDeleted] = useState(false);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => (window.removeEventListener("pointerdown", close), window.removeEventListener("keydown", esc));
  }, [menu]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await props.onChanged();
    } catch (e) {
      props.onError((e as Error).message);
    }
  };

  const addDoc = (type: string, folder: string | undefined) =>
    run(async () => {
      const item = await api.newTreeDoc(type, folder);
      await props.onChanged();
      props.onOpenDoc(item);
      setEditing({ kind: "item", key: keyOf(item), name: item.name });
    });
  const addView = (folder: string) =>
    run(async () => {
      const v = await api.newView(folder);
      await props.onChanged();
      props.onOpenView(v.id);
      setEditing({ kind: "item", key: `view:${v.id}`, name: v.name });
    });

  const rename = (item: TreeItem, name: string) =>
    run(async () => {
      if (!name.trim() || name.trim() === item.name) return;
      if (item.kind === "doc") {
        await api.renameDoc(item.ref, name.trim());
        props.onRenamed?.(item, name.trim());
      }
      else await api.save({ ...(await api.get(item.ref)), name: name.trim() });
    });
  const saveFolder = (id: string | null, name: string) =>
    run(async () => {
      if (!tree || !name.trim()) return;
      const folders: { id?: string; name: string }[] = id
        ? tree.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f))
        : [...tree.folders, { name: name.trim() }];
      await api.saveFolders(folders);
    });
  const remove = (item: TreeItem) =>
    run(async () => {
      if (item.kind === "doc") await api.deleteDoc(item.ref);
      else await api.deleteView(item.ref);
      props.onDeleted(item);
    });

  const open = (item: TreeItem) => (item.kind === "doc" ? props.onOpenDoc(item) : props.onOpenView(item.ref));
  const isActive = (item: TreeItem) => (item.kind === "doc" ? props.activeDoc === item.ref : props.activeView === item.ref);

  const nameInput = (value: string, done: (v: string | null) => void, label: string) => <NameInput value={value} label={label} onDone={done} />;

  return (
    <aside className="sv-project" aria-label="Project" data-testid="sv-project">
      <div className="sv-props-head">
        <h2>Project</h2>
        <button
          type="button"
          className="sv-icon-btn"
          aria-label="New folder"
          title="New folder"
          data-testid="sv-folder-new"
          onClick={() => setEditing({ kind: "folder", id: null, name: "" })}
        >
          <FolderPlus size={16} aria-hidden />
        </button>
        <button type="button" className="sv-icon-btn" aria-label="Close the Project panel" onClick={props.onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      {tree?.folders.map((f: TreeFolder) => {
        const items = tree.items.filter((i) => i.folder === f.id);
        const isClosed = closed.has(f.id);
        return (
          <section key={f.id} className="sv-tree-folder" data-testid="sv-tree-folder" data-folder={f.id}>
            <div className="sv-tree-folder-head">
              <button
                type="button"
                className={`sv-tree-twist${isClosed ? "" : " is-open"}`}
                aria-label={isClosed ? `Open ${f.name}` : `Close ${f.name}`}
                aria-expanded={!isClosed}
                onClick={() => setClosed((s) => (s.has(f.id) ? new Set([...s].filter((x) => x !== f.id)) : new Set([...s, f.id])))}
              >
                <ChevronRight size={14} aria-hidden />
              </button>
              {editing?.kind === "folder" && editing.id === f.id ? (
                nameInput(f.name, (v) => (setEditing(null), v !== null && void saveFolder(f.id, v)), "Folder name")
              ) : (
                <h3
                  onDoubleClick={() => !f.fixed && setEditing({ kind: "folder", id: f.id, name: f.name })}
                  title={f.fixed ? undefined : "Double-click to rename"}
                >
                  {f.name}
                </h3>
              )}
              <span className="sv-count-muted">{items.length || ""}</span>
              {f.id !== "openspec-specs" && (
                <button
                  type="button"
                  className="sv-icon-btn sv-tree-add"
                  aria-label={`Add to ${f.name}`}
                  title="Add a doc or a diagram"
                  data-testid="sv-tree-add"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ kind: "add", folder: f, x: r.right - 180, y: r.bottom + 2 });
                  }}
                >
                  <Plus size={15} aria-hidden />
                </button>
              )}
            </div>
            {!isClosed && (
              <ul className="sv-tree-items">
                {items.map((i, n) => (
                  <Fragment key={keyOf(i)}>
                    {i.group && i.group !== items[n - 1]?.group && (
                      <li className="sv-tree-group" data-testid="sv-tree-group">
                        {i.group}
                      </li>
                    )}
                    <li
                      className={`sv-tree-item${i.group ? " is-grouped" : ""}${isActive(i) ? " is-active" : ""}`}
                      data-testid="sv-tree-item"
                      data-kind={i.kind}
                      data-ref={i.ref}
                    >
                      {editing?.kind === "item" && editing.key === keyOf(i) ? (
                        nameInput(i.name, (v) => (setEditing(null), v !== null && void rename(i, v)), "Name")
                      ) : (
                        <button
                          type="button"
                          className="sv-tree-open"
                          onClick={() => open(i)}
                          onDoubleClick={() => !f.fixed && setEditing({ kind: "item", key: keyOf(i), name: i.name })}
                          title={i.kind === "doc" ? i.ref : i.name}
                        >
                          {i.kind === "doc" ? <FileText size={14} aria-hidden /> : <Workflow size={14} aria-hidden />}
                          <span>{i.name}</span>
                          {i.doc_type && <span className="sv-tree-type">{tree.doc_types.find((t) => t.id === i.doc_type)?.name ?? i.doc_type}</span>}
                        </button>
                      )}
                      <button
                        type="button"
                        className="sv-icon-btn sv-tree-more"
                        aria-label={`More for ${i.name}`}
                        data-testid="sv-tree-more"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          setMenu({ kind: "item", item: i, fixed: !!f.fixed, x: r.right - 180, y: r.bottom + 2 });
                        }}
                      >
                        <Ellipsis size={15} aria-hidden />
                      </button>
                    </li>
                  </Fragment>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {editing?.kind === "folder" && editing.id === null && (
        <div className="sv-tree-folder-head sv-tree-new-folder">
          {nameInput("", (v) => (setEditing(null), v !== null && void saveFolder(null, v)), "New folder name")}
        </div>
      )}
      {tree && tree.deleted.length > 0 && (
        <section className="sv-tree-folder sv-tree-deleted" data-testid="sv-tree-deleted">
          <div className="sv-tree-folder-head">
            <button
              type="button"
              className={`sv-tree-twist${showDeleted ? " is-open" : ""}`}
              aria-expanded={showDeleted}
              aria-label="Deleted"
              onClick={() => setShowDeleted((s) => !s)}
            >
              <ChevronRight size={14} aria-hidden />
            </button>
            <h3>Deleted</h3>
            <span className="sv-count-muted">{tree.deleted.length}</span>
          </div>
          {showDeleted && (
            <ul className="sv-tree-items">
              {tree.deleted.map((i) => (
                <li key={keyOf(i)} className="sv-tree-item is-deleted" data-testid="sv-tree-deleted-item" data-ref={i.ref}>
                  <span className="sv-tree-open">
                    {i.kind === "doc" ? <FileText size={14} aria-hidden /> : <Workflow size={14} aria-hidden />}
                    <span>{i.name}</span>
                  </span>
                  <button
                    type="button"
                    className="sv-icon-btn"
                    aria-label={`Restore ${i.name}`}
                    title="Restore"
                    onClick={() => void run(() => api.restore(i.kind, i.ref))}
                  >
                    <RotateCcw size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {menu && (
        <ul
          className="sv-menu"
          role="menu"
          style={{ left: Math.max(8, menu.x), top: menu.y }}
          data-testid="sv-tree-menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {menu.kind === "add" && (
            <>
              {tree?.doc_types.map((t) => (
                <li
                  key={t.id}
                  role="menuitem"
                  tabIndex={-1}
                  className="sv-menu-item"
                  title={t.description}
                  onClick={() => (setMenu(null), void addDoc(t.id, menu.folder.fixed ? undefined : menu.folder.id))}
                >
                  New {t.name}
                </li>
              ))}
              {!menu.folder.fixed && (
                <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), void addView(menu.folder.id))}>
                  New diagram
                </li>
              )}
            </>
          )}
          {menu.kind === "item" && (
            <>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), open(menu.item))}>
                Open
              </li>
              {!menu.fixed && (
                <li
                  role="menuitem"
                  tabIndex={-1}
                  className="sv-menu-item"
                  onClick={() => (setMenu(null), setEditing({ kind: "item", key: keyOf(menu.item), name: menu.item.name }))}
                >
                  Rename
                </li>
              )}
              {tree?.folders
                .filter((f) => !menu.fixed && !f.fixed && f.id !== menu.item.folder)
                .map((f) => (
                  <li
                    key={f.id}
                    role="menuitem"
                    tabIndex={-1}
                    className="sv-menu-item"
                    onClick={() => (setMenu(null), void run(() => api.place(menu.item.kind, menu.item.ref, f.id)))}
                  >
                    Move to {f.name}
                  </li>
                ))}
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setConfirm(menu.item))}>
                Delete
              </li>
            </>
          )}
        </ul>
      )}

      {confirm && (
        <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && setConfirm(null)}>
          <div className="sv-picker sv-dialog" role="dialog" aria-label={`Delete ${confirm.name}?`} onKeyDown={(e) => e.key === "Escape" && setConfirm(null)}>
            <div className="sv-picker-title">Delete {confirm.name}?</div>
            <div className="sv-dialog-body">
              <p className="sv-muted">It stays in its versions: restore it from Deleted at the bottom of the Project panel.</p>
            </div>
            <div className="sv-dialog-actions">
              <button type="button" className="sv-btn" onClick={() => setConfirm(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className="sv-btn sv-btn-danger" data-testid="sv-confirm-delete" onClick={() => (setConfirm(null), void remove(confirm))}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

/** An inline name field: Enter or leaving it saves, Escape cancels (null). */
function NameInput(props: { value: string; label: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(props.value);
  const done = useRef(false);
  const finish = (out: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(out);
  };
  return (
    <input
      className="sv-tree-input"
      aria-label={props.label}
      value={v}
      maxLength={80}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v.trim() ? v : null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(v.trim() ? v : null);
        if (e.key === "Escape") finish(null);
        e.stopPropagation();
      }}
    />
  );
}
