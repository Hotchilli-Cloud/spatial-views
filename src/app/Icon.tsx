import type { LucideIcon } from "lucide-react";

/**
 * The one icon set (lucide-react) at one size and stroke, everywhere: header
 * tools, panel buttons, module badges, canvas controls. Use this, never an
 * emoji, a text glyph or an inline SVG.
 */
export const ICON_SIZE = 14;
export const ICON_STROKE = 1.75;

export function Icon(props: { icon: LucideIcon; className?: string }) {
  const I = props.icon;
  return (
    <I
      size={ICON_SIZE}
      strokeWidth={ICON_STROKE}
      absoluteStrokeWidth
      aria-hidden
      className={`sv-icon${props.className ? ` ${props.className}` : ""}`}
    />
  );
}
