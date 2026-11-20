import type { Module, View, ViewSummary } from "./schema.js";

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Text as CDATA (a `]]>` inside is split so the XML stays well formed). */
export function cdata(s: string): string {
  return `<![CDATA[${s.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

export const attr = (name: string, value: string | undefined) =>
  value === undefined || value === "" ? "" : ` ${name}="${esc(value)}"`;

function linkAttrs(m: Module, all: readonly ViewSummary[]): string {
  if (!m.linked_view_id) return "";
  const target = all.find((v) => v.id === m.linked_view_id);
  return attr("LinkedView", m.linked_view_id) + (target ? attr("LinkedViewName", target.name) : ` Missing="true"`);
}

/**
 * The XML the AI reads for a View. A linked module carries LinkedView (the id)
 * and LinkedViewName; a link to a View that no longer exists says Missing="true".
 */
export function viewToXml(view: View, all: readonly ViewSummary[] = [], indent = ""): string {
  const byId = new Map(view.modules.map((m) => [m.id, m.name]));
  const i = indent;
  const lines = [
    `${i}<View${attr("Id", view.id)}${attr("Name", view.name)}${attr("Type", view.type)}${view.draft ? ` Draft="true"` : ""}>`,
  ];
  for (const m of view.modules) {
    const outs = view.connections.filter((c) => c.from === m.id);
    const open = `${i}  <Module${attr("Id", m.id)}${attr("Name", m.name)}${linkAttrs(m, all)}`;
    const body: string[] = [];
    if (m.description) body.push(`${i}    <Description>${esc(m.description)}</Description>`);
    for (const f of m.files ?? []) body.push(`${i}    <File${attr("Path", f)}/>`);
    for (const c of outs) body.push(`${i}    <Connection${attr("GoTo", byId.get(c.to) ?? c.to)}${attr("Value", c.label)}/>`);
    if (body.length === 0) lines.push(`${open}/>`);
    else lines.push(`${open}>`, ...body, `${i}  </Module>`);
  }
  for (const f of view.features ?? []) {
    const names = f.module_ids.map((id) => byId.get(id) ?? id).join(", ");
    lines.push(`${i}  <Feature${attr("Id", f.id)}${attr("Name", f.name)}${attr("Modules", names)}/>`);
  }
  lines.push(`${i}</View>`);
  return lines.join("\n");
}
