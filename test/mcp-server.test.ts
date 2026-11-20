import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/mcp/server.js";
import { VERSION } from "../src/core/version.js";

describe("MCP server skeleton", () => {
  it("initialises over the official SDK and reports its name and version", async () => {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createServer().connect(serverT);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientT);
    expect(client.getServerVersion()).toEqual({ name: "spatial-views", version: VERSION });
    await client.close();
  });
});
