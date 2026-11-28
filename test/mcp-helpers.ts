import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "./tmp.js";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/mcp/server.js";
import { writeSettings } from "../src/core/approvals.js";
import { Spatial } from "../src/core/storage.js";

export interface Harness {
  root: string;
  /** The Spatial Views home folder for this test (SPATIAL_VIEWS_HOME), empty to start with. */
  home: string;
  spatial: Spatial;
  call: (name: string, args?: Record<string, unknown>) => Promise<{ text: string; first: string; isError: boolean }>;
  /** Call a tool that answers JSON, and parse it (fails the test on a tool error). */
  data: <T = any>(name: string, args?: Record<string, unknown>) => Promise<T>;
  write: (rel: string, body: string) => Promise<void>;
  close: () => Promise<void>;
}

/** A temp repo with a small system drawn, and an MCP client on the server for it (a single-repo project). */
export async function harness(opts: { openspec?: boolean; approvals?: boolean; client?: string; experimental?: boolean } = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), "sv-mcp-"));
  const home = await mkdtemp(join(tmpdir(), "sv-home-"));
  const spatial = new Spatial(root);
  // The M0 tool tests check writes land straight away; approval tests turn approvals on.
  await writeSettings(spatial.dataDir, { ai_changes: opts.approvals ? "approval" : "direct" });
  await spatial.views.save({
    id: "high-level",
    name: "High Level",
    type: "high-level",
    modules: [
      { id: "web", name: "Web App", x: 0, y: 0 },
      { id: "api", name: "API Gateway", x: 240, y: 0, linked_view_id: "api-internals" },
      { id: "db", name: "Database", x: 480, y: 0 },
    ],
    connections: [
      { id: "c1", from: "web", to: "api", label: "https" },
      { id: "c2", from: "api", to: "db" },
    ],
  });
  await spatial.views.save({
    id: "api-internals",
    name: "API internals",
    type: "sub-view",
    modules: [
      { id: "router", name: "Router", x: 0, y: 0 },
      { id: "limiter", name: "Limiter", x: 240, y: 0 },
      { id: "handlers", name: "Handlers", x: 480, y: 0 },
      { id: "cache", name: "Cache", x: 480, y: 140 },
    ],
    connections: [
      { id: "c1", from: "router", to: "limiter" },
      { id: "c2", from: "limiter", to: "handlers" },
      { id: "c3", from: "handlers", to: "cache", label: "read" },
    ],
  });
  const write = async (rel: string, body: string) => {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), body, "utf8");
  };
  if (opts.openspec) {
    await write("openspec/project.md", "# Project\n");
    await write("openspec/specs/routing/spec.md", "# Routing\n\n### Requirement: Route requests\nThe router SHALL route.\n");
    await write("openspec/specs/caching/spec.md", "# Caching\n");
  }
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createServer({ root, home, ...(opts.experimental !== undefined ? { experimental: opts.experimental } : {}) }).connect(s);
  const client = await connect(c, opts.client);
  return {
    root,
    home,
    spatial,
    ...calls(client),
    write,
    close: async () => {
      await client.close();
      await rm(root, RM_RETRY);
      await rm(home, RM_RETRY);
    },
  };
}

/**
 * Remove a temp folder, retrying: on Windows a file the server just closed can
 * still be held for a moment (ENOTEMPTY / EBUSY on rmdir).
 */
export const RM_RETRY = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;

/**
 * The global install: no project active, an empty home folder. Like harness(),
 * AI changes apply directly unless `approvals` is on: each project create_project
 * makes gets settings.json with ai_changes direct.
 */
export async function globalHarness(opts: { approvals?: boolean } = {}): Promise<{ home: string; close: () => Promise<void> } & ReturnType<typeof calls>> {
  const home = await mkdtemp(join(tmpdir(), "sv-home-"));
  const [c, s] = InMemoryTransport.createLinkedPair();
  await createServer({ global: true, home }).connect(s);
  const client = await connect(c);
  const tools = calls(client);
  const call: typeof tools.call = async (name, args = {}) => {
    const r = await tools.call(name, args);
    if (name === "create_project" && !r.isError && !opts.approvals) {
      const { slug } = JSON.parse(r.first) as { slug: string };
      await writeSettings(join(home, "projects", slug), { ai_changes: "direct" });
    }
    return r;
  };
  const data = async <T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const r = await call(name, args);
    if (r.isError) throw new Error(`${name} failed: ${r.text}`);
    return JSON.parse(r.first) as T;
  };
  return {
    home,
    call,
    data,
    close: async () => {
      await client.close();
      await rm(home, RM_RETRY);
    },
  };
}

async function connect(c: Parameters<Client["connect"]>[0], name = "test"): Promise<Client> {
  const client = new Client({ name, version: "0.0.0" });
  await client.connect(c);
  return client;
}

function calls(client: Client) {
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { text: res.content.map((x) => x.text).join("\n"), first: res.content[0]?.text ?? "", isError: res.isError === true };
  };
  const data = async <T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const r = await call(name, args);
    if (r.isError) throw new Error(`${name} failed: ${r.text}`);
    // The reply itself is the first block (a staged write adds a note block after it).
    return JSON.parse(r.first) as T;
  };
  return { call, data };
}
