// Starts the built app on a fresh temp repo with the UI fixture Views, for Playwright.
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

// playwright.config.ts sets SV_UI_ROOT so the specs can write View files directly.
const root = process.env.SV_UI_ROOT ?? mkdtempSync(join(tmpdir(), "sv-ui-"));
const dir = join(root, ".spatial", "views");
mkdirSync(dir, { recursive: true });
const views = [
  {
    id: "high-level",
    name: "High Level",
    type: "high-level",
    modules: [
      { id: "web", name: "Web App", x: 0, y: 0 },
      { id: "api", name: "API Gateway", x: 260, y: 0 },
      { id: "auth", name: "Auth Service", x: 520, y: -80 },
      { id: "orders", name: "Orders", x: 520, y: 80, linked_view_id: "deleted-view" },
    ],
    connections: [
      { id: "c1", from: "web", to: "api" },
      { id: "c2", from: "api", to: "auth", label: "token" },
      { id: "c3", from: "api", to: "orders" },
    ],
  },
  {
    id: "auth-service",
    name: "Auth Service internals",
    type: "sub-view",
    modules: [
      { id: "login", name: "Login handler", x: 0, y: 0 },
      { id: "tokens", name: "Token store", x: 260, y: 0 },
    ],
    connections: [{ id: "a1", from: "login", to: "tokens" }],
  },
  { id: "billing", name: "Billing", type: "repo", modules: [], connections: [] },
];
for (const v of views) writeFileSync(join(dir, `${v.id}.json`), JSON.stringify(v, null, 2));

const cli = new URL("../../dist/cli/index.js", import.meta.url).pathname;
const child = spawn(process.execPath, [cli, "--port", process.env.SV_UI_PORT ?? "4399", "--dir", root], {
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
