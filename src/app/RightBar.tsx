import ChevronLeft from "lucide-react/icons/chevron-left";
import ChevronRight from "lucide-react/icons/chevron-right";
import FileText from "lucide-react/icons/file-text";
import House from "lucide-react/icons/house";
import Settings from "lucide-react/icons/settings";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import Workflow from "lucide-react/icons/workflow";
import type { LucideIcon } from "lucide-react";

/** The panels the bar opens, one at a time; they slide out to its left. */
export type BarPanel = "diagrams" | "docs" | "properties";

const PANELS: { id: BarPanel; label: string; Icon: LucideIcon }[] = [
  { id: "diagrams", label: "Diagrams", Icon: Workflow },
  { id: "docs", label: "Docs", Icon: FileText },
  { id: "properties", label: "Properties", Icon: SlidersHorizontal },
];

/**
 * The icon bar down the right edge, as in the desktop app: Settings and Home (System Overview) at the top,
 * then one icon per panel (Diagrams, Docs, Properties). Click an icon to open its panel
 * (and close any other), click it again to close it. The arrow at the bottom
 * collapses the bar to a thin strip.
 */
export function RightBar(props: {
  open: BarPanel | null;
  collapsed: boolean;
  onOpen: (p: BarPanel | null) => void;
  onSettings: () => void;
  /** Back to the project's System Overview. */
  onHome: () => void;
  onCollapse: (collapsed: boolean) => void;
}) {
  if (props.collapsed)
    return (
      <nav className="sv-rbar is-collapsed" aria-label="Side bar" data-testid="sv-rbar">
        <button
          type="button"
          className="sv-rbar-btn"
          aria-label="Expand the side bar"
          title="Expand"
          data-testid="sv-rbar-expand"
          onClick={() => props.onCollapse(false)}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
      </nav>
    );
  return (
    <nav className="sv-rbar" aria-label="Side bar" data-testid="sv-rbar">
      <button type="button" className="sv-rbar-btn" aria-label="Settings" title="Settings" data-testid="sv-rbar-settings" onClick={props.onSettings}>
        <Settings size={18} aria-hidden />
      </button>
      <button type="button" className="sv-rbar-btn" aria-label="System Overview" title="System Overview" data-testid="sv-rbar-home" onClick={props.onHome}>
        <House size={18} aria-hidden />
      </button>
      <span className="sv-rbar-sep" aria-hidden />
      {PANELS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={`sv-rbar-btn${props.open === id ? " is-on" : ""}`}
          aria-label={label}
          aria-pressed={props.open === id}
          title={label}
          data-testid={`sv-rbar-${id}`}
          onClick={() => props.onOpen(props.open === id ? null : id)}
        >
          <Icon size={18} aria-hidden />
        </button>
      ))}
      <span className="sv-rbar-fill" />
      <button
        type="button"
        className="sv-rbar-btn"
        aria-label="Collapse the side bar"
        title="Collapse"
        data-testid="sv-rbar-collapse"
        onClick={() => props.onCollapse(true)}
      >
        <ChevronRight size={16} aria-hidden />
      </button>
    </nav>
  );
}
