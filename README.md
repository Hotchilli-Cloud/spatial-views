# Spatial Views

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes, any `.md` doc, and Gaps are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

## Quick start

```bash
npx spatial-views setup  # once: the MCP server for Cursor, Claude Code and Windsurf, globally
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

Install once, then point the AI at a project, not your whole disk. It starts with no projects. A project lists the folders it may read (its sources), and the server reads nothing else. The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try the three commands, use [examples/shop](examples/shop): three repos, docs and diagrams, with two deliberate drifts. For a single repo that uses OpenSpec, see [examples/shop-openspec](examples/shop-openspec).

## Three commands

After `setup`, in Cursor, Claude Code or Windsurf:

1. **`pre-audit shop <paths>`**, for example `pre-audit shop c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`. It creates the project, adds each path as a source (repo, docs or diagrams), reads them, and draws the System Overview (one module per repo), one Repo View per repo, sequence Views for the main flows and a swim-lane work split. It pins the docs, writes `onboarding.md`, and raises a draft Gap wherever the docs and code disagree.
2. **`update-state shop`**. It re-reads only what changed since the last audit, updates the Views and file pointers, closes Gaps whose code has landed, flags new drift, and writes a short changes report.
3. **`post-audit shop`**. Did we build what the specs say? It lists every requirement in the pinned specs and docs, finds evidence for each (a file, test or View) or marks it missing, and writes `audit-report.md` with a coverage figure. Each miss becomes a Gap.

Every Skill starts with `list_projects`, then `use_project`. Sources are only ever read, and the server refuses any path outside them (symlinks and `..` included), saying which sources are allowed. A doc in a source is pinned as `<source_id>:<path>`, for example `docs:prd.md`.

## How it works

1. **Draw**: the AI draws the system as Views (System Overview, then Repo, Sub-view and Feature), and pins your existing specs and docs to it. Double-click a module to drill down; the breadcrumbs take you back up.
2. **Scope**: lasso the modules a change touches, then **Make Gap**. If the repo uses OpenSpec, this also creates the OpenSpec change.
3. **Build**: `get_context(gap)` gives the AI only what that Gap needs: the Big Picture, the Gap's modules, their connections and files, and the pinned specs and docs. It comes as XML, with a token count.
4. **Close**: archive the change. The Gap closes, and the module's history keeps the change.

**Approvals.** By default AI changes need approval (Settings: "AI changes need approval", or "Apply directly" for the M0 behaviour). Every MCP write lands at once as a pending change in **Approvals**, one item per agent run, e.g. "Cursor: 2 new Views, 1 amended Doc"; there is no send step. The canvas follows the AI and shows each change as it lands: new in green, amended in amber, deleted in red, faded and struck through. Open an item to see the before and after of each View (side by side or overlaid; click an amber module to see what changed) and each doc as a coloured text diff. Approve or Deny it all at once, or change by change.

Badges on each module show its specs (S), docs (D), open Gaps (G) and history (H). Click one to read it beside the canvas, with Mermaid diagrams drawn. A Mermaid flowchart in any doc becomes a draft View in one click.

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
- `projects/<slug>/doc-versions/<path>/<n>.json`: every saved version of a doc the tools wrote.
- `projects/<slug>/toolboxes/<id>.json`: the project's toolboxes.

**One repo on its own.** `npx spatial-views init` in a repo makes it a single-repo project, with its data in the repo's `.spatial/` as in 0.1.0.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## Storage

Storage: folder for one person, Postgres for teams.

- **Folder** (the default): the files above, with live updates from the file system.
- **Postgres**: the same objects, one row each, in tables `projects`, `views`, `gaps`, `docs`, `doc_versions`, `approvals`, `pins`, `settings`, `toolboxes` and `reports` (each with `id`, `project_id`, a `data` jsonb column holding exactly what the file holds, `version`, `updated_at` and `updated_by`). Every canvas and MCP server on the same database stays in sync through `LISTEN`/`NOTIFY`, and a save made from a stale version is refused. The schema is plain SQL in [`migrations/postgres/`](migrations/postgres), applied on connect.

Pick one in Settings → Storage, or with `SPATIAL_VIEWS_STORAGE=postgres` and `SPATIAL_VIEWS_DATABASE_URL`. The environment wins over Settings. The URL is kept in `~/.spatial-views/config.json` (owner-only) and is never logged or shown; the canvas only sees host and database.

To move your projects, run `npx spatial-views migrate --to postgres` (or `--to folder`). It copies every project and checks the counts and a hash of every object. The source is left untouched, and a project the target already has is never overwritten. A single-repo project (`init`) always stays in its repo's `.spatial/`.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view` (flow or `kind: sequence`), `add_module`, `connect`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Swim lanes and sequences:** `set_lanes`, `assign_lane` (lanes are horizontal bands; a connection across lanes is drawn as a dependency), `add_message` (ordered calls on a sequence View).
- **Gaps:** `create_gap`, `list_gaps`, `update_gap`.
- **Pins and context:** `pin`, `list_pins`, `get_context`, `import_docs`.
- **Projects:** `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `scan_source` (read-only, size-capped), `suggest_sources` (the other repos a source points at, with evidence; read-only), `record_audit`, `save_report`. With no project in use, every other tool answers "pick a project: list_projects, then use_project".
- **Approvals:** `list_approvals`, `get_approval` (its outcome: pending, approved, approved in part or denied), for the active project. No send step: writes land in Approvals at once.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md), plus the audit Skills [`pre-audit`](skills/claude/pre-audit/SKILL.md), [`update-state`](skills/claude/update-state/SKILL.md) and [`post-audit`](skills/claude/post-audit/SKILL.md), are served as MCP prompts by the server, installed as Claude Code skills by `setup`, and ship as Cursor rules and a Windsurf rules file for `init`. They are designed to work alongside OpenSpec's own commands.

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
npm run test:ui    # Playwright: projects, and the end-to-end flow on examples/shop-openspec
```

## Credits

- The [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf), [spatialthinking.ai](https://spatialthinking.ai).
- [OpenSpec](https://github.com/Fission-AI/OpenSpec), read as an external tool and not bundled.
- [React Flow](https://reactflow.dev) (MIT), [Mermaid](https://mermaid.js.org) (MIT), [marked](https://marked.js.org) (MIT), [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 or MPL-2.0), and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT).

## License

MIT. "Spatial Views" is a trademark of Anthony Turner / NodeMax Limited. Use the code freely, but please don't name a product "Spatial Views".
