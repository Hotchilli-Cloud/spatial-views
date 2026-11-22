import { useEffect, useRef, useState } from "react";
import type { DocType, ModuleType, Toolbox as ToolboxData, ToolboxGroup } from "../core/types.js";
import { TypeIcon } from "./TypeIcon.js";

/** The drag payload for a module type: its id. */
export const TYPE_MIME = "application/x-spatial-views-type";
/** The drag payload for a doc type: its id. */
export const DOC_MIME = "application/x-spatial-views-doc";

/**
 * The Toolbox: a slim icon bar on the right of the canvas, one icon per group
 * (toolbox.yaml). Click an icon and a flyout beside the bar lists the group's
 * module types and doc types. Drag one onto the canvas (a doc type onto a
 * module), or click it to add it in the middle (a doc goes on the selected
 * module, else on the View).
 */
export function Toolbox(props: {
  toolbox: ToolboxData | null;
  disabled?: boolean;
  onAdd: (t: ModuleType) => void;
  onAddDoc: (d: DocType) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [top, setTop] = useState(0);
  const root = useRef<HTMLElement>(null);

  // Escape, or a click anywhere else, closes the flyout.
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down, true);
    };
  }, [open]);

  const groups = props.toolbox?.groups ?? [];
  const group = groups.find((g) => g.name === open);

  return (
    <nav className="sv-toolbar" aria-label="Toolbox" data-testid="sv-toolbox" ref={root}>
      {groups.map((g) => (
        <button
          key={g.name}
          type="button"
          className={`sv-toolbar-btn${open === g.name ? " is-open" : ""}`}
          data-testid="sv-tool-group"
          data-group={g.name}
          aria-label={`Toolbox: ${g.name}`}
          aria-expanded={open === g.name}
          data-tip={g.name}
          onClick={(e) => {
            setTop((e.currentTarget as HTMLElement).offsetTop);
            setOpen((cur) => (cur === g.name ? null : g.name));
          }}
        >
          <TypeIcon name={g.icon} size={18} />
        </button>
      ))}
      {group && (
        <Flyout
          group={group}
          top={top}
          dragging={dragging}
          disabled={props.disabled}
          onDrag={(on) => {
            setDragging(on);
            if (!on) setOpen(null);
          }}
          onAdd={(t) => (setOpen(null), props.onAdd(t))}
          onAddDoc={(d) => (setOpen(null), props.onAddDoc(d))}
        />
      )}
    </nav>
  );
}

function Flyout(props: {
  group: ToolboxGroup;
  top: number;
  dragging: boolean;
  disabled?: boolean;
  onDrag: (on: boolean) => void;
  onAdd: (t: ModuleType) => void;
  onAddDoc: (d: DocType) => void;
}) {
  const item = (kind: "type" | "doc", t: ModuleType | DocType, add: () => void) => (
    <li key={`${kind}:${t.id}`}>
      <button
        type="button"
        className={`sv-tool-item sv-tone-${t.color}`}
        data-testid={kind === "type" ? "sv-tool-item" : "sv-tool-doc"}
        data-type={t.id}
        draggable={!props.disabled}
        disabled={props.disabled}
        title={t.description ?? t.name}
        onDragStart={(e) => {
          e.dataTransfer.setData(kind === "type" ? TYPE_MIME : DOC_MIME, t.id);
          e.dataTransfer.setData("text/plain", t.name);
          e.dataTransfer.effectAllowed = "copy";
          // Hidden (not removed) while dragging, so the drag carries on and the canvas is clear.
          requestAnimationFrame(() => props.onDrag(true));
        }}
        onDragEnd={() => props.onDrag(false)}
        onClick={add}
      >
        <span className="sv-type-icon">
          <TypeIcon name={t.icon} size={15} />
        </span>
        <span>{t.name}</span>
      </button>
    </li>
  );
  return (
    <div
      className={`sv-flyout${props.dragging ? " is-dragging" : ""}`}
      role="dialog"
      aria-label={props.group.name}
      data-testid="sv-flyout"
      style={{ top: props.top }}
    >
      <h3>{props.group.name}</h3>
      <ul>
        {props.group.types.map((t) => item("type", t, () => props.onAdd(t)))}
        {props.group.docs.map((d) => item("doc", d, () => props.onAddDoc(d)))}
      </ul>
    </div>
  );
}
