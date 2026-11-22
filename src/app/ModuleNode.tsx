import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { DiffStatus } from "../core/diff.js";
import { FileText, History, Link, ScrollText, Target, Unlink, type LucideIcon } from "lucide-react";
import type { LinkState } from "../core/links.js";
import { Icon } from "./Icon.js";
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
  kind?: { name: string; icon: string; icon_svg?: string; color: string; w: number; h: number };
};
export type ModuleNodeType = Node<ModuleNodeData, "module">;

const BADGE: Record<BadgeKind, { icon: LucideIcon; one: string; many: string }> = {
  spec: { icon: ScrollText, one: "spec", many: "specs" },
  doc: { icon: FileText, one: "doc", many: "docs" },
  gap: { icon: Target, one: "open Gap", many: "open Gaps" },
  history: { icon: History, one: "archived change", many: "archived changes" },
};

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
          <TypeIcon name={data.kind.icon} {...(data.kind.icon_svg ? { src: data.kind.icon_svg } : {})} size={15} />
        </span>
      )}
      <span className="sv-module-name">{data.name}</span>
      {link.kind === "linked" && (
        <span className="sv-link" data-testid="sv-link-icon" title={link.view.name} aria-label={`Linked to ${link.view.name}`}>
          <Icon icon={Link} />
        </span>
      )}
      {link.kind === "missing" && (
        <span
          className="sv-link sv-link-missing"
          data-testid="sv-link-icon"
          title={`Linked view not found (${link.view_id})`}
          aria-label="Linked view not found"
        >
          <Icon icon={Unlink} />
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
                <Icon icon={BADGE[k].icon} />
                {n}
              </button>
            );
          })}
        </span>
      )}
    </div>
  );
}
