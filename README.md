# Spatial Views

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes and any `.md` doc are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

![The System Overview of examples/platform, as pre-audit draws it](docs/shots/platform-system-overview.png)

## Quick start

```bash
npx spatial-views setup  # once: the MCP server for Cursor, Claude Code and Windsurf, globally
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

Install once, then point the AI at a project, not your whole disk. It starts with no projects. A project lists the folders it may read (its sources), and the server reads nothing else. The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try it, use [examples/platform](examples/platform): five repos (Frontend, API, Auth, Products, Pricing) and a PRD and an SDD for each. For a single repo that uses OpenSpec, see [examples/shop-openspec](examples/shop-openspec).

## Three commands

After `setup`, in Cursor, Claude Code or Windsurf:

1. **`pre-audit platform <paths>`**, for example `pre-audit platform c:\platform\frontend c:\platform\api c:\platform\auth c:\platform\products c:\platform\pricing c:\platform\docs`. It creates the project, adds each path as a source, reads them, draws the System Overview (one typed module per repo, connected), creates a Sub View for each, and pins each doc to the module it describes. Nothing else.
2. **`update-state platform`**. It re-reads only what changed since the last audit, updates the Views and file pointers, flags new drift, and writes a short changes report.
3. **`post-audit platform`**. Did we build what the specs say? It lists every requirement in the pinned specs and docs, finds evidence for each (a file, test or View) or marks it missing, and writes `audit-report.md` with a coverage figure.

Every Skill starts with `list_projects`, then `use_project`. Sources are only ever read, and the server refuses any path outside them (symlinks and `..` included), saying which sources are allowed. A doc in a source is pinned as `<source_id>:<path>`, for example `docs:prd.md`.

## How it works

The AI draws the system as Views (System Overview, then Repo and Sub-views), and pins your existing specs and docs to it. You and the AI edit the same picture, live. Double-click a module to drill down; the breadcrumbs take you back up.

Connections are drawn orthogonally: straight segments with right-angle bends, leaving each module on the side that faces the other, with one label on the longest clear segment. Drag from a module's handle (any side) to another module to connect them. Select a connection to see its bends: double-click the line to add one, drag a bend or a segment to move it, and double-click a bend to remove it. Bends are saved on the connection (`bends` in the View JSON). Modules snap to a 10px grid; Ctrl+Z undoes and Ctrl+Shift+Z (or Ctrl+Y) redoes.

**Toolbox and module types.** The Toolbox on the left lists module types in groups; drag one onto the canvas (or click it) to add a module of that type. Types are YAML: [`toolbox/types/*.yaml`](toolbox/types) ships Users, Frontend, Gateway, API, Service, Auth, Worker, Queue, Database, External and Doc, each with a name, a [lucide](https://lucide.dev/icons) icon, a colour token, a default size, a `tier` (its row in the layout, top to bottom: 0 users, 1 frontend, 2 gateway, 3 API, 4 service, 5 worker or queue, 6 data) or `side: right` (externals), and a properties schema (name, type, default):

```yaml
# <project folder>/types/cache.yaml
name: Cache
icon: zap
color: red            # slate gray blue indigo violet pink red orange amber green teal cyan
size: { w: 170, h: 48 }
tier: 6               # its row: 0 users ... 6 data; or side: right for an external
properties:
  - { name: engine, type: enum, options: [Redis, Memcached], default: Redis }
  - { name: ttl, type: number, label: TTL (s), default: 60 }
```

A project adds its own types (or replaces a default by id) in its folder's `types/`, and can set its own groups in `toolbox.yaml`. Types in no group show under Custom. The AI uses the same types: `list_types`, `create_type`, and `type` / `properties` on `add_module` and `update_module`.

**Properties.** The panel on the right edits what is selected, live: a module's name, type, description, its type's properties, its files and its pinned docs; a connection's label and route (reset it, or delete the connection); with several modules selected, align them; with nothing selected, the View's name and kind. Typing in one field is one undo step, and pins undo too. While dragging, a module lines up with its neighbours' edges and centres (a guide shows the match) or snaps to the grid; Shift-click (or Ctrl/Cmd-click) several modules to move them together.

**Layout.** When the AI draws a View, it is laid out as it grows, as an architect draws it: top down, one row per module type's `tier` (users, frontend, gateway, API, services side by side, workers and queues, data at the bottom), externals in a column on the right, evenly spaced, with orthogonal lines that leave from the bottom and enter from the top (MCP `layout: auto`, the default; `layout: keep` moves nothing). Once you move anything, the positions are yours: the AI then only places the modules it adds. **Tidy layout** (in the canvas controls, or `layout_view` when you ask the AI) lays out the whole View; Ctrl+Z puts it back.

**Approvals.** Approvals are only for changes to content a person has approved. A new project, or a View or Doc the AI makes (pre-audit drawing a new project, a new Sub View), is written directly with no Approval, and so is every AI change to it until a person approves it (a save on the canvas, or an approved Approval). An audit that changes nothing makes no Approval. By default AI changes to approved content need approval (Settings: "AI changes need approval", or "Apply directly" for the M0 behaviour). Each such MCP write lands at once in **Approvals** as a pending draft of that View or Doc, e.g. "#12 Cursor: amended View Checkout"; there is no send step. A pending Approval is a draft the AI keeps amending: a later write to the same View or Doc, from any agent run, folds into THAT Approval as a new revision instead of opening another. Each holds its base (the last approved version), its head (the latest draft) and its revisions (when, by whom, what changed); the review shows one diff, base to head, with the revisions in a list you can open. If the AI amends it while you have it open, the screen says "Updated since you opened it: reload diff", and Approve, which applies the head you saw as a new version, refuses until you reload. Deny discards the draft and keeps the base. The canvas follows the AI and shows each change as it lands: new in green, amended in amber, deleted in red, faded and struck through. Open an item to see the before and after of each View (side by side or overlaid; click an amber module to see what changed) and each doc as a coloured text diff. Approve or Deny it all at once, or change by change.

Badges on each module show its specs (S), docs (D) and history (H). Click one to read it beside the canvas, with Mermaid diagrams drawn. A Mermaid flowchart in any doc becomes a draft View in one click.

## Data

Projects live in `~/.spatial-views/` (set `SPATIAL_VIEWS_HOME` to move it), as plain JSON that diffs cleanly:

- `projects.json`: the projects.
- `projects/<slug>/project.json`: the project's sources (repos, docs and diagram folders, Windows or POSIX paths) and its audits.
- `projects/<slug>/views/<id>.json`: one file per View.
- `projects/<slug>/views/<id>/versions/<n>.json`: every saved version of a View `{n, at, by, note?, name?, restored_from?, data}` (`by` is `human` or the AI client's name).
- `projects/<slug>/gaps/<id>.json`: one file per Gap.
- `projects/<slug>/pins.json`: maps doc paths to Views, modules, Features and Gaps. Your docs are never rewritten.
- `projects/<slug>/reports/<name>.md`: onboarding and audit reports, pinned like any doc.
- `projects/<slug>/approvals/<id>.json`: a pending AI draft of one View or Doc in this project `{id, n, title, author, created, status: pending | approved | denied, base_version, revisions[{n, at, by, summary, tool}], changes[]}`: its one change holds the base (`before`) and the head (`after`).
- `projects/<slug>/settings.json`: `ai_changes` (`approval` or `direct`), `follow` and `keep_versions` (unset: keep every version).
- `projects/<slug>/doc-versions/<path>/<n>.json`: every saved version of a doc the tools wrote.
- `projects/<slug>/toolboxes/<id>.json`: the project's toolboxes.

**One repo on its own.** `npx spatial-views init` in a repo makes it a single-repo project, with its data in the repo's `.spatial/` as in 0.1.0.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## Storage

Storage: folder for one person, Postgres for teams.

- **Folder** (the default): the files above, with live updates from the file system.
- **Postgres**: the same objects, one row each, in tables `projects`, `views`, `view_versions`, `gaps`, `docs`, `doc_versions`, `approvals`, `pins`, `settings`, `toolboxes` and `reports` (each with `id`, `project_id`, a `data` jsonb column holding exactly what the file holds, `version`, `updated_at` and `updated_by`). Every canvas and MCP server on the same database stays in sync through `LISTEN`/`NOTIFY`, and a save made from a stale version is refused. The schema is plain SQL in [`migrations/postgres/`](migrations/postgres), applied on connect.

Pick one in Settings → Storage, or with `SPATIAL_VIEWS_STORAGE=postgres` and `SPATIAL_VIEWS_DATABASE_URL`. The environment wins over Settings. The URL is kept in `~/.spatial-views/config.json` (owner-only) and is never logged or shown; the canvas only sees host and database.

To move your projects, run `npx spatial-views migrate --to postgres` (or `--to folder`). It copies every project and checks the counts and a hash of every object. The source is left untouched, and a project the target already has is never overwritten. A single-repo project (`init`) always stays in its repo's `.spatial/`.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view` (flow or `kind: sequence`), `add_module`, `connect`, `layout_view`, `list_types`, `create_type`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Sequences:** `add_message` (ordered calls on a sequence View).
- **Pins:** `pin`, `list_pins`, `import_docs`.
- **Projects:** `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `scan_source` (read-only, size-capped), `suggest_sources` (the other repos a source points at, with evidence; read-only), `record_audit`, `save_report`. With no project in use, every other tool answers "pick a project: list_projects, then use_project".
- **Versions:** `list_versions`, `get_version`, `restore_version`, `name_version`, for a View or a doc. Every save (by a person or the AI) writes a version; restore writes the old one as a new version, so nothing is deleted. `name_version` without `n` snapshots the View as it is now ("before pre-audit"). On the canvas: the View's name in the breadcrumb → Version history, or Properties with nothing selected.
- **Approvals:** `list_approvals`, `get_approval` (its state in words, e.g. "amended pending approval #12 (3 revisions, from v4)", its outcome: pending, approved, approved in part or denied, and its revisions), for the active project. No send step: writes to approved content land in Approvals at once; new and never-approved content is written directly.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), plus the audit Skills [`pre-audit`](skills/claude/pre-audit/SKILL.md), [`update-state`](skills/claude/update-state/SKILL.md) and [`post-audit`](skills/claude/post-audit/SKILL.md), are served as MCP prompts by the server, installed as Claude Code skills by `setup`, and ship as Cursor rules and a Windsurf rules file for `init`. They are designed to work alongside OpenSpec's own commands.

## Experimental: lanes, Gaps and Features

Swim lanes, Gaps, Features, the lasso (Make Gap, Make Feature) and the work-split and drift-Gap steps in the Skills are kept in the code but hidden. Set `SPATIAL_VIEWS_EXPERIMENTAL=1` (for both `npx spatial-views` and the MCP server) to turn them on. It adds the Lasso and Gaps buttons, lane bands and Gap badges on the canvas; the tools `set_lanes`, `assign_lane`, `create_gap`, `list_gaps`, `update_gap` and `get_context` (everything one Gap needs, as XML with a token count); and the Skills [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md). In a SKILL.md, the parts between `<!-- experimental -->` and `<!-- /experimental -->` are served only with the flag.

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
npm test           # unit tests (vitest); the storage contract runs on both stores, Postgres on a
                   # throwaway local database (initdb; SPATIAL_VIEWS_TEST_DATABASE_URL to use your own)
npm run test:ui    # Playwright: the canvas, the examples/platform System Overview screenshot, and the flow on examples/shop-openspec
```

## Credits

- The [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf), [spatialthinking.ai](https://spatialthinking.ai).
- [OpenSpec](https://github.com/Fission-AI/OpenSpec), read as an external tool and not bundled.
- [React Flow](https://reactflow.dev) (MIT), [Mermaid](https://mermaid.js.org) (MIT), [marked](https://marked.js.org) (MIT), [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 or MPL-2.0), and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT).

## License

MIT. "Spatial Views" is a trademark of Anthony Turner / NodeMax Limited. Use the code freely, but please don't name a product "Spatial Views".

**Third-party: ELK.** Auto-layout uses [elkjs](https://github.com/kieler/elkjs) (the Eclipse Layout Kernel), licensed EPL-2.0 (or GPL-3.0-or-later). It is a separate, unmodified npm dependency, installed from npm and run only by the server in Node. It is never bundled into the canvas: `vite.config.ts` stubs it out of the browser build. EPL-2.0 is file-level copyleft and allows use alongside code under other licences, so Spatial Views stays MIT. If you change elkjs itself, those changes fall under EPL-2.0.
