import { useEffect, useRef, useState } from "react";

function Dialog(props: { title: string; onClose: () => void; onSubmit: () => void; children: React.ReactNode; ok: string; canSubmit: boolean }) {
  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <form
        className="sv-picker sv-dialog"
        role="dialog"
        aria-label={props.title}
        onSubmit={(e) => {
          e.preventDefault();
          if (props.canSubmit) props.onSubmit();
        }}
        onKeyDown={(e) => e.key === "Escape" && props.onClose()}
      >
        <div className="sv-picker-title">{props.title}</div>
        <div className="sv-dialog-body">{props.children}</div>
        <div className="sv-dialog-actions">
          <button type="button" className="sv-btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="sv-btn sv-btn-primary" disabled={!props.canSubmit}>
            {props.ok}
          </button>
        </div>
      </form>
    </div>
  );
}

function useFocus() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

export function FeatureDialog(props: { count: number; onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const ref = useFocus();
  return (
    <Dialog
      title={`New Feature from ${props.count} modules`}
      ok="Make Feature"
      canSubmit={!!name.trim()}
      onClose={props.onClose}
      onSubmit={() => props.onCreate(name.trim())}
    >
      <label>
        Name
        <input ref={ref} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </Dialog>
  );
}

export function GapDialog(props: {
  count: number;
  milestones: string[];
  onClose: () => void;
  onCreate: (g: { title: string; intent: string; milestone: string }) => void;
}) {
  const [title, setTitle] = useState("");
  const [intent, setIntent] = useState("");
  const [milestone, setMilestone] = useState(props.milestones[0] ?? "");
  const ref = useFocus();
  return (
    <Dialog
      title={`New Gap from ${props.count} modules`}
      ok="Make Gap"
      canSubmit={!!title.trim()}
      onClose={props.onClose}
      onSubmit={() => props.onCreate({ title: title.trim(), intent: intent.trim(), milestone: milestone.trim() })}
    >
      <label>
        Title
        <input ref={ref} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Intent
        <textarea rows={3} value={intent} onChange={(e) => setIntent(e.target.value)} />
      </label>
      <label>
        Milestone
        <input list="sv-milestones" value={milestone} onChange={(e) => setMilestone(e.target.value)} />
        <datalist id="sv-milestones">
          {props.milestones.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
    </Dialog>
  );
}

/** Leaving a View with unsaved changes: Save, Don't save (throw the draft away) or Cancel (stay). */
export function LeaveDialog(props: { name: string; onSave: () => void; onDontSave: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div
        className="sv-picker sv-dialog"
        role="alertdialog"
        aria-label="Unsaved changes"
        data-testid="sv-leave"
        onKeyDown={(e) => e.key === "Escape" && props.onCancel()}
      >
        <div className="sv-picker-title">Save changes to {props.name}?</div>
        <div className="sv-dialog-actions">
          <button type="button" className="sv-btn" onClick={props.onCancel}>
            Cancel
          </button>
          <button type="button" className="sv-btn" onClick={props.onDontSave}>
            Don't save
          </button>
          <button type="button" ref={ref} className="sv-btn sv-btn-primary" onClick={props.onSave}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
