import type { View, ViewSummary } from "./schema.js";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The XML the AI reads for a View. A linked module carries LinkedView (the id)
 * and LinkedViewName; a link to a View that no longer exists says Missing="true".
 */
export function viewToXml(view: View, all: readonly ViewSummary[] = []): string {
  const byId = new Map(view.modules.map((m) => [m.id, m.name]));
  const lines = [`<View Id="${esc(view.id)}" Name="${esc(view.name)}" Type="${esc(view.type)}">`];
  for (const m of view.modules) {
    let link = "";
    if (m.linked_view_id) {
      const target = all.find((v) => v.id === m.linked_view_id);
      link = ` LinkedView="${esc(m.linked_view_id)}"` +
        (target ? ` LinkedViewName="${esc(target.name)}"` : ` Missing="true"`);
    }
    const outs = view.connections.filter((c) => c.from === m.id);
    if (outs.length === 0) {
      lines.push(`  <Module Id="${esc(m.id)}" Name="${esc(m.name)}"${link}/>`);
      continue;
    }
    lines.push(`  <Module Id="${esc(m.id)}" Name="${esc(m.name)}"${link}>`);
    for (const c of outs) {
      const label = c.label ? ` Value="${esc(c.label)}"` : "";
      lines.push(`    <Connection GoTo="${esc(byId.get(c.to) ?? c.to)}"${label}/>`);
    }
    lines.push(`  </Module>`);
  }
  lines.push(`</View>`);
  return lines.join("\n");
}
