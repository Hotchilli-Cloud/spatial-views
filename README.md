# Spatial Views

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes, any `.md` doc, and Gaps are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

## Quick start

```bash
npx spatial-views setup  # once: the MCP server for Cursor, Claude Code and Windsurf, globally
npx spatial-views doctor # check that each editor can start it
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

Install once, then point the AI at a project, not your whole disk. It starts with no projects. A project lists the folders it may read (its sources), and the server reads nothing else. The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try the three commands, use [examples/shop](examples/shop): three repos, docs and diagrams, with two deliberate drifts. For a single repo that uses OpenSpec, see [examples/shop-openspec](examples/shop-openspec).

## Install

Node 20 or later. Run `setup` once where Node is, restart the editor, then run `doctor`. It starts each entry exactly as the editor would and prints OK, or what failed and the fix. Every entry uses absolute paths, so run `setup --force` again after you move a clone or change the node version.

**Windows (PowerShell).** `npx spatial-views setup`. It writes `"command": "cmd", "args": ["/c", "npx", "-y", "spatial-views", "mcp", "--global"]`, because an editor can't start a bare `npx` (it is a `.cmd`). From a clone, it writes the absolute `node.exe` and CLI path instead. Projects live in `%USERPROFILE%\.spatial-views`.

**Windows with WSL.** Run `npx spatial-views setup` inside WSL. Cursor and Windsurf get two entries in `%USERPROFILE%\.cursor\mcp.json` (and Windsurf's):
- `spatial-views` is for **WSL Remote mode** (a WSL folder). The editor starts the server inside WSL, so the entry is the absolute Linux node path. The `wsl` form fails there with `spawn wsl EACCES`.
- `spatial-views-win` is for a **plain Windows folder** with Node only in WSL. It runs the same command through `wsl bash -lc`.

Turn on the one that matches how you open the folder, under Cursor Settings → MCP. Source paths work in either spelling: `c:\git\api` and `/mnt/c/git/api` are the same source. If setup can't find your Windows profile, set `SPATIAL_VIEWS_WIN_HOME=C:\Users\you`. If the repo is not in the default distro, add `"-d", "<distro>"` before `"bash"`.

**macOS.** `npx spatial-views setup`. GUI apps don't get your shell's PATH, so the entry is the absolute node path (Homebrew or nvm, as found from the node you ran) and sets `PATH` to that node's folder.

**Linux.** `npx spatial-views setup`. It writes the same absolute node path form as macOS.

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

**One repo on its own.** `npx spatial-views init` in a repo makes it a single-repo project, with its data in the repo's `.spatial/` as in 0.1.0.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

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

**The tools don't show up.** Run `npx spatial-views doctor`. It exits non-zero on any failure and prints a one-line fix. If the tools still do not show up, the agent should stop and say so. It should not write its own MCP client.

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
