import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeModule } from "../src/core/edit.js";
import { addMessage, assignLane, isCrossLane, LANE_HEIGHT, laneAt, sequenceLayout, setLanes } from "../src/core/lanes.js";
import { jsonSchemas, ViewSchema, type View } from "../src/core/schema.js";
import { viewToXml } from "../src/core/xml.js";
import { harness, type Harness } from "./mcp-helpers.js";

const flow = (): View =>
  ViewSchema.parse({
    id: "hl",
    name: "High Level",
    type: "high-level",
    modules: [
      { id: "web", name: "Web", x: 0, y: 0 },
      { id: "api", name: "API", x: 240, y: 0 },
      { id: "worker", name: "Worker", x: 480, y: 500 },
    ],
    connections: [
      { id: "c1", from: "web", to: "api" },
      { id: "c2", from: "api", to: "worker", label: "order.created" },
    ],
  });

describe("lanes", () => {
  it("sets lanes from labels, assigns modules and moves them into the band", () => {
    let v = setLanes(flow(), ["Engineer A", { id: "b", label: "Engineer B" }]);
    expect(v.lanes).toEqual([{ id: "engineer-a", label: "Engineer A" }, { id: "b", label: "Engineer B" }]);
    v = assignLane(v, "web", "Engineer A");
    v = assignLane(v, "API", "engineer-a");
    v = assignLane(v, "worker", "b");
    expect(v.modules.map((m) => [m.lane, m.y])).toEqual([["engineer-a", 0], ["engineer-a", 0], ["b", LANE_HEIGHT + 70]]);
    expect(laneAt(v, 10)?.id).toBe("engineer-a");
    expect(laneAt(v, LANE_HEIGHT + 5)?.id).toBe("b");
    expect(laneAt(v, LANE_HEIGHT * 2 + 5)).toBeUndefined();
    expect(isCrossLane(v, v.connections[0]!)).toBe(false);
    expect(isCrossLane(v, v.connections[1]!)).toBe(true);
    expect(() => assignLane(v, "web", "nobody")).toThrow(/no lane/);
    expect(assignLane(v, "web", null).modules[0]!.lane).toBeUndefined();
  });

  it("drops a module's lane when its lane goes, and removes lanes with an empty list", () => {
    let v = assignLane(setLanes(flow(), ["A", "B"]), "web", "B");
    v = setLanes(v, ["A"]);
    expect(v.modules[0]!.lane).toBeUndefined();
    expect(setLanes(v, []).lanes).toBeUndefined();
    expect(() => setLanes(v, [" "])).toThrow();
    expect(() => setLanes(v, [{ id: "x", label: "1" }, { id: "x", label: "2" }])).toThrow(/twice/);
  });

  it("XML lists lanes, module lanes and cross-lane dependencies", () => {
    let v = setLanes(flow(), ["Engineer A", "Engineer B"]);
    v = assignLane(assignLane(assignLane(v, "web", "Engineer A"), "api", "Engineer A"), "worker", "Engineer B");
    const xml = viewToXml(v);
    expect(xml).toContain(`<Lane Id="engineer-a" Label="Engineer A" Modules="Web, API"/>`);
    expect(xml).toContain(`<Lane Id="engineer-b" Label="Engineer B" Modules="Worker"/>`);
    expect(xml).toContain(`<Module Id="api" Name="API" Lane="Engineer A">`);
    expect(xml).toContain(`<Connection GoTo="API"/>`);
    expect(xml).toContain(`<Connection GoTo="Worker" Value="order.created" Dependency="true" ToLane="Engineer B"/>`);
  });
});

const seqView = (): View =>
  ViewSchema.parse({
    id: "checkout",
    name: "Checkout",
    type: "sub-view",
    kind: "sequence",
    modules: [
      { id: "web", name: "Web", x: 0, y: 0 },
      { id: "api", name: "API", x: 0, y: 0 },
      { id: "worker", name: "Worker", x: 0, y: 0 },
    ],
    connections: [],
    messages: [],
  });

