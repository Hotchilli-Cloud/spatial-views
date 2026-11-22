import { useEffect, useState } from "react";
import { api, type StorageInfo, type StorageKind } from "./api.js";
import type { Settings } from "../core/schema.js";
import type { Toolbox } from "../core/types.js";
import { TypeIcon } from "./TypeIcon.js";
import type { ThemePref } from "./theme.js";

const CHOICES: { value: ThemePref; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function SettingsPanel(props: {
  pref: ThemePref;
  onPref: (p: ThemePref) => void;
  settings: Settings | null;
  onChange: (patch: Partial<Settings>) => void;
  /** The toolboxes (built-in, user, project), each one switched on or off here. */
  toolbox?: Toolbox | null;
  /** Open the user's toolboxes folder (~/SpatialViews/toolboxes) in the file manager. */
  onOpenFolder?: () => void;
  /** The open flow View's lanes, top to bottom; absent on a sequence View or with no View. */
  lanes?: readonly string[];
  onLanes?: (labels: string[]) => void;
}) {
  const s = props.settings;
  const [lane, setLane] = useState("");
  const lanes = props.lanes;
  const addLane = () => {
    const label = lane.trim();
    if (!label || !lanes || !props.onLanes) return;
    props.onLanes([...lanes, label]);
    setLane("");
  };
  return (
    <>
      <section className="sv-section">
        <h3 id="sv-theme-label">Theme</h3>
        <div className="sv-segmented" role="radiogroup" aria-labelledby="sv-theme-label">
          {CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={props.pref === c.value}
              className={`sv-segment${props.pref === c.value ? " is-on" : ""}`}
              onClick={() => props.onPref(c.value)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </section>
      <section className="sv-section sv-settings">
        <h3 id="sv-ai-label">AI changes</h3>
        <fieldset aria-labelledby="sv-ai-label">
          <label>
            <input
              type="radio"
              name="ai_changes"
              checked={s?.ai_changes !== "direct"}
              onChange={() => props.onChange({ ai_changes: "approval" })}
            />
            Need approval
          </label>
          <label>
            <input type="radio" name="ai_changes" checked={s?.ai_changes === "direct"} onChange={() => props.onChange({ ai_changes: "direct" })} />
            Apply directly
          </label>
        </fieldset>
        <label>
          <input type="checkbox" checked={s?.follow !== false} onChange={(e) => props.onChange({ follow: e.target.checked })} />
          Follow the AI on the canvas
        </label>
        <label className="sv-settings-row">
          Versions per View
          <select
            aria-label="Versions per View"
            data-testid="sv-keep-versions"
            value={s?.keep_versions ?? ""}
            onChange={(e) => props.onChange({ keep_versions: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Keep all</option>
            {[...new Set([50, 200, 1000, ...(s?.keep_versions ? [s.keep_versions] : [])])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>
                Last {n}, plus named
              </option>
            ))}
          </select>
        </label>
      </section>
      {!!props.toolbox?.toolboxes.length && (
        <section className="sv-section sv-settings" aria-label="Toolboxes" data-testid="sv-settings-toolboxes">
          <h3>Toolboxes</h3>
          {props.toolbox.toolboxes.map((t) => {
            const off = new Set(s?.disabled_toolboxes ?? []);
            return (
              <label key={t.id} title={t.files.join("\n")}>
                <input
                  type="checkbox"
                  data-toolbox={t.id}
                  checked={!off.has(t.id)}
                  onChange={(e) => {
                    if (e.target.checked) off.delete(t.id);
                    else off.add(t.id);
                    props.onChange({ disabled_toolboxes: [...off] });
                  }}
                />
                <TypeIcon name={t.icon} {...(t.icon_svg ? { src: t.icon_svg } : {})} size={15} />
                {t.name}
                {t.source !== "built-in" && <span className="sv-settings-src">{t.source}</span>}
              </label>
            );
          })}
          {props.toolbox.errors.map((e, i) => (
            <div key={i} className="sv-settings-error" role="alert">
              {`${e.file}${e.line ? `:${e.line}` : ""}: ${e.message}`}
            </div>
          ))}
          {props.onOpenFolder && (
            <button type="button" className="sv-btn" data-testid="sv-open-toolboxes" onClick={props.onOpenFolder}>
              Open toolboxes folder
            </button>
          )}
        </section>
      )}
      <section className="sv-section sv-settings" aria-label="Project">
        <h3>Project</h3>
        <label className="sv-settings-row">
          Spec format
          <select
            aria-label="Spec format"
            data-testid="sv-spec-format"
            value={s?.spec_format ?? "spatial-views"}
            onChange={(e) => props.onChange({ spec_format: e.target.value as Settings["spec_format"] })}
          >
            <option value="spatial-views">Spatial Views Spec (PRD, MDD, Gap)</option>
            <option value="openspec">OpenSpec (specs and changes)</option>
          </select>
        </label>
      </section>
      <StorageSettings />
      {lanes && props.onLanes && (
        <section className="sv-section" aria-label="Lanes" data-testid="sv-lanes-settings">
          <h3>Lanes on this View</h3>
          {lanes.map((l, i) => (
            <div key={`${l}-${i}`} className="sv-lane-row">
              <span>{l}</span>
              <button type="button" aria-label={`Remove lane ${l}`} onClick={() => props.onLanes!(lanes.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <form
            className="sv-lane-row"
            onSubmit={(e) => {
              e.preventDefault();
              addLane();
            }}
          >
            <input aria-label="Lane name" placeholder="Lane name" value={lane} onChange={(e) => setLane(e.target.value)} />
            <button type="submit" className="sv-btn" disabled={!lane.trim()}>
              Add lane
            </button>
          </form>
        </section>
      )}
    </>
  );
}

/** Settings → Storage: Folder (one person) or Postgres (teams). Used from the next start. */
export function StorageSettings() {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [kind, setKind] = useState<StorageKind>("folder");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api.storage().then(
      (i) => (setInfo(i), setKind(i.kind)),
      () => setInfo(null),
    );
  }, []);
  if (!info) return null;
  const locked = info.from === "env";
  const dirty = kind !== info.kind || url.trim() !== "";
  const save = () =>
    void api.saveStorage({ kind, ...(kind === "postgres" && url.trim() ? { url: url.trim() } : {}) }).then(
      (i) => (setInfo(i), setKind(i.kind), setUrl(""), setError(null)),
      (e) => setError((e as Error).message),
    );
  return (
    <section className="sv-section sv-settings" aria-label="Storage" data-testid="sv-settings-storage">
      <h3>Storage</h3>
      {(["folder", "postgres"] as const).map((k) => (
        <label key={k}>
          <input type="radio" name="storage" disabled={locked} checked={kind === k} onChange={() => setKind(k)} />
          {k === "folder" ? "Folder" : "Postgres"}
        </label>
      ))}
      {kind === "postgres" && !locked && (
        <input
          type="password"
          className="sv-settings-url"
          aria-label="Database URL"
          autoComplete="off"
          spellCheck={false}
          placeholder={info.where ? `saved: ${info.where}` : "postgres://host:5432/db"}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      )}
      {locked && <div className="sv-settings-note">Set by SPATIAL_VIEWS_STORAGE{info.where ? ` (${info.where})` : ""}</div>}
      {!locked && dirty && (
        <button type="button" className="sv-btn" onClick={save}>
          Save
        </button>
      )}
      {info.running && info.running !== info.kind && !dirty && <div className="sv-settings-note">Restart Spatial Views to switch</div>}
      {error && <div className="sv-settings-note">{error}</div>}
    </section>
  );
}
