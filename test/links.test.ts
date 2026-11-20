import { describe, expect, it } from "vitest";
import { UndoStack } from "../src/core/history.js";
import { filterViews, LinkError, linkModule, linkState, newSubView, slugId, unlinkModule } from "../src/core/links.js";
import { summarize, ViewSchema, type View } from "../src/core/schema.js";

const top = (): View => ({
  id: "high-level",
  name: "High Level",
  type: "high-level",
  modules: [
    { id: "api", name: "API Gateway", x: 0, y: 0 },
    { id: "auth", name: "Auth Service", x: 200, y: 0 },
  ],
  connections: [{ id: "c1", from: "api", to: "auth" }],
});
const authView: View = { id: "auth-service", name: "Auth Service", type: "sub-view", modules: [], connections: [] };
const billing: View = { id: "billing", name: "Billing", type: "repo", modules: [], connections: [] };

describe("module to sub-view links", () => {
  it("links a module, and leaves the input View untouched", () => {
    const before = top();
    const after = linkModule(before, "auth", "auth-service");
    expect(after.modules.find((m) => m.id === "auth")?.linked_view_id).toBe("auth-service");
    expect(before.modules.find((m) => m.id === "auth")?.linked_view_id).toBeUndefined();
    expect(after.modules.find((m) => m.id === "api")?.linked_view_id).toBeUndefined();
  });

  it("changes a link by linking again", () => {
    const after = linkModule(linkModule(top(), "auth", "auth-service"), "auth", "billing");
    expect(after.modules.find((m) => m.id === "auth")?.linked_view_id).toBe("billing");
  });

  it("removes a link, and removing a missing link is a no-op", () => {
    const linked = linkModule(top(), "auth", "auth-service");
    const removed = unlinkModule(linked, "auth");
    expect(removed.modules.find((m) => m.id === "auth")).toEqual({ id: "auth", name: "Auth Service", x: 200, y: 0 });
    expect(unlinkModule(removed, "auth")).toEqual(removed);
  });

  it("refuses an unknown module, an empty target and a link to its own View", () => {
    expect(() => linkModule(top(), "nope", "billing")).toThrow(LinkError);
    expect(() => linkModule(top(), "auth", "")).toThrow(LinkError);
    expect(() => linkModule(top(), "auth", "high-level")).toThrow(LinkError);
    expect(() => unlinkModule(top(), "nope")).toThrow(LinkError);
  });

  it("reports none, linked (with the target's name) and missing", () => {
    const all = [top(), authView, billing].map(summarize);
    const linked = linkModule(top(), "auth", "auth-service");
    expect(linkState(linked.modules[0]!, all)).toEqual({ kind: "none" });
    expect(linkState(linked.modules[1]!, all)).toEqual({ kind: "linked", view: summarize(authView) });
    const dangling = linkModule(top(), "auth", "deleted-view");
    expect(linkState(dangling.modules[1]!, all)).toEqual({ kind: "missing", view_id: "deleted-view" });
  });

  it("+ New sub-view makes an empty View named after the module, with a unique id, and links it", () => {
    const { parent, child } = newSubView(top(), "auth", ["auth-service"]);
    expect(child).toEqual({ id: "auth-service-2", name: "Auth Service", type: "sub-view", modules: [], connections: [] });
    expect(parent.modules.find((m) => m.id === "auth")?.linked_view_id).toBe("auth-service-2");
    expect(ViewSchema.parse(child)).toEqual(child);
  });

  it("makes file-safe ids", () => {
    expect(slugId("  Orders / Payments!! ", [])).toBe("orders-payments");
    expect(slugId("***", [])).toBe("view");
  });

  it("searches the picker list by name or id, without the current View", () => {
    const all = [top(), authView, billing].map(summarize);
    expect(filterViews(all, "", "high-level").map((v) => v.id)).toEqual(["auth-service", "billing"]);
    expect(filterViews(all, "BILL").map((v) => v.id)).toEqual(["billing"]);
    expect(filterViews(all, "auth-s").map((v) => v.id)).toEqual(["auth-service"]);
  });

  it("undo brings back the View from before link, change and remove", () => {
    const undo = new UndoStack<View>();
    let v = top();
    for (const step of [
      (x: View) => linkModule(x, "auth", "auth-service"),
      (x: View) => linkModule(x, "auth", "billing"),
      (x: View) => unlinkModule(x, "auth"),
    ]) {
      undo.push(v);
      v = step(v);
    }
    expect(v.modules[1]?.linked_view_id).toBeUndefined();
    v = undo.pop()!;
    expect(v.modules[1]?.linked_view_id).toBe("billing");
    v = undo.pop()!;
    expect(v.modules[1]?.linked_view_id).toBe("auth-service");
    v = undo.pop()!;
    expect(v.modules[1]?.linked_view_id).toBeUndefined();
    expect(undo.pop()).toBeUndefined();
  });
});
