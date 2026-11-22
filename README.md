# Spatial Views

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes and any `.md` doc are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

## Quick start

```bash
npx spatial-views setup  # once: the MCP server for Cursor, Claude Code and Windsurf, globally
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

Install once, then point the AI at a project, not your whole disk. It starts with no projects. A project lists the folders it may read (its sources), and the server reads nothing else. The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try the three commands, use [examples/shop](examples/shop): three repos, docs and diagrams, with two deliberate drifts. For a single repo that uses OpenSpec, see [examples/shop-openspec](examples/shop-openspec).

## Three commands

After `setup`, in Cursor, Claude Code or Windsurf:

1. **`pre-audit shop <paths>`**, for example `pre-audit shop c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`. It creates the project, adds each path as a source (repo, docs or diagrams), reads them, and draws the System Overview (one module per repo), one Repo View per repo, and sequence Views for the main flows. It pins the docs, writes `onboarding.md`, and reports wherever the docs and code disagree.
2. **`update-state shop`**. It re-reads only what changed since the last audit, updates the Views and file pointers, flags new drift, and writes a short changes report.
3. **`post-audit shop`**. Did we build what the specs say? It lists every requirement in the pinned specs and docs, finds evidence for each (a file, test or View) or marks it missing, and writes `audit-report.md` with a coverage figure.

Every Skill starts with `list_projects`, then `use_project`. Sources are only ever read, and the server refuses any path outside them (symlinks and `..` included), saying which sources are allowed. A doc in a source is pinned as `<source_id>:<path>`, for example `docs:prd.md`.

## How it works

The AI draws the system as Views (System Overview, then Repo and Sub-views), and pins your existing specs and docs to it. You and the AI edit the same picture, live. Double-click a module to drill down; the breadcrumbs take you back up.

Connections are drawn orthogonally: straight segments with right-angle bends, leaving each module on the side that faces the other, with one label on the longest clear segment. Drag from a module's handle (any side) to another module to connect them. Select a connection to see its bends: double-click the line to add one, drag a bend or a segment to move it, and double-click a bend to remove it. Bends are saved on the connection (`bends` in the View JSON). Modules snap to a 10px grid; Ctrl+Z undoes and Ctrl+Shift+Z (or Ctrl+Y) redoes.

**Toolbox and module types.** The Toolbox is a slim icon bar on the right of the canvas, one icon per group (Services, Data, Messaging, External, Docs, and any of your own). Click an icon and a flyout lists that group's types; drag one onto the canvas, or click it to add it in the middle. Types are YAML: [`toolbox/types/*.yaml`](toolbox/types) ships Service, Frontend, API, Database, Queue, External and Auth, each with a name, a [lucide](https://lucide.dev/icons) icon, a colour token, a default size and a properties schema (name, type, default):

```yaml
# <project folder>/types/cache.yaml
name: Cache
icon: zap
color: red            # slate gray blue indigo violet pink red orange amber green teal cyan
size: { w: 170, h: 48 }
properties:
  - { name: engine, type: enum, options: [Redis, Memcached], default: Redis }
  - { name: ttl, type: number, label: TTL (s), default: 60 }
```

**Doc types** are in the Toolbox too, in the Docs group: PRD, SDD, MDD, Feature doc, ADR, Runbook and Plain doc, from [`toolbox/types/docs/*.yaml`](toolbox/types/docs) (a name, an icon, a folder and a markdown template using `{{title}}`, `{{module}}`, `{{view}}`, `{{date}}`). Drop one on a module and the doc is made from its template in `docs/` (never overwriting a file), pinned to that module and opened beside the canvas. Clicked, it goes on the selected module, else on the View.

A project adds its own types (or replaces a default by id) in its folder's `types/` and `types/docs/`, and can set its own groups (`name`, `icon`, `types`, `docs`) in `toolbox.yaml`. Module types in no group show under Custom, doc types under Docs. The AI uses the same types: `list_types` (module and doc types), `create_type` (`kind: doc` for a doc type), `create_doc` (a doc from a type, pinned to a module or a View), and `type` / `properties` on `add_module` and `update_module`.

**Layout.** When the AI draws a View, it is laid out as it grows: layered, left to right, evenly spaced, with orthogonal lines (MCP `layout: auto`, the default; `layout: keep` moves nothing). Once you move anything, the positions are yours: the AI then only places the modules it adds. **Tidy layout** (in the canvas controls, or `layout_view` when you ask the AI) lays out the whole View; Ctrl+Z puts it back.

**Approvals.** An audit that changed nothing makes no Approval: its report is written straight to `reports/`. By default AI changes need approval (Settings: "AI changes need approval", or "Apply directly" for the M0 behaviour). Every MCP write lands at once as a pending change in **Approvals**, one item per agent run, e.g. "Cursor: 2 new Views, 1 amended Doc"; there is no send step. The canvas follows the AI and shows each change as it lands: new in green, amended in amber, deleted in red, faded and struck through. Open an item to see the before and after of each View (side by side or overlaid; click an amber module to see what changed) and each doc as a coloured text diff. Approve or Deny it all at once, or change by change.

Badges on each module show its specs (S), docs (D) and history (H). Click one to read it beside the canvas, with Mermaid diagrams drawn. A Mermaid flowchart in any doc becomes a draft View in one click.

## Data

Projects live in `~/.spatial-views/` (set `SPATIAL_VIEWS_HOME` to move it), as plain JSON that diffs cleanly:

- `projects.json`: the projects.
- `projects/<slug>/project.json`: the project's sources (repos, docs and diagram folders, Windows or POSIX paths) and its audits.
- `projects/<slug>/views/<id>.json`: one file per View.
- `projects/<slug>/gaps/<id>.json`: one file per Gap.
- `projects/<slug>/pins.json`: maps doc paths to Views, modules, Features and Gaps. Your docs are never rewritten.
- `projects/<slug>/reports/<name>.md`: onboarding and audit reports, pinned like any doc.
- `projects/<slug>/approvals/<id>.json`: one agent run's AI changes in this project `{id, title, author, created, status: pending | approved | denied, changes[]}`, each change holding the whole before and after.
- `projects/<slug>/settings.json`: `ai_changes` (`approval` or `direct`) and `follow`.

**One repo on its own.** `npx spatial-views init` in a repo makes it a single-repo project, with its data in the repo's `.spatial/` as in 0.1.0.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view` (flow or `kind: sequence`), `add_module`, `connect`, `layout_view`, `list_types`, `create_type`, `create_doc`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Swim lanes and sequences:** `set_lanes`, `assign_lane` (lanes are horizontal bands; a connection across lanes is drawn as a dependency), `add_message` (ordered calls on a sequence View). On the canvas, add or remove a View's lanes in Settings (Lanes on this View); drop a module in a band to put it in that lane.
- **Pins:** `pin`, `list_pins`, `import_docs`.
- **Projects:** `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `scan_source` (read-only, size-capped), `suggest_sources` (the other repos a source points at, with evidence; read-only), `record_audit`, `save_report`. With no project in use, every other tool answers "pick a project: list_projects, then use_project".
- **Approvals:** `list_approvals`, `get_approval` (its outcome: pending, approved, approved in part or denied), for the active project. No send step: writes land in Approvals at once.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), plus the audit Skills [`pre-audit`](skills/claude/pre-audit/SKILL.md), [`update-state`](skills/claude/update-state/SKILL.md) and [`post-audit`](skills/claude/post-audit/SKILL.md), are served as MCP prompts by the server, installed as Claude Code skills by `setup`, and ship as Cursor rules and a Windsurf rules file for `init`. They are designed to work alongside OpenSpec's own commands.

## Experimental: Gaps and Features

Gaps, Features, the lasso (Make Gap, Make Feature) and the work-split and drift-Gap steps in the Skills are kept in the code but hidden. Set `SPATIAL_VIEWS_EXPERIMENTAL=1` (for both `npx spatial-views` and the MCP server) to turn them on. It adds the Lasso and Gaps buttons and Gap badges on the canvas; the tools `create_gap`, `list_gaps`, `update_gap` and `get_context` (everything one Gap needs, as XML with a token count); and the Skills [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md). In a SKILL.md, the parts between `<!-- experimental -->` and `<!-- /experimental -->` are served only with the flag.

## Troubleshooting

**Cursor on WSL.** When Cursor on Windows is connected to WSL, it starts MCP servers on the Windows side, so the `spatial-views` tools never show up. Run `npx spatial-views setup` inside WSL: it detects WSL and writes the Windows-side `%USERPROFILE%\.cursor\mcp.json` (and Windsurf's) in this form:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "wsl",
      "args": ["bash", "-lc", "npx -y spatial-views mcp --global"]
    }
  }
}
```

If it can't find your Windows profile, set `SPATIAL_VIEWS_WIN_HOME=C:\Users\you` and run it again. Then enable the server under Cursor Settings → MCP. If your repo is not in the default WSL distro, add `"-d", "<distro>"` before `"bash"`. If the tools still do not show up, the agent should stop and say so. It should not write its own MCP client.

## Develop

```bash
npm install
npm run build      # the canvas (Vite) and the CLI / MCP server (tsc)
npm test           # unit tests (vitest)
npm run test:ui    # Playwright: projects, and the end-to-end flow on examples/shop-openspec
```

## Credits

- The [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf), [spatialthinking.ai](https://spatialthinking.ai).
- [OpenSpec](https://github.com/Fission-AI/OpenSpec), read as an external tool and not bundled.
- [React Flow](https://reactflow.dev) (MIT), [Mermaid](https://mermaid.js.org) (MIT), [marked](https://marked.js.org) (MIT), [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 or MPL-2.0), and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT).

## License

MIT. "Spatial Views" is a trademark of Anthony Turner / NodeMax Limited. Use the code freely, but please don't name a product "Spatial Views".

**Third-party: ELK.** Auto-layout uses [elkjs](https://github.com/kieler/elkjs) (the Eclipse Layout Kernel), licensed EPL-2.0 (or GPL-3.0-or-later). It is a separate, unmodified npm dependency, installed from npm and run only by the server in Node. It is never bundled into the canvas: `vite.config.ts` stubs it out of the browser build. EPL-2.0 is file-level copyleft and allows use alongside code under other licences, so Spatial Views stays MIT. If you change elkjs itself, those changes fall under EPL-2.0.
