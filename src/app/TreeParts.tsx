import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

/** Close a popup menu on any pointer down outside it, or Escape. */
export function useDismiss(open: boolean, close: () => void): void {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const off = () => fn.current();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && fn.current();
    window.addEventListener("pointerdown", off);
    window.addEventListener("keydown", esc);
    return () => (window.removeEventListener("pointerdown", off), window.removeEventListener("keydown", esc));
  }, [open]);
}

/** An inline name field: Enter or leaving it saves, Escape cancels (null). */
export function NameInput(props: { value: string; label: string; onDone: (v: string | null) => void }) {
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

/**
 * "Delete 'API'?": names the item, with what else goes (a folder's contents,
 * a Diagram's links). It stays in its versions, restorable from Deleted.
 */
export function ConfirmDelete(props: { name: string; notes?: string[]; onCancel: () => void; onDelete: () => void }) {
  const title = `Delete '${props.name}'?`;
  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div className="sv-picker sv-dialog" role="dialog" aria-label={title} onKeyDown={(e) => e.key === "Escape" && props.onCancel()}>
        <div className="sv-picker-title">{title}</div>
        <div className="sv-dialog-body">
          {props.notes?.map((n) => (
            <p key={n} data-testid="sv-confirm-note">
              {n}
            </p>
          ))}
          <p className="sv-muted">Restorable from versions.</p>
        </div>
        <div className="sv-dialog-actions">
          <button type="button" className="sv-btn" onClick={props.onCancel} autoFocus>
            Cancel
          </button>
          <button type="button" className="sv-btn sv-btn-danger" data-testid="sv-confirm-delete" onClick={props.onDelete}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

/** A menu that pops up under a button. */
export const menuAt = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.right - 180, y: r.bottom + 2 };
};

/** A right-click menu: at the pointer, kept on screen. */
export const menuAtPointer = (e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }) => {
  e.preventDefault();
  e.stopPropagation();
  return { x: Math.min(e.clientX, window.innerWidth - 188), y: Math.min(e.clientY, window.innerHeight - 240) };
};

/**
 * A set of keys kept in localStorage under `key` (per project): the tree
 * rows someone closed. Storage that is full, blocked or holds junk just
 * means starting fresh.
 */
export function useStoredSet(key: string): [Set<string>, (fn: (s: Set<string>) => Set<string>) => void] {
  const read = (k: string): Set<string> => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(k) ?? "[]");
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  };
  const [state, setState] = useState(() => ({ key, set: read(key) }));
  // Another project: its own state.
  const current = state.key === key ? state.set : read(key);
  if (state.key !== key) setState({ key, set: current });
  const update = useCallback(
    (fn: (s: Set<string>) => Set<string>) =>
      setState((st) => {
        const set = fn(st.key === key ? st.set : read(key));
        try {
          localStorage.setItem(key, JSON.stringify([...set]));
        } catch {
          // Not stored: it still holds for this session.
        }
        return { key, set };
      }),
    [key],
  );
  return [current, update];
}

/** Open or close one key in a set of closed keys. */
export const flip = (s: Set<string>, k: string, open?: boolean): Set<string> => {
  const isOpen = !s.has(k);
  if (open === isOpen) return s;
  const out = new Set(s);
  if (isOpen) out.add(k);
  else out.delete(k);
  return out;
};

/**
 * Keyboard for a tree. Every row is an element with `data-tree-row`,
 * `data-key`, `data-parent` (its parent row's key), and `aria-expanded` when
 * it has children; their DOM order is the order on screen. Up and Down move,
 * Right opens (or steps into), Left closes (or steps out), Home and End jump,
 * Enter opens the row and F2 renames it.
 */
export function useTreeKeys(handlers: { toggle: (key: string, open: boolean) => void; open: (key: string) => void; rename: (key: string) => void }) {
  const h = useRef(handlers);
  h.current = handlers;
  return useCallback((e: ReactKeyboardEvent<HTMLElement>) => {
    const root = e.currentTarget;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea")) return;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-tree-row]")];
    if (!rows.length) return;
    const at = target.closest<HTMLElement>("[data-tree-row]");
    const i = at ? rows.indexOf(at) : -1;
    const go = (el: HTMLElement | undefined) => {
      if (!el) return;
      e.preventDefault();
      el.focus();
      el.scrollIntoView?.({ block: "nearest" });
    };
    const key = at?.dataset.key;
    const expanded = at?.getAttribute("aria-expanded");
    switch (e.key) {
      case "ArrowDown":
        return go(i < 0 ? (root.querySelector<HTMLElement>("[data-tree-row][aria-current]") ?? rows[0]) : rows[i + 1]);
      case "ArrowUp":
        return go(i < 0 ? rows[0] : rows[i - 1]);
      case "Home":
        return go(rows[0]);
      case "End":
        return go(rows[rows.length - 1]);
      case "ArrowRight":
        if (!key || expanded === null) return;
        e.preventDefault();
        if (expanded === "false") return h.current.toggle(key, true);
        return go(rows[i + 1]?.dataset.parent === key ? rows[i + 1] : undefined);
      case "ArrowLeft":
        if (!key) return;
        e.preventDefault();
        if (expanded === "true") return h.current.toggle(key, false);
        return go(rows.find((r) => r.dataset.key === at.dataset.parent));
      case "Enter":
        // Enter on a row's own button is that button's click.
        if (!key || target !== at) return;
        e.preventDefault();
        return h.current.open(key);
      case "F2":
        if (!key) return;
        e.preventDefault();
        return h.current.rename(key);
    }
  }, []);
}

/** Focus a row by its key once it is drawn (after a rename, say). */
export const focusRow = (root: HTMLElement | null, key: string) =>
  requestAnimationFrame(() => root?.querySelector<HTMLElement>(`[data-tree-row][data-key="${CSS.escape(key)}"]`)?.focus());
