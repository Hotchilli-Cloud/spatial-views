import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { LinkState } from "../core/links.js";

export type ModuleNodeData = { name: string; link: LinkState };
export type ModuleNodeType = Node<ModuleNodeData, "module">;

function LinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
    </svg>
  );
}

export function ModuleNode({ data }: NodeProps<ModuleNodeType>) {
  const { link } = data;
  return (
    <div className="sv-module" data-testid="sv-module" data-linked={link.kind}>
      <Handle type="target" position={Position.Left} />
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
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
