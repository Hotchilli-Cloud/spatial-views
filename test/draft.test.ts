import { describe, expect, it } from "vitest";
import { addChild, arrived, discard, edit, isDirty, openDraft, pinOp, pinsWith } from "../src/app/draft.js";
import type { Pin, View } from "../src/core/schema.js";

const base: View = {
  id: "hl",
  name: "High Level",
  type: "high-level",
  modules: [{ id: "a", name: "A", x: 0, y: 0 }],
  connections: [],
} as View;
const moved: View = { ...base, modules: [{ id: "a", name: "A", x: 40, y: 0 }] };
const byAi: View = { ...base, name: "High Level (AI)" };
const pin: Pin = { path: "docs/a.md", kind: "module", view_id: "hl", module_id: "a" };

describe("save model: the human draft", () => {
  it("an edit makes the draft dirty; the saved copy is untouched", () => {
    const d = edit(openDraft(base), moved);
    expect(isDirty(d)).toBe(true);
    expect(d.saved).toBe(base);
    expect(isDirty(edit(d, base))).toBe(false);
  });

  it("discard throws the draft away (sub views and pins too)", () => {
    const d = pinOp(addChild(edit(openDraft(base), moved), { ...base, id: "child" }), { pin, add: true });
    expect(isDirty(d)).toBe(true);
    const gone = discard(d);
    expect(isDirty(gone)).toBe(false);
    expect(gone.view).toBe(base);
  });

  it("pins: ops show on top of the store, and undoing one drops it", () => {
    let d = pinOp(openDraft(base), { pin, add: true });
    expect(pinsWith([], d.pins)).toEqual([pin]);
    d = pinOp(d, { pin, add: false });
    expect(d.pins).toEqual([]);
    expect(pinsWith([pin], [{ pin, add: false }])).toEqual([]);
  });

  it("an AI change with no draft open just shows", () => {
    const d = arrived(openDraft(base), byAi);
    expect(d.view).toBe(byAi);
    expect(d.remote).toBeNull();
  });

  it("an AI change over a draft is held as remote, never merged", () => {
    const d = arrived(edit(openDraft(base), moved), byAi);
    expect(d.view).toBe(moved);
    expect(d.remote).toBe(byAi);
    expect(discard(d).view).toBe(byAi); // Reload: the AI's version, the draft gone
  });

  it("our own save coming back is not a conflict", () => {
    const d = arrived(edit(openDraft(base), moved), structuredClone(moved));
    expect(d.remote).toBeNull();
    expect(isDirty(d)).toBe(false);
  });

  it("ignores other Views", () => {
    const d = edit(openDraft(base), moved);
    expect(arrived(d, { ...byAi, id: "other" })).toBe(d);
  });
});