describe("sequence Views", () => {
  it("adds ordered messages, at the end or at a position", () => {
    let v = addMessage(seqView(), { from: "Web", to: "API", text: "POST /orders" }).view;
    v = addMessage(v, { from: "api", to: "worker", text: "order.created", kind: "async" }).view;
    v = addMessage(v, { from: "api", to: "web", text: "201", kind: "reply" }).view;
    v = addMessage(v, { from: "api", to: "api", text: "validate", at: 2 }).view;
    expect(v.messages!.map((m) => m.text)).toEqual(["POST /orders", "validate", "order.created", "201"]);
    expect(v.messages!.map((m) => m.id)).toEqual(["m1", "m4", "m2", "m3"]);
    expect(() => addMessage(flow(), { from: "web", to: "api", text: "x" })).toThrow(/not a sequence/);
    expect(() => addMessage(v, { from: "web", to: "nobody", text: "x" })).toThrow();
  });

  it("lays out participants left to right and messages top to bottom", () => {
    let v = addMessage(seqView(), { from: "web", to: "api", text: "a" }).view;
    v = addMessage(v, { from: "api", to: "worker", text: "b" }).view;
    const lay = sequenceLayout(v);
    expect(lay.participants.map((p) => p.x)).toEqual([0, 220, 440]);
    expect(lay.rows.map((r) => [r.fromX, r.toX])).toEqual([[0, 220], [220, 440]]);
    expect(lay.rows[1]!.y).toBeGreaterThan(lay.rows[0]!.y);
    expect(lay.height).toBeGreaterThan(lay.rows[1]!.y);
  });

  it("removing a participant takes its messages", () => {
    let v = addMessage(seqView(), { from: "web", to: "api", text: "a" }).view;
    v = addMessage(v, { from: "api", to: "worker", text: "b" }).view;
    expect(removeModule(v, "worker").messages!.map((m) => m.text)).toEqual(["a"]);
  });

  it("XML has Kind, Participants and ordered Messages", () => {
    let v = addMessage(seqView(), { from: "web", to: "api", text: "POST /orders" }).view;
    v = addMessage(v, { from: "api", to: "worker", text: "order <created>", kind: "async" }).view;
    const xml = viewToXml(v);
    expect(xml.split("\n")[0]).toBe(`<View Id="checkout" Name="Checkout" Type="sub-view" Kind="sequence">`);
    expect(xml).toContain(`<Participant Id="web" Name="Web"/>`);
    expect(xml).toContain(`<Message Order="1" From="Web" To="API">POST /orders</Message>`);
    expect(xml).toContain(`<Message Order="2" From="API" To="Worker" Kind="async">order &lt;created&gt;</Message>`);
  });

  it("the published View schema has lanes, kind and messages", () => {
    const s = JSON.stringify(jsonSchemas().view);
    for (const k of ['"lanes"', '"lane"', '"kind"', '"messages"', '"sequence"']) expect(s).toContain(k);
  });
});

describe("lane and sequence tools", () => {
  let h: Harness;
  beforeEach(async () => (h = await harness()));
  afterEach(async () => h.close());

  it("set_lanes and assign_lane", async () => {
    expect((await h.call("set_lanes", { view: "High Level", lanes: ["Engineer A", "Engineer B"] })).text).toBe(
      "lanes on high-level: Engineer A (engineer-a), Engineer B (engineer-b)",
    );
    expect((await h.call("assign_lane", { module: "Database", lane: "Engineer B" })).text).toBe("Database is in lane Engineer B (high-level)");
    await h.call("assign_lane", { module: "api", in_view: "high-level", lane: "engineer-a" });
    const v = await h.spatial.views.get("high-level");
    expect(v.modules.find((m) => m.id === "db")).toMatchObject({ lane: "engineer-b", y: LANE_HEIGHT + 70 });
    expect((await h.call("get_view", { view: "high-level" })).text).toContain(`Dependency="true" ToLane="Engineer B"`);
    expect((await h.call("assign_lane", { module: "db", lane: "" })).text).toBe("Database is in no lane (high-level)");
    expect((await h.call("assign_lane", { module: "db", lane: "nobody" })).isError).toBe(true);
    expect((await h.call("set_lanes", { view: "high-level", lanes: [] })).text).toBe("no lanes on high-level");
    expect((await h.spatial.views.get("high-level")).modules.some((m) => m.lane)).toBe(false);
  });

  it("create_view kind sequence, add_message, and remove message", async () => {
    expect((await h.call("create_view", { name: "Checkout", kind: "sequence" })).text).toBe("created sequence sub-view View Checkout (checkout)");
    for (const name of ["Web", "API", "Worker"]) await h.call("add_module", { view: "checkout", name });
    expect((await h.call("add_message", { view: "Checkout", from: "Web", to: "API", text: "POST /orders" })).text).toBe("added message m1 (#1) to checkout");
    await h.call("add_message", { view: "checkout", from: "API", to: "Worker", text: "order.created", kind: "async" });
    expect((await h.call("add_message", { view: "checkout", from: "API", to: "API", text: "validate", at: 2 })).text).toBe("added message m3 (#2) to checkout");
    const xml = (await h.call("get_view", { view: "checkout" })).text;
    expect(xml).toContain(`<Message Order="2" From="API" To="API">validate</Message>`);
    expect(await h.data("list_views")).toContainEqual({ id: "checkout", name: "Checkout", type: "sub-view", modules: 3, kind: "sequence" });
    await h.call("remove", { view: "checkout", message: "m3" });
    expect((await h.spatial.views.get("checkout")).messages!.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect((await h.call("remove", { view: "checkout", message: "m9" })).isError).toBe(true);
    expect((await h.call("add_message", { view: "high-level", from: "web", to: "api", text: "x" })).isError).toBe(true);
  });
});
