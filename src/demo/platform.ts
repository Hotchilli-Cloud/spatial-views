/**
 * What pre-audit draws for examples/platform (Direction, 22 Nov 2026): the
 * System Overview (Frontend, API, Auth, Products, Pricing), one Sub View per
 * area (3 to 6 typed modules, with file pointers), and each area's PRD and
 * SDD pinned to its module. Nothing else: no lanes, no Gaps, no reports.
 *
 * The end-to-end test (test/demo-platform.test.ts), the screenshot test
 * (test/ui/platform.spec.ts) and `spatial-views demo` all draw it through the
 * MCP tools, as the Skill does.
 */

type Conn = [from: string, to: string, label?: string];
interface Area {
  /** The repo source (and the module on the System Overview). */
  id: string;
  name: string;
  type: string;
  description: string;
  modules: { name: string; type: string; files: string[]; description?: string; properties?: Record<string, string | number | boolean> }[];
  connections: Conn[];
}

export const AREAS: Area[] = [
  {
    id: "frontend",
    name: "Frontend",
    type: "frontend",
    description: "The storefront: browse, search, a product's price, sign in.",
    modules: [
      { name: "Shell and routing", type: "frontend", files: ["frontend:src/main.js"] },
      { name: "Product pages", type: "frontend", files: ["frontend:src/pages/products.js"] },
      { name: "Sign-in", type: "frontend", files: ["frontend:src/pages/sign-in.js"] },
      { name: "API client", type: "api", files: ["frontend:src/api-client.js"] },
      { name: "Session", type: "database", files: ["frontend:src/session.js"], properties: { engine: "Other", managed: false } },
    ],
    connections: [
      ["Shell and routing", "Product pages", "/"],
      ["Shell and routing", "Sign-in", "/sign-in"],
      ["Product pages", "API client", "products, prices"],
      ["Sign-in", "API client", "login"],
      ["Sign-in", "Session", "token"],
    ],
  },
  {
    id: "api",
    name: "API",
    type: "api",
    description: "The gateway: one front door; checks tokens, limits rates, forwards.",
    modules: [
      { name: "Rate limiter", type: "service", files: ["api:src/rate-limit.js"] },
      { name: "Router", type: "api", files: ["api:src/server.js"] },
      { name: "Auth middleware", type: "auth", files: ["api:src/auth-middleware.js"] },
      { name: "Proxy", type: "service", files: ["api:src/proxy.js"] },
    ],
    connections: [
      ["Rate limiter", "Router", "allowed"],
      ["Router", "Auth middleware", "POST /quotes"],
      ["Router", "Proxy", "forward"],
      ["Auth middleware", "Proxy", "token ok"],
    ],
  },
  {
    id: "auth",
    name: "Auth",
    type: "auth",
    description: "Signs users in and issues short-lived tokens.",
    modules: [
      { name: "Login handler", type: "api", files: ["auth:src/server.js"] },
      { name: "JWKS endpoint", type: "api", files: ["auth:src/server.js"] },
      { name: "Token service", type: "service", files: ["auth:src/tokens.js"] },
      { name: "Users DB", type: "database", files: ["auth:src/users.js"], properties: { engine: "PostgreSQL" } },
    ],
    connections: [
      ["Login handler", "Users DB", "find user"],
      ["Login handler", "Token service", "issue"],
      ["JWKS endpoint", "Token service", "public keys"],
    ],
  },
  {
    id: "products",
    name: "Products",
    type: "service",
    description: "The catalogue: list, search, and announce changes.",
    modules: [
      { name: "Catalogue API", type: "api", files: ["products:src/server.js"] },
      { name: "Search", type: "service", files: ["products:src/search.js"] },
      { name: "Products DB", type: "database", files: ["products:src/catalog.js"], properties: { engine: "PostgreSQL" } },
      { name: "Change events", type: "queue", files: ["products:src/events.js"], properties: { kind: "Topic", broker: "RabbitMQ" } },
    ],
    connections: [
      ["Catalogue API", "Search", "?q="],
      ["Catalogue API", "Products DB", "SQL"],
      ["Search", "Products DB", "full text"],
      ["Catalogue API", "Change events", "products.changed"],
    ],
  },
  {
    id: "pricing",
    name: "Pricing",
    type: "service",
    description: "Prices and quotes, with discounts; never stale.",
    modules: [
      { name: "Price API", type: "api", files: ["pricing:src/server.js"] },
      { name: "Rules engine", type: "service", files: ["pricing:src/rules.js"] },
      { name: "Price cache", type: "database", files: ["pricing:src/cache.js"], properties: { engine: "Redis" } },
      { name: "Product events", type: "queue", files: ["pricing:src/product-events.js"], properties: { broker: "RabbitMQ" } },
    ],
    connections: [
      ["Price API", "Price cache", "price:id"],
      ["Price API", "Rules engine", "on a miss"],
      ["Product events", "Price cache", "forget"],
    ],
  },
];

/** The System Overview's connections, between areas (by repo id). */
export const OVERVIEW: Conn[] = [
  ["frontend", "api", "https"],
  ["api", "auth", "login, JWKS"],
  ["api", "products", "/products"],
  ["api", "pricing", "/prices, /quotes"],
  ["products", "pricing", "products.changed"],
];

export const SOURCES = ["frontend", "api", "auth", "products", "pricing", "docs"] as const;

export type Call = (tool: string, args?: Record<string, unknown>) => Promise<{ isError?: boolean; text?: string } | unknown>;

/** Run one tool and fail loudly on a tool error. */
export async function must(call: Call, tool: string, args: Record<string, unknown> = {}) {
  const r = (await call(tool, args)) as { isError?: boolean; text?: string };
  if (r && typeof r === "object" && r.isError) throw new Error(`${tool} ${JSON.stringify(args)}: ${r.text}`);
  return r;
}

/** Called after each module and connection on the System Overview (the demo paces the drawing with it). */
export type Beat = (kind: "module" | "connection" | "details") => Promise<void>;

/**
 * pre-audit's drawing, after the sources are added: type and name the System
 * Overview's modules and connect them, one Sub View per area, and pin each
 * area's PRD and SDD to its module.
 */
export async function drawPlatform(call: Call, beat: Beat = async () => {}): Promise<void> {
  for (const a of AREAS) {
    await must(call, "update_module", { module: a.id, in_view: "system-overview", name: a.name, type: a.type, description: a.description });
    await beat("module");
  }
  for (const [from, to, label] of OVERVIEW) {
    await must(call, "connect", { view: "system-overview", from, to, ...(label ? { label } : {}) });
    await beat("connection");
  }
  await beat("details");
  for (const a of AREAS) {
    const view = `${a.id}-view`;
    await must(call, "create_view", { name: a.name, id: view, type: "sub-view", from_module: a.id, in_view: "system-overview" });
    for (const m of a.modules)
      await must(call, "add_module", { view, name: m.name, type: m.type, ...(m.properties ? { properties: m.properties } : {}) });
    for (const [from, to, label] of a.connections) await must(call, "connect", { view, from, to, ...(label ? { label } : {}) });
    for (const m of a.modules) for (const f of m.files) await must(call, "add_file_pointer", { module: m.name, in_view: view, path: f });
    for (const doc of ["PRD", "SDD"]) await must(call, "pin", { path: `docs:${a.id}/${doc}.md`, module: a.id, view: "system-overview" });
  }
}
