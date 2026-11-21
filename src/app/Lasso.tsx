import { useRef, useState } from "react";

type Pt = { x: number; y: number };

/** Is p inside the polygon (ray casting)? */
export function inPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * A free-hand lasso over the canvas. Draw round modules; on release, the ids
 * of the modules whose centre is inside the loop are passed to onSelect.
 */
export function Lasso(props: { container: HTMLElement | null; onSelect: (ids: string[]) => void; onCancel: () => void }) {
  const [pts, setPts] = useState<Pt[]>([]);
  const drawing = useRef(false);
  const origin = () => props.container?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const at = (e: React.PointerEvent): Pt => {
    const o = origin();
    return { x: e.clientX - o.left, y: e.clientY - o.top };
  };
  return (
    <svg
      className="sv-lasso"
      data-testid="sv-lasso"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        drawing.current = true;
        setPts([at(e)]);
      }}
      onPointerMove={(e) => drawing.current && setPts((p) => [...p, at(e)])}
      onPointerUp={() => {
        drawing.current = false;
        const o = origin();
        const ids: string[] = [];
        if (pts.length > 2)
          for (const el of props.container?.querySelectorAll<HTMLElement>(".react-flow__node-module") ?? []) {
            const r = el.getBoundingClientRect();
            const c = { x: r.left + r.width / 2 - o.left, y: r.top + r.height / 2 - o.top };
            if (inPolygon(c, pts) && el.dataset.id) ids.push(el.dataset.id);
          }
        setPts([]);
        if (ids.length) props.onSelect(ids);
        else props.onCancel();
      }}
      onKeyDown={(e) => e.key === "Escape" && props.onCancel()}
    >
      {pts.length > 1 && <polygon points={pts.map((p) => `${p.x},${p.y}`).join(" ")} />}
    </svg>
  );
}
