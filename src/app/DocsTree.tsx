import ChevronRight from "lucide-react/icons/chevron-right";
import Ellipsis from "lucide-react/icons/ellipsis";
import FileText from "lucide-react/icons/file-text";
import Folder from "lucide-react/icons/folder";
import FolderPlus from "lucide-react/icons/folder-plus";
import Plus from "lucide-react/icons/plus";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Search from "lucide-react/icons/search";
import X from "lucide-react/icons/x";
import { Fragment, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { api, type ProjectTree, type TreeFolder, type TreeItem } from "./api.js";
import { ConfirmDelete, flip, focusRow, menuAt, menuAtPointer, NameInput, useDismiss, useStoredSet, useTreeKeys } from "./TreeParts.js";

type Menu =
  /** New doc from a type's template: in a folder, or (from the top "+") where its type goes. */
  | { kind: "add"; folder?: TreeFolder; x: number; y: number }
  | { kind: "folder"; folder: TreeFolder; x: number; y: number }
  | { kind: "item"; item: TreeItem; fixed: boolean; x: number; y: number };
type Editing = { kind: "item"; ref: string } | { kind: "folder"; id: string } | { kind: "new-folder"; parent?: string };
/** "Delete 'API'?": its name, what else goes, and the delete itself. */
type Confirm = { name: string; notes: string[]; go: () => void };
/** What is being dragged: a doc, or a folder (with all that is in it). */
type Drag = { kind: "doc"; ref: string; folder: string } | { kind: "folder"; id: string };

/** Diagrams have their own panel: the Docs panel leaves their folder out. */
const DIAGRAMS = "diagrams";
/** Row keys: a folder's and a doc's. */
const fKey = (id: string) => `f:${id}`;
const dKey = (ref: string) => `d:${ref}`;

/** Does a doc match the search (its name, its change or its path)? */
const matches = (i: TreeItem, q: string) => !q || [i.name, i.group ?? "", i.ref].some((s) => s.toLowerCase().includes(q));

/** The folders as a tree: each folder's own folders, in order. A folder whose parent isn't listed sits at the top. */
export function folderTree(folders: readonly TreeFolder[]): { roots: TreeFolder[]; kids: Map<string, TreeFolder[]>; within: (id: string, of: string) => boolean } {
  const ids = new Set(folders.map((f) => f.id));
  const byId = new Map(folders.map((f) => [f.id, f]));
  const kids = new Map<string, TreeFolder[]>();
  const roots: TreeFolder[] = [];
  for (const f of folders) {
    if (f.parent && ids.has(f.parent) && f.parent !== f.id) kids.set(f.parent, [...(kids.get(f.parent) ?? []), f]);
    else roots.push(f);
  }
  /** Is folder `id` the folder `of`, or anywhere inside it? */
  const within = (id: string, of: string) => {
    for (let at: string | undefined = id, n = 0; at && n <= folders.length; at = byId.get(at)?.parent, n++) if (at === of) return true;
    return false;
  };
  return { roots, kids, within };
}

/**
 * The Docs panel: every doc in the project in a tree of folders (Specs, Docs,
 * Logic, Software, Cloud and the project's own, folders within folders), in
 * the project's spec format (Spatial Views Spec: PRD, MDD and Gap; OpenSpec:
 * Specs and Changes). A search box at the top; "+" at the top or on a folder
 * adds a doc from a doc type's template; a folder's menu (or right-click) adds
 * a doc or a folder inside it, renames, moves it to the top or deletes it with
 * all that is in it. Drag docs and folders onto a
 * folder to move them (a folder onto the empty space: to the top). Click a doc
 * to open it beside the canvas; its menu renames, moves or deletes it.
 * Deleting asks first and keeps the doc in its versions: Deleted lists them,
 * each with Restore. What is open or closed is kept per project. Keyboard:
 * arrows, Enter opens, F2 renames.
 */
export function DocsTree(props: {
  /** The project's slug: the open and closed folders are kept per project. */
  project: string;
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
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [closed, setClosed] = useStoredSet(`sv.tree.docs.${props.project}`);
  const [showDeleted, setShowDeleted] = useState(false);
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The folder a drag is over (a valid drop), or "" for the top. */
  const [over, setOver] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(!!menu, () => setMenu(null));

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await props.onChanged();
    } catch (e) {
      props.onError((e as Error).message);
    }
  };

  const q = query.trim().toLowerCase();
  const folders = useMemo(() => tree?.folders.filter((f) => f.id !== DIAGRAMS) ?? [], [tree]);
  const { roots, kids, within } = useMemo(() => folderTree(folders), [folders]);
  const docs = useMemo(() => tree?.items.filter((i) => i.kind === "doc") ?? [], [tree]);
  const deleted = tree?.deleted.filter((i) => i.kind === "doc") ?? [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const typeName = (id: string) => tree?.doc_types.find((t) => t.id === id)?.name ?? id;
  /** "Docs / Payments": a folder's name with the folders it sits in. */
  const pathOf = (f: TreeFolder): string => {
    const names = [f.name];
    for (let at = f.parent ? byId.get(f.parent) : undefined, n = 0; at && n < folders.length; at = at.parent ? byId.get(at.parent) : undefined, n++) names.unshift(at.name);
    return names.join(" / ");
  };
  const toggle = (id: string, open?: boolean) => setClosed((s) => flip(s, id, open));
  // Searching: only the folders with a match in them (however deep), open.
  const hits = new Set<string>();
  if (q) for (const i of docs) if (matches(i, q)) for (let at: string | undefined = i.folder, n = 0; at && n <= folders.length; at = byId.get(at)?.parent, n++) hits.add(at);

  const addDoc = (type: string, folder: string | undefined) =>
    run(async () => {
      const item = await api.newTreeDoc(type, folder);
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
  /** Save the folder list with one change (each folder as {id, name, parent}). */
  const saveFolderList = (change: (all: { id?: string; name: string; parent?: string }[]) => { id?: string; name: string; parent?: string }[]) =>
    run(async () => {
      if (!tree) return;
      const all = tree.folders.map(({ id, name, parent }) => ({ id, name, ...(parent ? { parent } : {}) }));
      await api.saveFolders(change(all));
    });
  const addFolder = (name: string, parent?: string) => {
    if (!name.trim()) return;
    if (parent) toggle(parent, true);
    void saveFolderList((all) => [...all, { name: name.trim(), ...(parent ? { parent } : {}) }]);
  };
  const renameFolder = (id: string, name: string) =>
    name.trim() && name.trim() !== byId.get(id)?.name && void saveFolderList((all) => all.map((f) => (f.id === id ? { ...f, name: name.trim() } : f)));
  const moveFolder = (id: string, parent: string | null) => {
    if (parent) toggle(parent, true);
    void saveFolderList((all) => all.map((f) => (f.id !== id ? f : parent ? { ...f, parent } : { id: f.id, name: f.name })));
  };
  const moveDoc = (ref: string, folder: string) => {
    toggle(folder, true);
    void run(() => api.place("doc", ref, folder));
  };
  const remove = (item: TreeItem) =>
    run(async () => {
      await api.deleteDoc(item.ref);
      props.onDeleted(item);
    });
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  /** A folder goes with all that is in it (folders and docs, however deep); the docs stay in their versions. */
  const askDeleteFolder = (f: TreeFolder) => {
    const gone = new Set(folders.filter((x) => within(x.id, f.id)).map((x) => x.id));
    const inside = docs.filter((i) => gone.has(i.folder));
    const parts = [...(inside.length ? [plural(inside.length, "doc")] : []), ...(gone.size > 1 ? [plural(gone.size - 1, "folder")] : [])];
    setConfirm({
      name: f.name,
      notes: parts.length ? [`It holds ${parts.join(" and ")}; they are deleted too.`] : [],
      go: () =>
        void run(async () => {
          for (const i of inside) {
            await api.deleteDoc(i.ref);
            props.onDeleted(i);
          }
          if (!tree) return;
          await api.saveFolders(tree.folders.filter((x) => !gone.has(x.id)).map(({ id, name, parent }) => ({ id, name, ...(parent ? { parent } : {}) })));
        }),
    });
  };
  const askDeleteDoc = (i: TreeItem) => setConfirm({ name: i.name, notes: [], go: () => void remove(i) });
  /** Right-click a folder: its own menu, or (Specs, Changes) just adding a doc. */
  const folderMenu = (f: TreeFolder, e: MouseEvent) => {
    const at = menuAtPointer(e);
    if (!f.fixed) setMenu({ kind: "folder", folder: f, ...at });
    else if (f.id !== "openspec-specs") setMenu({ kind: "add", folder: f, ...at });
  };

  // ---- Drag and drop: a doc onto a folder (or a doc in it); a folder onto a folder, or the empty space for the top.
  const canDrop = (target: string | null): boolean => {
    if (!drag) return false;
    if (drag.kind === "doc") return !!target && !byId.get(target)?.fixed && target !== drag.folder;
    const f = byId.get(drag.id);
    if (!f) return false;
    if (target === null) return !!f.parent && byId.has(f.parent);
    return !byId.get(target)?.fixed && !within(target, drag.id) && target !== f.parent;
  };
  const dropOn = (target: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!canDrop(target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setOver(target ?? "");
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === (target ?? "") ? null : o));
    },
    onDrop: (e: DragEvent) => {
      if (!drag || !canDrop(target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (drag.kind === "doc") moveDoc(drag.ref, target!);
      else moveFolder(drag.id, target);
      setDrag(null);
      setOver(null);
    },
  });
  const dragFrom = (d: Drag, label: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", label);
      setDrag(d);
    },
    onDragEnd: () => (setDrag(null), setOver(null)),
  });

  // ---- Keyboard
  const onKeyDown = useTreeKeys({
    toggle: (key, open) => key.startsWith("f:") && toggle(key.slice(2), open),
    open: (key) => {
      if (key.startsWith("f:")) return toggle(key.slice(2));
      const item = docs.find((i) => i.ref === key.slice(2));
      if (item) props.onOpenDoc(item);
    },
    rename: (key) => {
      if (key.startsWith("f:")) return !byId.get(key.slice(2))?.fixed && setEditing({ kind: "folder", id: key.slice(2) });
      const item = docs.find((i) => i.ref === key.slice(2));
      if (item && !byId.get(item.folder)?.fixed) setEditing({ kind: "item", ref: item.ref });
    },
  });

  const newFolderInput = (parent?: string) =>
    editing?.kind === "new-folder" && editing.parent === parent ? (
      <div className="sv-tree-folder-head sv-tree-new-folder">
        <NameInput value="" label="New folder name" onDone={(v) => (setEditing(null), v !== null && addFolder(v, parent))} />
      </div>
    ) : null;

  const docRow = (i: TreeItem, f: TreeFolder, prev: TreeItem | undefined) => (
    <Fragment key={i.ref}>
      {i.group && i.group !== prev?.group && (
        <li className="sv-tree-group" data-testid="sv-tree-group" title={i.group}>
          {i.group}
        </li>
      )}
      <li
        className={`sv-tree-item${i.group ? " is-grouped" : ""}${props.activeDoc === i.ref ? " is-active" : ""}`}
        data-testid="sv-tree-item"
        data-kind="doc"
        data-ref={i.ref}
        data-tree-row=""
        data-key={dKey(i.ref)}
        data-parent={fKey(f.id)}
        role="treeitem"
        tabIndex={-1}
        aria-selected={props.activeDoc === i.ref}
        aria-current={props.activeDoc === i.ref ? "page" : undefined}
        {...(f.fixed ? {} : dragFrom({ kind: "doc", ref: i.ref, folder: f.id }, i.name))}
        {...dropOn(f.id)}
        onContextMenu={(e) => setMenu({ kind: "item", item: i, fixed: !!f.fixed, ...menuAtPointer(e) })}
      >
        {editing?.kind === "item" && editing.ref === i.ref ? (
          <NameInput value={i.name} label="Name" onDone={(v) => (setEditing(null), focusRow(root.current, dKey(i.ref)), v !== null && void rename(i, v))} />
        ) : (
          <button
            type="button"
            className="sv-tree-open"
            tabIndex={-1}
            onClick={() => props.onOpenDoc(i)}
            onDoubleClick={() => !f.fixed && setEditing({ kind: "item", ref: i.ref })}
            title={i.name}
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
          tabIndex={-1}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu({ kind: "item", item: i, fixed: !!f.fixed, ...menuAt(e.currentTarget) })}
        >
          <Ellipsis size={15} aria-hidden />
        </button>
      </li>
    </Fragment>
  );

  const folderNode = (f: TreeFolder, depth: number, parent?: string): ReactNode => {
    if (q && !hits.has(f.id)) return null;
    const items = docs.filter((i) => i.folder === f.id && matches(i, q));
    const sub = kids.get(f.id) ?? [];
    const isClosed = !q && closed.has(f.id);
    return (
      <section key={f.id} className="sv-tree-folder" data-testid="sv-tree-folder" data-folder={f.id} data-depth={depth}>
        <div
          className={`sv-tree-folder-head${over === f.id ? " is-drop" : ""}${drag?.kind === "folder" && drag.id === f.id ? " is-dragging" : ""}`}
          data-tree-row=""
          data-key={fKey(f.id)}
          data-parent={parent ? fKey(parent) : undefined}
          role="treeitem"
          tabIndex={-1}
          aria-level={depth + 1}
          aria-expanded={!isClosed}
          {...(f.fixed ? {} : dragFrom({ kind: "folder", id: f.id }, f.name))}
          {...dropOn(f.id)}
          onContextMenu={(e) => folderMenu(f, e)}
        >
          <button
            type="button"
            className={`sv-tree-twist${isClosed ? "" : " is-open"}`}
            aria-label={isClosed ? `Open ${f.name}` : `Close ${f.name}`}
            aria-expanded={!isClosed}
            tabIndex={-1}
            onClick={() => toggle(f.id)}
          >
            <ChevronRight size={14} aria-hidden />
          </button>
          {depth > 0 && <Folder size={14} className="sv-tree-folder-icon" aria-hidden />}
          {editing?.kind === "folder" && editing.id === f.id ? (
            <NameInput value={f.name} label="Folder name" onDone={(v) => (setEditing(null), focusRow(root.current, fKey(f.id)), v !== null && renameFolder(f.id, v))} />
          ) : (
            <h3 className={depth > 0 ? "is-sub" : undefined} onDoubleClick={() => !f.fixed && setEditing({ kind: "folder", id: f.id })} title={f.name}>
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
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => setMenu({ kind: "add", folder: f, ...menuAt(e.currentTarget) })}
            >
              <Plus size={15} aria-hidden />
            </button>
          )}
          {!f.fixed && (
            <button
              type="button"
              className="sv-icon-btn sv-tree-add"
              aria-label={`More for ${f.name}`}
              data-testid="sv-folder-more"
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => setMenu({ kind: "folder", folder: f, ...menuAt(e.currentTarget) })}
            >
              <Ellipsis size={15} aria-hidden />
            </button>
          )}
        </div>
        {!isClosed && (
          <div className="sv-tree-children" role="group">
            {newFolderInput(f.id)}
            {sub.map((c) => folderNode(c, depth + 1, f.id))}
            {items.length > 0 && <ul className="sv-tree-items">{items.map((i, n) => docRow(i, f, items[n - 1]))}</ul>}
          </div>
        )}
      </section>
    );
  };

  return (
    <aside className="sv-project" aria-label="Docs" data-testid="sv-docs-tree">
      <div className="sv-props-head">
        <h2>Docs</h2>
        <button
          type="button"
          className="sv-icon-btn"
          aria-label="New doc"
          title="New doc"
          data-testid="sv-doc-new"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu({ kind: "add", ...menuAt(e.currentTarget) })}
        >
          <Plus size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="sv-icon-btn"
          aria-label="New folder"
          title="New folder"
          data-testid="sv-folder-new"
          onClick={() => setEditing({ kind: "new-folder" })}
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
      <div
        ref={root}
        className={`sv-tree-root${over === "" ? " is-drop" : ""}`}
        role="tree"
        aria-label="Docs"
        data-testid="sv-docs-root"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={(e) => e.target === e.currentTarget && (e.currentTarget.querySelector<HTMLElement>("[data-tree-row][aria-current]") ?? e.currentTarget.querySelector<HTMLElement>("[data-tree-row]"))?.focus()}
        {...dropOn(null)}
      >
        {roots.map((f) => folderNode(f, 0))}
        {newFolderInput(undefined)}
        {q && !docs.some((i) => matches(i, q)) && <p className="sv-muted sv-tree-none">No docs match</p>}
      </div>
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
                onClick={() => (setMenu(null), void addDoc(t.id, menu.folder && !menu.folder.fixed ? menu.folder.id : undefined))}
              >
                New {t.name}
              </li>
            ))}
          {menu.kind === "folder" && (
            <>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => setMenu({ ...menu, kind: "add" })}>
                New doc
              </li>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), toggle(menu.folder.id, true), setEditing({ kind: "new-folder", parent: menu.folder.id }))}>
                New folder inside
              </li>
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), setEditing({ kind: "folder", id: menu.folder.id }))}>
                Rename
              </li>
              {menu.folder.parent && byId.has(menu.folder.parent) && (
                <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), moveFolder(menu.folder.id, null))}>
                  Move to the top
                </li>
              )}
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), askDeleteFolder(menu.folder))}>
                Delete
              </li>
            </>
          )}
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
                  <li key={f.id} role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), moveDoc(menu.item.ref, f.id))}>
                    Move to {pathOf(f)}
                  </li>
                ))}
              <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={() => (setMenu(null), askDeleteDoc(menu.item))}>
                Delete
              </li>
            </>
          )}
        </ul>
      )}

      {confirm && <ConfirmDelete name={confirm.name} notes={confirm.notes} onCancel={() => setConfirm(null)} onDelete={() => (setConfirm(null), confirm.go())} />}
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
