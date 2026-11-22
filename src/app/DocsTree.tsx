import ChevronRight from "lucide-react/icons/chevron-right";
import Ellipsis from "lucide-react/icons/ellipsis";
import FileText from "lucide-react/icons/file-text";
import FolderPlus from "lucide-react/icons/folder-plus";
import Plus from "lucide-react/icons/plus";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Search from "lucide-react/icons/search";
import X from "lucide-react/icons/x";
import { Fragment, useState, type ReactNode } from "react";
import { api, type ProjectTree, type TreeFolder, type TreeItem } from "./api.js";
import { ConfirmDelete, menuAt, NameInput, useDismiss } from "./TreeParts.js";

type Menu = { kind: "add"; folder: TreeFolder; x: number; y: number } | { kind: "item"; item: TreeItem; fixed: boolean; x: number; y: number };
type Editing = { kind: "item"; ref: string } | { kind: "folder"; id: string | null };

/** Diagrams have their own panel: the Docs panel leaves their folder out. */
const DIAGRAMS = "diagrams";

/** Does a doc match the search (its name, its change or its path)? */
const matches = (i: TreeItem, q: string) => !q || [i.name, i.group ?? "", i.ref].some((s) => s.toLowerCase().includes(q));

/**
 * The Docs panel: every doc in the project, by folder (Specs, Docs, Logic,
 * Software, Cloud and the project's own), in the project's spec format
 * (Spatial Views Spec: PRD, MDD and Gap; OpenSpec: Specs and Changes). A
 * search box at the top; "+" on a folder adds a doc from a doc type's
 * template; click a doc to open it beside the canvas; its menu renames, moves
 * or deletes it. Deleting asks first and keeps the doc in its versions:
 * Deleted lists them, each with Restore.
 */
