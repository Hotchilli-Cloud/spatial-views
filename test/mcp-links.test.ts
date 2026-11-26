import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, TOOL_NAMES } from "../src/mcp/server.js";
import { writeSettings } from "../src/core/approvals.js";
import { ViewStore } from "../src/core/storage.js";

let root: string;
let store: ViewStore;
let client: Client;

async function call(name: string, args: Record<string, unknown>) {
  const res = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sv-links-"));
  store = new ViewStore(root);
  await store.save({
    id: "high-level",
    name: "High Level",
    type: "high-level",
    modules: [
      { id: "api", name: "API Gateway", x: 0, y: 0 },
      { id: "auth", name: "Auth Service", x: 200, y: 0 },
    ],
    connections: [{ id: "c1", from: "api", to: "auth", label: "token" }],
  });
  await store.save({ id: "auth-service", name: "Auth Service", type: "sub-view", modules: [], connections: [] });
  await store.save({ id: "billing", name: "Billing", type: "repo", modules: [{ id: "auth", name: "Auth Service", x: 0, y: 0 }], connections: [] });
  await writeSettings(join(root, ".spatial"), { ai_changes: "direct" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createServer({ root }).connect(s);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(c);
});

afterEach(async () => {
  await client.close();
  await rm(root, { recursive: true, force: true });
});

describe("MCP link_module / unlink_module / get_view", () => {
  it("lists every PRD §7 tool, link_module and unlink_module included", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([...TOOL_NAMES].sort());
    expect(names).toEqual(expect.arrayContaining(["link_module", "unlink_module"]));
  });

  it("link_module writes linked_view_id into the View JSON, and get_view returns it", async () => {
    const r = await call("link_module", { module: "API Gateway", view: "Billing" });
    expect(r.isError).toBe(false);
    const file = JSON.parse(await readFile(join(root, ".spatial/views/high-level.json"), "utf8"));
    expect(file.modules[0]).toEqual({ id: "api", name: "API Gateway", x: 0, y: 0, linked_view_id: "billing" });

    const xml = (await call("get_view", { view: "high-level" })).text;
    expect(xml).toContain(`<Module Id="api" Name="API Gateway" LinkedView="billing" LinkedViewName="Billing">`);
    const json = JSON.parse((await call("get_view", { view: "high-level", format: "json" })).text);
    expect(json.modules[0].linked_view_id).toBe("billing");
  });

  it("linking again changes the link", async () => {
    await call("link_module", { module: "api", view: "billing" });
    await call("link_module", { module: "api", view: "auth-service" });
    expect((await store.get("high-level")).modules[0]?.linked_view_id).toBe("auth-service");
  });

  it("unlink_module removes the link and keeps the sub-view", async () => {
    await call("link_module", { module: "api", view: "billing" });
    expect((await call("unlink_module", { module: "api" })).isError).toBe(false);
    expect((await store.get("high-level")).modules[0]?.linked_view_id).toBeUndefined();
    expect(await store.has("billing")).toBe(true);
    expect((await call("unlink_module", { module: "api" })).text).toContain("has no link");
  });

  it("an ambiguous module name needs in_view", async () => {
    const r = await call("link_module", { module: "Auth Service", view: "auth-service" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("in_view");
    const ok = await call("link_module", { module: "Auth Service", view: "auth-service", in_view: "high-level" });
    expect(ok.isError).toBe(false);
    expect((await store.get("high-level")).modules[1]?.linked_view_id).toBe("auth-service");
    expect((await store.get("billing")).modules[0]?.linked_view_id).toBeUndefined();
  });

  it("refuses a target View that does not exist", async () => {
    const r = await call("link_module", { module: "api", view: "nowhere" });
    expect(r).toEqual({ isError: true, text: `no View "nowhere"` });
  });

  it("get_view marks a link to a missing View", async () => {
    const v = await store.get("high-level");
    await writeFile(
      join(root, ".spatial/views/high-level.json"),
      JSON.stringify({ ...v, modules: [{ ...v.modules[0], linked_view_id: "deleted" }, v.modules[1]] }),
    );
    const xml = (await call("get_view", { view: "High Level" })).text;
    expect(xml).toContain(`<Module Id="api" Name="API Gateway" LinkedView="deleted" Missing="true">`);
    expect((await call("unlink_module", { module: "api" })).isError).toBe(false);
    expect((await store.get("high-level")).modules[0]?.linked_view_id).toBeUndefined();
  });
});
