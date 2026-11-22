import { useEffect, useRef, useState } from "react";
import type { Connection, Module, Pin, View, ViewType } from "../core/schema.js";
import type { ModuleType, PropertyDef } from "../core/types.js";
import { alignModules, type Align } from "./guides.js";
import { TypeIcon } from "./TypeIcon.js";

/**
 * The Properties panel, on the right: the selected module (name, type,
 * description, its type's properties, file pointers, pinned docs) or the
 * selected connection (label, route). Every edit applies at once and can be
 * undone; typing in one field is one undo step.
 */

type Value = string | number | boolean;

export interface PropertiesProps {
  view: View;
  module?: Module;
  connection?: Connection;
  /** More than one module selected: they can be aligned. */
  many?: Module[];
  types: ModuleType[];
  pins: Pin[];
  /** Every doc path that can be pinned (docs/ and OpenSpec). */
  docPaths: string[];
  /** Save a change to the View. `field` groups the edits to one field into one undo step. */
  onChange: (next: View, field?: string) => void;
  /** The field being edited lost focus: the next edit is a new undo step. */
  onFieldDone: () => void;
  onPin: (path: string, pinned: boolean) => void;
  onOpenDoc: (path: string) => void;
  /** Open the View's version history. */
  onHistory?: () => void;
  onDeleteConnection: (id: string) => void;
  /** Collapse the panel. */
  onClose: () => void;
}

const VIEW_TYPES: [ViewType, string][] = [
  ["high-level", "System Overview"],
  ["repo", "Repo"],
  ["sub-view", "Sub View"],
  ["feature", "Feature"],
];

const ALIGN: [Align, string][] = [
  ["left", "Left"],
  ["center", "Centre"],
  ["right", "Right"],
  ["top", "Top"],
  ["middle", "Middle"],
  ["bottom", "Bottom"],
];

/** A text field that applies as you type (debounced) and on Enter or blur. */
function LiveText(props: {
  label: string;
  value: string;
  multiline?: boolean;
  required?: boolean;
  placeholder?: string;
  testid?: string;
  inputType?: string;
  onApply: (v: string) => void;
  onDone: () => void;
}) {
  const [text, setText] = useState(props.value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focused = useRef(false);
  // Follow outside changes (undo, the AI) unless the field is being typed in.
  useEffect(() => {
    if (!focused.current) setText(props.value);
  }, [props.value]);
  const apply = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (props.required && !v.trim()) return;
    if (v !== props.value) props.onApply(v);
  };
  const common = {
    value: text,
    placeholder: props.placeholder,
    "data-testid": props.testid,
    "aria-label": props.label,
    onFocus: () => (focused.current = true),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const v = e.target.value;
      setText(v);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => apply(v), 350);
    },
    onBlur: () => {
      focused.current = false;
      apply(text);
      if (props.required && !text.trim()) setText(props.value);
      props.onDone();
    },
  };
  return (
    <label className="sv-field">
      <span>{props.label}</span>
      {props.multiline ? (
        <textarea rows={3} {...common} />
      ) : (
        <input
          type={props.inputType ?? "text"}
          {...common}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            if (e.key === "Escape") (setText(props.value), (e.currentTarget as HTMLInputElement).blur());
          }}
        />
      )}
    </label>
  );
}

