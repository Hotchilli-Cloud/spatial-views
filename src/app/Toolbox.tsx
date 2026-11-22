import { useState } from "react";
import type { ModuleType, Toolbox as ToolboxData } from "../core/types.js";
import { TypeIcon } from "./TypeIcon.js";

/** The drag payload: a module type's id. */
export const TYPE_MIME = "application/x-spatial-views-type";

/**
 * The Toolbox, on the left: the module types from toolbox.yaml and types/*.yaml,
 * in their groups. Drag a type onto the canvas to add a module of that type
 * (or click it to add one in the middle of the View).
 */
export function Toolbox(props: {
  toolbox: ToolboxData | null;
  disabled?: boolean;
  onAdd: (t: ModuleType) => void;
  /** The project's doc types, in its spec format (PRD, MDD, Gap, Doc; or an OpenSpec Change). */
  docTypes?: { id: string; name: string; icon: string; description?: string }[];
  /** Make a doc of that type and open it beside the canvas. */
  onNewDoc?: (type: string) => void;
}) {
  const [open, setOpen] = useState(true);
  if (!open)
    return (
      <aside className="sv-toolbox is-closed" aria-label="Toolbox">
        <button type="button" className="sv-icon-btn" aria-label="Show the Toolbox" title="Toolbox" onClick={() => setOpen(true)}>
          ›
        </button>
      </aside>
    );
  return (
    <aside className="sv-toolbox" aria-label="Toolbox" data-testid="sv-toolbox">
      <div className="sv-toolbox-head">
        <h2>Toolbox</h2>
        <button type="button" className="sv-icon-btn" aria-label="Hide the Toolbox" onClick={() => setOpen(false)}>
          ‹
        </button>
      </div>
      {props.toolbox?.groups.map((g) => (
        <section key={g.name} className="sv-toolbox-group">
          <h3>{g.name}</h3>
          <ul>
            {g.types.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className={`sv-tool-item sv-tone-${t.color}`}
                  data-testid="sv-tool-item"
                  data-type={t.id}
                  draggable={!props.disabled}
                  disabled={props.disabled}
                  title={t.description ? `${t.name}: ${t.description}` : t.name}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TYPE_MIME, t.id);
                    e.dataTransfer.setData("text/plain", t.name);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => props.onAdd(t)}
                >
                  <span className="sv-type-icon">
                    <TypeIcon name={t.icon} size={15} />
                  </span>
                  <span>{t.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {props.docTypes && props.docTypes.length > 0 && props.onNewDoc && (
        <section className="sv-toolbox-group" data-testid="sv-toolbox-docs">
          <h3>Docs</h3>
          <ul>
            {props.docTypes.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="sv-tool-item sv-tone-slate"
                  data-testid="sv-tool-doc"
                  data-doc-type={t.id}
                  title={t.description ? `New ${t.name}: ${t.description}` : `New ${t.name}`}
                  onClick={() => props.onNewDoc!(t.id)}
                >
                  <span className="sv-type-icon">
                    <TypeIcon name={t.icon} size={15} />
                  </span>
                  <span>{t.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
