// The UI test repo: Views, Gaps, pins, an OpenSpec folder and a docs/ folder.
// serve.mjs writes it at start; specs that change files call writeFixture again.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const VIEWS = [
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

const GAPS = [
  { id: "add-2fa", title: "Add 2FA", intent: "", view_id: "high-level", module_ids: ["auth"], state: "open", openspec_change: "add-2fa", milestone: "M1" },
  { id: "fix-checkout", title: "Fix checkout", intent: "", view_id: "high-level", module_ids: ["orders", "api"], state: "building", milestone: "M0" },
  { id: "token-rotation", title: "Token rotation", intent: "", view_id: "auth-service", module_ids: ["tokens"], state: "open", milestone: "M1" },
  { id: "add-login", title: "Login", intent: "", view_id: "high-level", module_ids: ["auth"], state: "done", openspec_change: "add-login" },
];

const PINS = {
  sources: [],
  pins: [
    { path: "openspec/specs/auth/spec.md", kind: "module", view_id: "high-level", module_id: "auth" },
    { path: "openspec/changes/add-2fa", kind: "module", view_id: "high-level", module_id: "auth" },
    { path: "openspec/specs/orders/spec.md", kind: "module", view_id: "high-level", module_id: "orders" },
    { path: "docs/architecture.md", kind: "module", view_id: "high-level", module_id: "web" },
    { path: "openspec/changes/add-2fa", kind: "gap", gap_id: "add-2fa" },
  ],
};

const FILES = {
  "openspec/project.md": "# Project\n\nA small shop.\n",
  "openspec/specs/auth/spec.md": "# Auth\n\n## Requirements\n\n### Requirement: Password login\nThe system SHALL let a user log in with a password.\n",
  "openspec/specs/orders/spec.md": "# Orders\n\n## Requirements\n\n### Requirement: Checkout\nThe system SHALL take payment at checkout.\n",
  "openspec/changes/add-2fa/proposal.md": "# Add 2FA\n\n## Why\nPasswords alone are weak.\n\n## What Changes\n- A second factor at login\n",
  "openspec/changes/add-2fa/tasks.md": "## 1. Implementation\n- [ ] 1.1 TOTP enrolment\n- [ ] 1.2 Verify at login\n",
  "openspec/changes/add-2fa/specs/auth/spec.md":
    "## ADDED Requirements\n\n### Requirement: Second factor\nThe system SHALL ask for a one-time code.\n\n" +
    "## MODIFIED Requirements\n\n### Requirement: Password login\nThe system SHALL ask for a second factor after the password.\n\n" +
    "## REMOVED Requirements\n\n### Requirement: Remember me forever\n",
  "openspec/changes/archive/2026-11-01-add-login/proposal.md": "# Login\n\n## Why\nUsers need accounts.\n",
  "openspec/changes/archive/2026-11-01-add-login/tasks.md": "## 1. Implementation\n- [x] 1.1 Password login\n",
  "docs/architecture.md":
    "# Architecture\n\n## Request path\n\n```mermaid\nflowchart LR\n  browser[Browser] -->|https| edge(Edge proxy)\n  edge --> app[App server]\n  app --> store[(Store)]\n```\n\n" +
    "## Login\n\n```mermaid\nsequenceDiagram\n  Browser->>App: POST /login\n  App-->>Browser: 200\n```\n",
};

const write = (root, rel, body) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), typeof body === "string" ? body : JSON.stringify(body, null, 2));

};
/** Put the repo back to the fixture: Views (extra ones, and every version, removed), Gaps, pins, openspec/ and docs/. */
export function writeFixture(root) {
  const views = join(root, ".spatial", "views");
  mkdirSync(views, { recursive: true });
  for (const f of readdirSync(views)) if (!VIEWS.some((v) => `${v.id}.json` === f)) rmSync(join(views, f), { recursive: true, force: true });
  for (const v of VIEWS) write(root, `.spatial/views/${v.id}.json`, v);
  for (const dir of [".spatial/gaps", "openspec", "docs", "notes"]) rmSync(join(root, dir), { recursive: true, force: true });
  for (const g of GAPS) write(root, `.spatial/gaps/${g.id}.json`, g);
  write(root, ".spatial/pins.json", PINS);
  for (const [rel, body] of Object.entries(FILES)) write(root, rel, body);
}