function PropertyField(props: { def: PropertyDef; value: Value | undefined; onApply: (v: Value | undefined) => void; onDone: () => void }) {
  const { def } = props;
  // Shown at once, before the save comes back.
  const [local, setLocal] = useState<Value | undefined>(props.value);
  useEffect(() => setLocal(props.value), [props.value]);
  const label = def.label ?? def.name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  const testid = `sv-prop-${def.name}`;
  if (def.type === "boolean")
    return (
      <label className="sv-field sv-field-check">
        <input
          type="checkbox"
          data-testid={testid}
          checked={local === true || (local === undefined && def.default === true)}
          onChange={(e) => (setLocal(e.target.checked), props.onApply(e.target.checked), props.onDone())}
        />
        <span>{label}</span>
      </label>
    );
  if (def.type === "enum")
    return (
      <label className="sv-field">
        <span>{label}</span>
        <select
          data-testid={testid}
          value={local === undefined ? "" : String(local)}
          onChange={(e) => (setLocal(e.target.value || undefined), props.onApply(e.target.value || undefined), props.onDone())}
        >
          <option value="">{def.default !== undefined ? `${def.default} (default)` : "-"}</option>
          {(def.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <LiveText
      label={label}
      testid={testid}
      value={props.value === undefined ? "" : String(props.value)}
      placeholder={def.default !== undefined ? String(def.default) : undefined}
      multiline={def.type === "text"}
      inputType={def.type === "number" ? "number" : def.type === "url" ? "url" : "text"}
      onApply={(v) => {
        if (!v.trim()) return props.onApply(undefined);
        if (def.type === "number") {
          const n = Number(v);
          if (Number.isFinite(n)) props.onApply(n);
          return;
        }
        props.onApply(v);
      }}
      onDone={props.onDone}
    />
  );
}

function withModule(view: View, id: string, change: (m: Module) => Module): View {
  return { ...view, modules: view.modules.map((m) => (m.id === id ? change(m) : m)) };
}

export function Properties(p: PropertiesProps & { size?: (id: string) => { w: number; h: number } }) {
  const [newFile, setNewFile] = useState("");
  const [pinPick, setPinPick] = useState("");
  const head = (title: string, icon?: React.ReactNode) => (
    <div className="sv-props-head">
      {icon}
      <h2>{title}</h2>
      <button type="button" className="sv-icon-btn" aria-label="Hide properties" onClick={p.onClose}>
        ›
      </button>
    </div>
  );

  if (p.many && p.many.length > 1) {
    const ids = p.many.map((m) => m.id);
    return (
      <aside className="sv-props" aria-label="Properties" data-testid="sv-props">
        {head(`${p.many.length} modules`)}
        <div className="sv-field">
          <span>Align</span>
          <div className="sv-align" role="group" aria-label="Align">
            {ALIGN.map(([how, label]) => (
              <button
                key={how}
                type="button"
                className="sv-btn"
                onClick={() => p.onChange(alignModules(p.view, ids, how, p.size ?? (() => ({ w: 160, h: 44 }))))}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </aside>
    );
  }

  if (!p.module && !p.connection) {
    const v = p.view;
    return (
      <aside className="sv-props" aria-label="Properties" data-testid="sv-props">
        {head("View")}
        <LiveText
          key={`view-name-${v.id}`}
          label="Name"
          testid="sv-prop-view-name"
          required
          value={v.name}
          onApply={(name) => p.onChange({ ...v, name: name.trim() }, `view-name:${v.id}`)}
          onDone={p.onFieldDone}
        />
        <label className="sv-field">
          <span>Kind</span>
          <select data-testid="sv-prop-view-type" value={v.type} onChange={(e) => p.onChange({ ...v, type: e.target.value as ViewType })}>
            {VIEW_TYPES.map(([t, label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="sv-props-sub">
          {v.modules.length} modules, {v.connections.length} connections
        </p>
        {p.onHistory && (
          <button type="button" className="sv-btn" onClick={p.onHistory} data-testid="sv-prop-history">
            Version history
          </button>
        )}
      </aside>
    );
  }

  if (p.connection) {
    const c = p.connection;
    const name = (id: string) => p.view.modules.find((m) => m.id === id)?.name ?? id;
    const setConn = (patch: (c: Connection) => Connection, field?: string) =>
      p.onChange({ ...p.view, connections: p.view.connections.map((x) => (x.id === c.id ? patch(x) : x)) }, field);
    return (
      <aside className="sv-props" aria-label="Properties" data-testid="sv-props">
        {head("Connection")}
        <p className="sv-props-sub">
          {name(c.from)} → {name(c.to)}
        </p>
        <LiveText
          key={`label-${c.id}`}
          label="Label"
          testid="sv-prop-label"
          value={c.label ?? ""}
          placeholder="e.g. https, order.created, reads"
          onApply={(v) =>
            setConn((x) => {
              const { label: _l, ...rest } = x;
              return v.trim() ? { ...rest, label: v.trim() } : rest;
            }, `label:${c.id}`)
          }
          onDone={p.onFieldDone}
        />
        <div className="sv-field">
          <span>Route</span>
          <div className="sv-props-row">
            <span className="sv-muted">{c.bends?.length ? `${c.bends.length} bend${c.bends.length === 1 ? "" : "s"}` : "Automatic"}</span>
            {!!c.bends?.length && (
              <button
                type="button"
                className="sv-btn"
                onClick={() =>
                  setConn((x) => {
                    const { bends: _b, ...rest } = x;
                    return rest;
                  })
                }
              >
                Reset route
              </button>
            )}
          </div>
        </div>
        <div className="sv-props-foot">
          <button type="button" className="sv-btn sv-btn-danger" onClick={() => p.onDeleteConnection(c.id)}>
            Delete connection
          </button>
        </div>
      </aside>
    );
  }

  const m = p.module!;
  const type = m.type ? p.types.find((t) => t.id === m.type) : undefined;
  const set = (change: (x: Module) => Module, field?: string) => p.onChange(withModule(p.view, m.id, change), field);
  const values = m.properties ?? {};
  const setProp = (name: string, v: Value | undefined) =>
    set((x) => {
      const props = { ...(x.properties ?? {}) };
      if (v === undefined) delete props[name];
      else props[name] = v;
      const { properties: _p, ...rest } = x;
      return Object.keys(props).length ? { ...rest, properties: props } : rest;
    }, `prop:${m.id}:${name}`);
  const declared = new Set(type?.properties.map((d) => d.name) ?? []);
  const extra = Object.keys(values).filter((k) => !declared.has(k));
  const pinned = p.pins.filter((x) => x.kind === "module" && x.view_id === p.view.id && x.module_id === m.id).map((x) => x.path);
  const pinnable = p.docPaths.filter((d) => !pinned.includes(d));

  return (
    <aside className="sv-props" aria-label="Properties" data-testid="sv-props">
      {head(
        m.name,
        type && (
          <span className={`sv-type-icon sv-tone-${type.color}`}>
            <TypeIcon name={type.icon} size={15} />
          </span>
        ),
      )}
      <LiveText
        key={`name-${m.id}`}
        label="Name"
        testid="sv-prop-name"
        required
        value={m.name}
        onApply={(v) => set((x) => ({ ...x, name: v.trim() }), `name:${m.id}`)}
        onDone={p.onFieldDone}
      />
      <label className="sv-field">
        <span>Type</span>
        <select
          data-testid="sv-prop-type"
          value={m.type ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            set((x) => {
              const { type: _t, ...rest } = x;
              return v ? { ...rest, type: v } : rest;
            });
          }}
        >
          <option value="">No type</option>
          {p.types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
          {m.type && !type && <option value={m.type}>{m.type} (unknown)</option>}
        </select>
      </label>
      <LiveText
        key={`desc-${m.id}`}
        label="Description"
        testid="sv-prop-description"
        multiline
        value={m.description ?? ""}
        onApply={(v) =>
          set((x) => {
            const { description: _d, ...rest } = x;
            return v.trim() ? { ...rest, description: v } : rest;
          }, `desc:${m.id}`)
        }
        onDone={p.onFieldDone}
      />

      {(type?.properties.length ?? 0) + extra.length > 0 && (
        <section className="sv-props-section">
          <h3>{type ? `${type.name} properties` : "Properties"}</h3>
          {type?.properties.map((d) => (
            <PropertyField key={`${m.id}-${d.name}`} def={d} value={values[d.name]} onApply={(v) => setProp(d.name, v)} onDone={p.onFieldDone} />
          ))}
          {extra.map((k) => (
            <PropertyField
              key={`${m.id}-x-${k}`}
              def={{ name: k, type: "string", label: k }}
              value={values[k]}
              onApply={(v) => setProp(k, v)}
              onDone={p.onFieldDone}
            />
          ))}
        </section>
      )}

      <section className="sv-props-section">
        <h3>Files</h3>
        <ul className="sv-props-list" data-testid="sv-prop-files">
          {(m.files ?? []).map((f) => (
            <li key={f}>
              <code title={f}>{f}</code>
              <button
                type="button"
                className="sv-icon-btn"
                aria-label={`Remove ${f}`}
                onClick={() =>
                  set((x) => {
                    const files = (x.files ?? []).filter((y) => y !== f);
                    const { files: _f, ...rest } = x;
                    return files.length ? { ...rest, files } : rest;
                  })
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <form
          className="sv-props-row"
          onSubmit={(e) => {
            e.preventDefault();
            const f = newFile.trim();
            if (!f) return;
            set((x) => (x.files?.includes(f) ? x : { ...x, files: [...(x.files ?? []), f] }));
            setNewFile("");
          }}
        >
          <input aria-label="Add a file" placeholder="src/api/server.ts" value={newFile} onChange={(e) => setNewFile(e.target.value)} />
          <button type="submit" className="sv-btn" disabled={!newFile.trim()}>
            Add
          </button>
        </form>
      </section>

      <section className="sv-props-section">
        <h3>Pinned docs</h3>
        <ul className="sv-props-list" data-testid="sv-prop-docs">
          {pinned.map((d) => (
            <li key={d}>
              <button type="button" className="sv-link-btn" onClick={() => p.onOpenDoc(d)} title={d}>
                {d}
              </button>
              <button type="button" className="sv-icon-btn" aria-label={`Unpin ${d}`} onClick={() => p.onPin(d, false)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        {pinnable.length > 0 && (
          <div className="sv-props-row">
            <select aria-label="Pin a doc" value={pinPick} onChange={(e) => setPinPick(e.target.value)}>
              <option value="">Pin a doc…</option>
              {pinnable.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <button type="button" className="sv-btn" disabled={!pinPick} onClick={() => (p.onPin(pinPick, true), setPinPick(""))}>
              Pin
            </button>
          </div>
        )}
      </section>
    </aside>
  );
}
