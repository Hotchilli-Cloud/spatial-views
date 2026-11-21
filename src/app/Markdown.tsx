import { useEffect, useRef } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
let seq = 0;

/** Mermaid is large, so it loads the first time a doc has a diagram. */
function loadMermaid() {
  mermaidReady ??= import("mermaid").then(({ default: mermaid }) => {
    // dagre, not ELK: ELK is left out of the bundle (see vite.config.ts).
    return mermaid;
  });
  return mermaidReady;
}

/**
 * A markdown doc rendered as it is (marked, sanitised by DOMPurify), with its
 * ```mermaid blocks drawn by the Mermaid library. `actions` can add a control
 * under the n-th Mermaid block (1-based), like "Make draft View".
 */
export function Markdown(props: { text: string; actions?: (index: number) => HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const { text, actions } = props;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }));
    const blocks = [...el.querySelectorAll("pre > code.language-mermaid")];
    if (blocks.length === 0) return;
    let live = true;
    void loadMermaid().then(async (mermaid) => {
      // Neutral greys on light (Mermaid's default theme has yellow notes), its dark theme on dark.
      const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "neutral";
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme, layout: "dagre" });
      for (const [i, code] of blocks.entries()) {
        if (!live) return;
        const pre = code.parentElement!;
        const fig = document.createElement("figure");
        fig.className = "sv-mermaid";
        fig.dataset.testid = "sv-mermaid";
        try {
          const { svg } = await mermaid.render(`sv-mermaid-${++seq}`, code.textContent ?? "");
          fig.innerHTML = svg;
        } catch {
          fig.classList.add("sv-mermaid-error");
          fig.textContent = "This Mermaid diagram could not be drawn.";
        }
        const extra = actions?.(i + 1);
        if (extra) fig.append(extra);
        if (live) pre.replaceWith(fig);
      }
    });
    return () => {
      live = false;
    };
  }, [text, actions]);

  return <div ref={ref} className="sv-md" />;
}

/** A delta spec split at its `## ADDED / MODIFIED / REMOVED / RENAMED` headings, so each can be marked. */
export function splitDeltas(md: string): { op: string | null; text: string }[] {
  const parts: { op: string | null; text: string }[] = [];
  let cur: { op: string | null; lines: string[] } = { op: null, lines: [] };
  for (const line of md.split("\n")) {
    const m = /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\b/.exec(line);
    if (m) {
      if (cur.lines.join("").trim()) parts.push({ op: cur.op, text: cur.lines.join("\n") });
      cur = { op: m[1]!, lines: [line] };
    } else cur.lines.push(line);
  }
  if (cur.lines.join("").trim()) parts.push({ op: cur.op, text: cur.lines.join("\n") });
  return parts;
}
