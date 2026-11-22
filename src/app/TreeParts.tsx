import { useEffect, useRef, useState } from "react";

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

/** "Delete <name>?": the item stays in its versions, restorable from Deleted. */
export function ConfirmDelete(props: { name: string; onCancel: () => void; onDelete: () => void }) {
  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div
        className="sv-picker sv-dialog"
        role="dialog"
        aria-label={`Delete ${props.name}?`}
        onKeyDown={(e) => e.key === "Escape" && props.onCancel()}
      >
        <div className="sv-picker-title">Delete {props.name}?</div>
        <div className="sv-dialog-body">
          <p className="sv-muted">It stays in its versions: restore it from Deleted at the bottom of the list.</p>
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
