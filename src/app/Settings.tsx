import type { Settings } from "../core/schema.js";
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
}) {
  const s = props.settings;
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
      </section>
    </>
  );
}
