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
 * Lanes come first; a module says its Lane, and a connection across lanes says
 * Dependency="true". A sequence View lists Participants, then its Messages in order.
 */
export function viewToXml(view: View, all: readonly ViewSummary[] = [], indent = ""): string {
  const byId = new Map(view.modules.map((m) => [m.id, m.name]));
  const laneOf = new Map(view.modules.map((m) => [m.id, m.lane]));
  const laneName = new Map((view.lanes ?? []).map((l) => [l.id, l.label]));
  const seq = view.kind === "sequence";
  const i = indent;
  const lines = [
    `${i}<View${attr("Id", view.id)}${attr("Name", view.name)}${attr("Type", view.type)}${seq ? ` Kind="sequence"` : ""}${view.draft ? ` Draft="true"` : ""}>`,
  ];
  for (const l of view.lanes ?? []) {
    const names = view.modules.filter((m) => m.lane === l.id).map((m) => m.name).join(", ");
    lines.push(`${i}  <Lane${attr("Id", l.id)}${attr("Label", l.label)}${attr("Modules", names)}/>`);
  }
  for (const m of view.modules) {
    const outs = view.connections.filter((c) => c.from === m.id);
    const tag = seq ? "Participant" : "Module";
    const open = `${i}  <${tag}${attr("Id", m.id)}${attr("Name", m.name)}${attr("Type", m.type)}${attr("Lane", m.lane ? (laneName.get(m.lane) ?? m.lane) : undefined)}${linkAttrs(m, all)}`;
    const body: string[] = [];
    if (m.description) body.push(`${i}    <Description>${esc(m.description)}</Description>`);
    for (const f of m.files ?? []) body.push(`${i}    <File${attr("Path", f)}/>`);
    for (const c of outs) {
      const a = laneOf.get(c.from);
      const b = laneOf.get(c.to);
      const dep = a && b && a !== b ? ` Dependency="true"${attr("ToLane", laneName.get(b) ?? b)}` : "";
      body.push(`${i}    <Connection${attr("GoTo", byId.get(c.to) ?? c.to)}${attr("Value", c.label)}${dep}/>`);
    }
    if (body.length === 0) lines.push(`${open}/>`);
    else lines.push(`${open}>`, ...body, `${i}  </${tag}>`);
  }
  (view.messages ?? []).forEach((msg, n) => {
    const a = `${attr("Order", String(n + 1))}${attr("From", byId.get(msg.from) ?? msg.from)}${attr("To", byId.get(msg.to) ?? msg.to)}${attr("Kind", msg.kind)}`;
    lines.push(msg.text ? `${i}  <Message${a}>${esc(msg.text)}</Message>` : `${i}  <Message${a}/>`);
  });
  for (const f of view.features ?? []) {
    const names = f.module_ids.map((id) => byId.get(id) ?? id).join(", ");
    lines.push(`${i}  <Feature${attr("Id", f.id)}${attr("Name", f.name)}${attr("Modules", names)}/>`);
  }
  lines.push(`${i}</View>`);
  return lines.join("\n");
}
