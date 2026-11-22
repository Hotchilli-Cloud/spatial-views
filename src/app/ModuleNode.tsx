import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { DiffStatus } from "../core/diff.js";
import type { LinkState } from "../core/links.js";
import { TypeIcon } from "./TypeIcon.js";

export type BadgeKind = "spec" | "doc" | "gap" | "history";
export type Badges = Record<BadgeKind, number>;

export type ModuleNodeData = {
  name: string;
  link: LinkState;
  badges?: Badges;
  highlight?: boolean;
  onBadge?: (moduleId: string, kind: BadgeKind) => void;
  /** In an approval's picture: new, amended or deleted. */
  diff?: DiffStatus;
  /** Its module type: the icon, colour token and size it is drawn with. */
  kind?: { name: string; icon: string; color: string; w: number; h: number };
};
export type ModuleNodeType = Node<ModuleNodeData, "module">;

const BADGE: Record<BadgeKind, { label: string; one: string; many: string }> = {
  spec: { label: "S", one: "spec", many: "specs" },
  doc: { label: "D", one: "doc", many: "docs" },
  gap: { label: "G", one: "open Gap", many: "open Gaps" },
  history: { label: "H", one: "archived change", many: "archived changes" },
};

function LinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
    </svg>
  );
}

const SIDES = [
  ["top", Position.Top],
  ["right", Position.Right],
  ["bottom", Position.Bottom],
  ["left", Position.Left],
] as const;

/**
 * A handle on each of the four sides. Drag from one to another module to connect
 * them; a connection is drawn from whichever sides face each other (s-<side>
 * and t-<side> are its ends).
 */
export function SideHandles() {
  return (
    <>
      {SIDES.map(([side, pos]) => (
        <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={pos} className="sv-handle" />
      ))}
      {SIDES.map(([side, pos]) => (
        <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={pos} className="sv-handle sv-handle-target" isConnectableStart={false} />
      ))}
    </>
  );
}

export function ModuleNode({ id, data, selected }: NodeProps<ModuleNodeType>) {
  const { link, badges } = data;
  const shown = (Object.keys(BADGE) as BadgeKind[]).filter((k) => (badges?.[k] ?? 0) > 0);
  return (
    <div
      className={`sv-module${data.kind ? ` sv-typed sv-tone-${data.kind.color}` : ""}${data.highlight ? " is-highlight" : ""}${selected ? " is-selected" : ""}${
        data.diff && data.diff !== "same" ? ` sv-diff sv-diff-${data.diff}` : ""
      }`}
      data-testid="sv-module"
      data-diff={data.diff && data.diff !== "same" ? data.diff : undefined}
      data-linked={link.kind}
      data-highlight={data.highlight ? "true" : undefined}
      data-type={data.kind ? data.kind.name : undefined}
      style={data.kind ? { minWidth: data.kind.w, minHeight: data.kind.h } : undefined}
    >
      <SideHandles />
      {data.kind && (
        <span className="sv-type-icon" title={data.kind.name}>
          <TypeIcon name={data.kind.icon} size={15} />
        </span>
      )}
      <span className="sv-module-name">{data.name}</span>
      {link.kind === "linked" && (
        <span className="sv-link" data-testid="sv-link-icon" title={link.view.name} aria-label={`Linked to ${link.view.name}`}>
          <LinkIcon />
        </span>
      )}
      {link.kind === "missing" && (
        <span
          className="sv-link sv-link-missing"
          data-testid="sv-link-icon"
          title={`Linked view not found (${link.view_id})`}
          aria-label="Linked view not found"
        >
          <LinkIcon />
        </span>
      )}
      {shown.length > 0 && (
        <span className="sv-badges">
          {shown.map((k) => {
            const n = badges![k];
            const name = `${n} ${n === 1 ? BADGE[k].one : BADGE[k].many}`;
            return (
              <button
                key={k}
                type="button"
                className={`sv-badge sv-badge-${k} nodrag`}
                data-testid={`sv-badge-${k}`}
                aria-label={name}
                title={name}
                onClick={(e) => (e.stopPropagation(), data.onBadge?.(id, k))}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {BADGE[k].label} {n}
              </button>
            );
          })}
        </span>
      )}
    </div>
  );
}
