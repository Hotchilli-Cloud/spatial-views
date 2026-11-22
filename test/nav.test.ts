import { describe, expect, it } from "vitest";
import { docName, homeOf, navKey, parseHash, routeHash } from "../src/app/nav.js";

describe("hash routes", () => {
  it("writes #/view/<id> and #/view/<id>/doc/<path>, and reads them back", () => {
    expect(routeHash(["system-overview", "api"], null)).toBe("#/view/api");
    expect(routeHash(["api"], { path: "specs/prd/checkout.md", name: "Checkout" })).toBe("#/view/api/doc/specs%2Fprd%2Fcheckout.md");
    expect(parseHash("#/view/api/doc/specs%2Fprd%2Fcheckout.md")).toEqual({ view: "api", doc: "specs/prd/checkout.md" });
    expect(parseHash("#/view/api")).toEqual({ view: "api" });
    expect(parseHash("#/doc/specs%2Fprd%2Fcheckout.md")).toEqual({ doc: "specs/prd/checkout.md" });
    expect(parseHash("#/doc/specs/prd/checkout.md")).toEqual({ doc: "specs/prd/checkout.md" });
  });
  it("still reads the old trail form, and nothing as nothing", () => {
    expect(parseHash("#/high-level/auth-service")).toEqual({ trail: ["high-level", "auth-service"] });
    expect(parseHash("#/shop")).toEqual({ trail: ["shop"] });
    expect(parseHash("")).toBeNull();
    expect(parseHash("#/")).toBeNull();
  });
  it("home is the System Overview, else the high-level View, else the first", () => {
    expect(homeOf([{ id: "a", type: "repo" }, { id: "hl", type: "high-level" }, { id: "system-overview", type: "high-level" }])?.id).toBe("system-overview");
    expect(homeOf([{ id: "a", type: "repo" }, { id: "hl", type: "high-level" }])?.id).toBe("hl");
    expect(homeOf([{ id: "a", type: "repo" }])?.id).toBe("a");
  });
  it("Alt+Left, Alt+Right and Backspace; not with Ctrl, Cmd or Shift", () => {
    const k = (key: string, m: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) =>
      navKey({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...m });
    expect(k("ArrowLeft", { altKey: true })).toBe("back");
    expect(k("ArrowRight", { altKey: true })).toBe("forward");
    expect(k("Backspace")).toBe("back");
    expect(k("ArrowLeft")).toBeNull();
    expect(k("Backspace", { ctrlKey: true })).toBeNull();
    expect(docName("docs/architecture.md")).toBe("architecture");
  });
});
