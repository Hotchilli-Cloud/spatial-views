import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DocType, ModuleType, Toolbox as ToolboxData, ToolboxInfo } from "../core/types.js";
import { TypeIcon } from "./TypeIcon.js";

/** The drag payload for a module type: its id. */
export const TYPE_MIME = "application/x-spatial-views-type";
/** The drag payload for a doc type: its id. */
export const DOC_MIME = "application/x-spatial-views-doc";

/**
 * The Toolbox: a slim icon bar on the right of the canvas, one icon per toolbox
 * (toolboxes/*.yaml, the ones Settings has on). Click an icon and a flyout
 * beside the bar lists its module types and doc types. They are added only by
 * dragging: a module type onto the canvas (at the drop point, snapped to the
 * grid), a doc type onto a module or the canvas. A click adds nothing; it only
 * shows the type's description.
 */
export function Toolbox(props: {
  toolbox: ToolboxData | null;
  disabled?: boolean;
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

  const groups = (props.toolbox?.toolboxes ?? []).filter((t) => t.enabled && (t.types.length || t.docs.length));
  const group = groups.find((g) => g.id === open);

  return (
    <nav className="sv-toolbar" aria-label="Toolbox" data-testid="sv-toolbox" ref={root}>
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          className={`sv-toolbar-btn${open === g.id ? " is-open" : ""}`}
          data-testid="sv-tool-group"
          data-group={g.name}
          data-toolbox={g.id}
          aria-label={`Toolbox: ${g.name}`}
          aria-expanded={open === g.id}
          data-tip={g.name}
          onClick={(e) => {
            setTop((e.currentTarget as HTMLElement).offsetTop);
            setOpen((cur) => (cur === g.id ? null : g.id));
          }}
        >
          <TypeIcon name={g.icon} {...(g.icon_svg ? { src: g.icon_svg } : {})} size={18} />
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
        />
      )}
    </nav>
  );
}

function Flyout(props: {
  group: ToolboxInfo;
  top: number;
  dragging: boolean;
  disabled?: boolean;
  onDrag: (on: boolean) => void;
}) {
  // The type whose description a click is showing (a click never adds anything).
  const [tip, setTip] = useState<string | null>(null);
  const item = (kind: "type" | "doc", t: ModuleType | DocType) => (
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
        aria-expanded={tip === `${kind}:${t.id}`}
        onClick={() => setTip((cur) => (cur === `${kind}:${t.id}` ? null : `${kind}:${t.id}`))}
      >
        <span className="sv-type-icon">
          <TypeIcon name={t.icon} {...(t.icon_svg ? { src: t.icon_svg } : {})} size={15} />
        </span>
        <span>{t.name}</span>
      </button>
      {tip === `${kind}:${t.id}` && (
        <p className="sv-tool-tip" data-testid="sv-tool-tip">
          {t.description ?? t.name}
        </p>
      )}
    </li>
  );
  // Beside its icon, moved up as far as it needs to fit on the canvas (it scrolls when taller).
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(props.top);
  useLayoutEffect(() => {
    const bar = ref.current?.parentElement?.clientHeight ?? 0;
    const h = ref.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(props.top, bar - h - 8)));
  }, [props.top, props.group]);
  return (
    <div
      ref={ref}
      className={`sv-flyout${props.dragging ? " is-dragging" : ""}`}
      role="dialog"
      aria-label={props.group.name}
      data-testid="sv-flyout"
      style={{ top }}
    >
      <h3>{props.group.name}</h3>
      <ul>
        {props.group.types.map((t) => item("type", t))}
        {props.group.docs.map((d) => item("doc", d))}
      </ul>
    </div>
  );
}