export function DocsTree(props: {
  tree: ProjectTree | null;
  activeDoc: string | null;
  onOpenDoc: (item: TreeItem) => void;
  /** Something changed: reload the tree. */
  onChanged: () => Promise<void>;
  /** A doc was renamed: its editor, if open, follows. */
  onRenamed?: (item: TreeItem, name: string) => void;
  /** A doc was deleted: close it if it is open. */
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
  const [query, setQuery] = useState("");
  useDismiss(!!menu, () => setMenu(null));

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
      const item = await api.newDoc(type, folder);
      await props.onChanged();
      props.onOpenDoc(item);
      setQuery("");
      setEditing({ kind: "item", ref: item.ref });
    });
  const rename = (item: TreeItem, name: string) =>
    run(async () => {
      if (!name.trim() || name.trim() === item.name) return;
      await api.renameDoc(item.ref, name.trim());
      props.onRenamed?.(item, name.trim());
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
      await api.deleteDoc(item.ref);
      props.onDeleted(item);
    });

  const q = query.trim().toLowerCase();
  const folders = tree?.folders.filter((f) => f.id !== DIAGRAMS) ?? [];
  const docs = tree?.items.filter((i) => i.kind === "doc") ?? [];
  const deleted = tree?.deleted.filter((i) => i.kind === "doc") ?? [];
  const toggle = (id: string) => setClosed((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const typeName = (id: string) => tree?.doc_types.find((t) => t.id === id)?.name ?? id;

  return (
    <aside className="sv-project" aria-label="Docs" data-testid="sv-docs-tree">
      <div className="sv-props-head">
        <h2>Docs</h2>
        <button
          type="button"
          className="sv-icon-btn"
          aria-label="New folder"
          title="New folder"
          data-testid="sv-folder-new"
          onClick={() => setEditing({ kind: "folder", id: null })}
        >
          <FolderPlus size={16} aria-hidden />
        </button>
        <button type="button" className="sv-icon-btn" aria-label="Close the Docs panel" onClick={props.onClose}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <label className="sv-tree-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          placeholder="Search docs"
          aria-label="Search docs"
          data-testid="sv-docs-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => (e.key === "Escape" && setQuery(""), e.stopPropagation())}
        />
      </label>
      {folders.map((f) => {
        const items = docs.filter((i) => i.folder === f.id && matches(i, q));
        // Searching: only the folders with a match, open.
        if (q && items.length === 0) return null;
        const isClosed = !q && closed.has(f.id);
        return (
          <section key={f.id} className="sv-tree-folder" data-testid="sv-tree-folder" data-folder={f.id}>
            <div className="sv-tree-folder-head">
              <button
                type="button"
                className={`sv-tree-twist${isClosed ? "" : " is-open"}`}
                aria-label={isClosed ? `Open ${f.name}` : `Close ${f.name}`}
                aria-expanded={!isClosed}
                onClick={() => toggle(f.id)}
              >
                <ChevronRight size={14} aria-hidden />
              </button>
              {editing?.kind === "folder" && editing.id === f.id ? (
                <NameInput value={f.name} label="Folder name" onDone={(v) => (setEditing(null), v !== null && void saveFolder(f.id, v))} />
              ) : (
                <h3
                  onDoubleClick={() => !f.fixed && setEditing({ kind: "folder", id: f.id })}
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
                  title="Add a doc"
                  data-testid="sv-tree-add"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => setMenu({ kind: "add", folder: f, ...menuAt(e.currentTarget) })}
                >
                  <Plus size={15} aria-hidden />
                </button>
              )}
            </div>
            {!isClosed && (
              <ul className="sv-tree-items">
                {items.map((i, n) => (
                  <Fragment key={i.ref}>
                    {i.group && i.group !== items[n - 1]?.group && (
                      <li className="sv-tree-group" data-testid="sv-tree-group">
                        {i.group}
                      </li>
                    )}
                    <li
                      className={`sv-tree-item${i.group ? " is-grouped" : ""}${props.activeDoc === i.ref ? " is-active" : ""}`}
                      data-testid="sv-tree-item"
                      data-kind="doc"
                      data-ref={i.ref}
                    >
                      {editing?.kind === "item" && editing.ref === i.ref ? (
                        <NameInput value={i.name} label="Name" onDone={(v) => (setEditing(null), v !== null && void rename(i, v))} />
                      ) : (
                        <button
                          type="button"
                          className="sv-tree-open"
                          onClick={() => props.onOpenDoc(i)}
                          onDoubleClick={() => !f.fixed && setEditing({ kind: "item", ref: i.ref })}
                          title={i.ref}
                        >
                          <FileText size={14} aria-hidden />
                          <span>{i.name}</span>
                          {i.doc_type && <span className="sv-tree-type">{typeName(i.doc_type)}</span>}
                        </button>
                      )}
                      <button
                        type="button"
                        className="sv-icon-btn sv-tree-more"
                        aria-label={`More for ${i.name}`}
                        data-testid="sv-tree-more"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => setMenu({ kind: "item", item: i, fixed: !!f.fixed, ...menuAt(e.currentTarget) })}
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
      {q && !docs.some((i) => matches(i, q)) && <p className="sv-muted sv-tree-none">No docs match</p>}
      {editing?.kind === "folder" && editing.id === null && (
        <div className="sv-tree-folder-head sv-tree-new-folder">
          <NameInput value="" label="New folder name" onDone={(v) => (setEditing(null), v !== null && void saveFolder(null, v))} />
        </div>
      )}
      {!q && deleted.length > 0 && (
        <Deleted items={deleted} open={showDeleted} onToggle={() => setShowDeleted((s) => !s)} onRestore={(i) => void run(() => api.restore("doc", i.ref))} />
      )}

      {menu && (
        <ul
          className="sv-menu"
          role="menu"
          style={{ left: Math.max(8, menu.x), top: menu.y }}
          data-testid="sv-tree-menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {menu.kind === "add" &&
            tree?.doc_types.map((t) => (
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
          {menu.kind === "item" && (
            <>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), props.onOpenDoc(menu.item))}>
                Open
              </li>
              {!menu.fixed && (
                <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setEditing({ kind: "item", ref: menu.item.ref }))}>
                  Rename
                </li>
              )}
              {folders
                .filter((f) => !menu.fixed && !f.fixed && f.id !== menu.item.folder)
                .map((f) => (
                  <li
                    key={f.id}
                    role="menuitem"
                    tabIndex={-1}
                    className="sv-menu-item"
                    onClick={() => (setMenu(null), void run(() => api.place("doc", menu.item.ref, f.id)))}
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

      {confirm && <ConfirmDelete name={confirm.name} onCancel={() => setConfirm(null)} onDelete={() => (setConfirm(null), void remove(confirm))} />}
    </aside>
  );
}

/** Deleted docs or Views, each with Restore (from its newest version). */
export function Deleted(props: { items: TreeItem[]; open: boolean; onToggle: () => void; onRestore: (i: TreeItem) => void; icon?: ReactNode }) {
  return (
    <section className="sv-tree-folder sv-tree-deleted" data-testid="sv-tree-deleted">
      <div className="sv-tree-folder-head">
        <button type="button" className={`sv-tree-twist${props.open ? " is-open" : ""}`} aria-expanded={props.open} aria-label="Deleted" onClick={props.onToggle}>
          <ChevronRight size={14} aria-hidden />
        </button>
        <h3>Deleted</h3>
        <span className="sv-count-muted">{props.items.length}</span>
      </div>
      {props.open && (
        <ul className="sv-tree-items">
          {props.items.map((i) => (
            <li key={`${i.kind}:${i.ref}`} className="sv-tree-item is-deleted" data-testid="sv-tree-deleted-item" data-ref={i.ref}>
              <span className="sv-tree-open">
                {props.icon ?? <FileText size={14} aria-hidden />}
                <span>{i.name}</span>
              </span>
              <button type="button" className="sv-icon-btn" aria-label={`Restore ${i.name}`} title="Restore" onClick={() => props.onRestore(i)}>
                <RotateCcw size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
