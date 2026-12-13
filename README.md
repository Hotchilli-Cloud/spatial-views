# Spatial Views

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25167113.svg)](https://doi.org/10.5281/zenodo.25167113)

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes and any `.md` doc are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

![The System Overview of examples/platform, as pre-audit draws it](docs/shots/platform-system-overview.png)

## Quick start

```bash
npx spatial-views setup  # once: the MCP server for Cursor, Claude Code and Windsurf, globally
npx spatial-views doctor # check that each editor can start it
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

Install once, then point the AI at a project, not your whole disk. It starts with no projects. A project lists the folders it may read (its sources), and the server reads nothing else. The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try it, use [examples/platform](examples/platform): five repos (Frontend, API, Auth, Products, Pricing) and a PRD and an SDD for each. For a single repo that uses OpenSpec, see [examples/shop-openspec](examples/shop-openspec).

## Install

Node 20 or later. Run `setup` once where Node is, restart the editor, then run `doctor`. It starts each entry exactly as the editor would and prints OK, or what failed and the fix. Every entry uses absolute paths, so run `setup --force` again after you move a clone or change the node version.

**Windows (PowerShell).** `npx spatial-views setup`. It writes `"command": "cmd", "args": ["/c", "npx", "-y", "spatial-views", "mcp", "--global"]`, because an editor can't start a bare `npx` (it is a `.cmd`). From a clone, it writes the absolute `node.exe` and CLI path instead. Projects live in `%USERPROFILE%\SpatialViews`.

**Windows with WSL.** Run `npx spatial-views setup` inside WSL. Cursor and Windsurf get two entries in `%USERPROFILE%\.cursor\mcp.json` (and Windsurf's):
- `spatial-views` is for **WSL Remote mode** (a WSL folder). The editor starts the server inside WSL, so the entry is the absolute Linux node path. The `wsl` form fails there with `spawn wsl EACCES`.
- `spatial-views-win` is for a **plain Windows folder** with Node only in WSL. It runs the same command through `wsl bash -lc`.

Cursor also gets `spatial-views` in the WSL-side `~/.cursor/mcp.json`, which it reads in WSL Remote mode. Turn on the one that matches how you open the folder, under Cursor Settings → MCP. Source paths work in either spelling: `c:\git\api` and `/mnt/c/git/api` are the same source. If setup can't find your Windows profile, set `SPATIAL_VIEWS_WIN_HOME=C:\Users\you`. If the repo is not in the default distro, add `"-d", "<distro>"` before `"bash"`.

**macOS.** `npx spatial-views setup`. GUI apps don't get your shell's PATH, so the entry is the absolute node path (Homebrew or nvm, as found from the node you ran) and sets `PATH` to that node's folder.

**Linux.** `npx spatial-views setup`. It writes the same absolute node path form as macOS.

## Three commands

After `setup`, in Cursor, Claude Code or Windsurf:

1. **`pre-audit platform <paths>`**, for example `pre-audit platform c:\platform\frontend c:\platform\api c:\platform\auth c:\platform\products c:\platform\pricing c:\platform\docs`. It creates the project, adds each path as a source, reads them, draws the System Overview (one typed module per repo, connected), creates a Sub View for each, and pins each doc to the module it describes. Nothing else.
2. **`update-state platform`**. It re-reads only what changed since the last audit, updates the Views and file pointers, flags new drift, and writes a short changes report.
3. **`post-audit platform`**. Did we build what the specs say? It lists every requirement in the pinned specs and docs, finds evidence for each (a file, test or View) or marks it missing, and writes `audit-report.md` with a coverage figure.

Every Skill starts with `list_projects`, then `use_project`. Sources are only ever read, and the server refuses any path outside them (symlinks and `..` included), saying which sources are allowed. A doc in a source is pinned as `<source_id>:<path>`, for example `docs:prd.md`.

## Projects

A project is a name and its sources: the repos, docs and diagram folders it may read. The AI makes one with `create_project` and `add_source` (`pre-audit` does both), or you make one on the canvas and choose it in the project selector. Opening a project lands on its System Overview.

The bar on the right has Settings, Home (the System Overview), **Diagrams** (the project's Views as a tree), **Docs** (its docs as a tree) and Properties. **Settings → Project → Spec format** picks the docs it uses: Spatial Views Spec (PRD, MDD, Gap and plain docs; the default) or OpenSpec (its specs and changes).

## How it works

The AI draws the system as Views (System Overview, then Repo and Sub-views), and pins your existing specs and docs to it. You and the AI edit the same picture, live. Double-click a module to drill down; the breadcrumbs take you back up.

Connections are drawn orthogonally: straight segments with right-angle bends, leaving each module on the side that faces the other, with one label on the longest clear segment. Drag from a module's handle (any side) to another module to connect them. Select a connection to see its bends: double-click the line to add one, drag a bend or a segment to move it, and double-click a bend to remove it. Bends are saved on the connection (`bends` in the View JSON). Modules snap to a 10px grid; Ctrl+Z undoes and Ctrl+Shift+Z (or Ctrl+Y) redoes.

**Toolboxes.** The Toolbox is a slim icon bar on the right of the canvas, one icon per toolbox. Click an icon and a flyout lists its types; drag one onto the canvas to add it where you drop it (a click only shows its description). Five toolboxes are built in, each one YAML file in [`toolboxes/`](toolboxes):

| Toolbox | Types |
|---|---|
| Software | Service, Frontend, API, Database, Cache, Queue, Worker, Auth, Gateway, External system, User/Actor |
| Cloud (vendor-neutral) | Compute, Container, Function, Object storage, Block storage, Load balancer, CDN, DNS, VPC/Network, Secrets, Monitoring |
| AWS | EC2, Lambda, ECS, EKS, S3, RDS, DynamoDB, SQS, SNS, EventBridge, API Gateway, CloudFront, Route 53, Cognito, IAM, CloudWatch, VPC |
| Azure | Virtual Machine, Functions, App Service, AKS, Container Apps, Blob Storage, Azure SQL, Cosmos DB, Service Bus, Event Grid, API Management, Front Door, Entra ID, Key Vault, Monitor, VNet |
| Docs | PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc |

Turn any toolbox on or off for a project in **Settings** (`disabled_toolboxes` in the project's `settings.json`). Modules of a type in a toolbox that is off still draw.

A toolbox file holds its module types (a name, an icon, a colour token, a default size, a `tier` (its row in the layout, top to bottom: 0 users, 1 frontend, 2 gateway, 3 API, 4 service, 5 worker or queue, 6 data) or `side: right` (externals), and a properties schema) and its doc types (a markdown template using `{{title}}`, `{{module}}`, `{{view}}`, `{{date}}`; drop one on a module and the doc is made from it in `docs/`, pinned to that module and opened beside the canvas):

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/Hotchilli-Cloud/spatial-views/main/schema/toolbox.schema.json
name: Telecoms
icon: lucide:radio-tower       # lucide:<name>, or ./icons/<file>.svg next to this file
order: 50                      # place on the bar (Software 10, Cloud 20, AWS 30, Azure 40, Docs 90; default 100)
types:
  - id: telecoms-sbc           # unique across toolboxes: start it with the toolbox id
    name: SBC
    icon: lucide:shield
    color: teal                # slate gray blue indigo violet pink red orange amber green teal cyan
    size: { w: 170, h: 48 }
    tier: 4                    # its row: 0 users ... 6 data; or side: right for an external
    properties:                # type: string text number boolean enum url
      - { name: vendor, type: enum, options: [Ribbon, Oracle, AudioCodes, Other] }
      - { name: sessions, type: number, default: 1000 }
docs:
  - { id: telecoms-call-flow, name: Call flow, icon: "lucide:phone", template: "# {{title}}\n\n## Flow\n" }
```

**Your own toolboxes.** They load in this order, and a later file overrides or extends an earlier one by id (the toolbox's `id`, default the file name, and each type's `id`), changing only the fields it gives:

1. built-in: the package's `toolboxes/*.yaml`
2. user: your `SpatialViews/toolboxes/*.yaml` folder, for every project: `C:\Users\<you>\SpatialViews\toolboxes` on Windows, `/Users/<you>/SpatialViews/toolboxes` on a Mac, `~/SpatialViews/toolboxes` on Linux and WSL
3. project: `<project>/toolboxes/*.yaml` (`.spatial/toolboxes/` in a repo; commit it to share it with your team)

The user folder is made on first run, with a `README.md` and an example toolbox (`my-toolbox.yaml`) to start from. Settings has an **Open toolboxes folder** button. The folder is watched: save a new or changed file and the bar updates live, with no restart. A mistake shows as a toast naming the file and line.

`npx spatial-views toolbox new <name>` scaffolds one (`--user` for your home folder, `--out <dir>` for anywhere). `npx spatial-views toolbox check [file...]` checks them, and every problem names the file and line, e.g. `aws-extra.yaml:7:12: types[1].color: Invalid option: expected one of "slate"|"gray"|...`. A bad entry is left out and the rest still loads; the canvas lists problems in Settings. `npx spatial-views toolbox list` shows what loaded and from where. `npx spatial-views schema` writes the JSON Schemas ([`schema/toolbox.schema.json`](schema/toolbox.schema.json), [`schema/type.schema.json`](schema/type.schema.json)); the `yaml-language-server` line above gives you completion and checks in VS Code and Cursor.

The AI uses the same toolboxes: `list_toolboxes`, `list_types` (`toolbox: aws` for one), `create_type` and `create_toolbox` (it makes new types for you, in the project's toolboxes, or yours with `scope: user`), `create_doc`, and `type` / `properties` on `add_module` and `update_module`.

**Use the official AWS or Azure icons.** The built-in toolboxes use [lucide](https://lucide.dev/icons) icons and the type name. The official AWS and Azure icon sets are not bundled, because their terms limit redistribution. You can download them yourself and point the types at them:

1. Download the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/) or the [Azure architecture icons](https://learn.microsoft.com/azure/architecture/icons/), and accept their terms.
2. Copy the SVGs you want into `~/SpatialViews/toolboxes/icons/` (or a project's `toolboxes/icons/`).
3. Add a file next to them that extends the built-in toolbox by id and changes only the icons:

```yaml
# ~/SpatialViews/toolboxes/aws-icons.yaml
id: aws
types:
  - { id: aws-lambda, icon: ./icons/Arch_AWS-Lambda_48.svg }
  - { id: aws-s3, icon: ./icons/Arch_Amazon-Simple-Storage-Service_48.svg }
  - { id: aws-dynamodb, icon: ./icons/Arch_Amazon-DynamoDB_48.svg }
```

An icon path is relative to the YAML file and stays inside its folder. The SVG is drawn as an image, so nothing in it runs. `list_types` shows every type id (`aws-ec2`, `azure-functions`, ...).

**Send a toolbox upstream.** GCP, Kubernetes, Telecoms and more are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md#add-a-toolbox).

**Properties.** Select something and the Properties panel slides out from the right, beside the Toolbox bar (it closes when nothing is selected, and never shifts the canvas). It edits what is selected, live: a module's name, type, description, its type's properties, its files and its pinned docs; a connection's label and route (reset it, or delete the connection); with several modules selected, align them. Typing in one field is one undo step, and pins undo too. While dragging, a module lines up with its neighbours' edges and centres (a guide shows the match) or snaps to the grid; Shift-click (or Ctrl/Cmd-click) several modules to move them together.

**Layout.** When the AI draws a View, it is laid out as it grows, as an architect draws it: top down, one row per module type's `tier` (users, frontend, gateway, API, services side by side, workers and queues, data at the bottom), externals in a column on the right, evenly spaced, with orthogonal lines that leave from the bottom and enter from the top (MCP `layout: auto`, the default; `layout: keep` moves nothing). Once you move anything, the positions are yours: the AI then only places the modules it adds. **Tidy layout** (in the canvas controls, or `layout_view` when you ask the AI) lays out the whole View; Ctrl+Z puts it back.

**Saving and versions.** Your edits on the canvas are a local draft until you press Save (Ctrl/Cmd+S) or Discard. AI changes save at once, or wait in Approvals. Every save writes a version of the View or Doc: look at an old one, compare it, name it or restore it from Version history (click the View's name in the breadcrumb).

**Approvals.** Approvals are only for changes to content a person has approved. A new project, or a View or Doc the AI makes (pre-audit drawing a new project, a new Sub View), is written directly with no Approval, and so is every AI change to it until a person approves it (a save on the canvas, or an approved Approval). An audit that changes nothing makes no Approval. By default AI changes to approved content need approval (Settings: "AI changes need approval", or "Apply directly" for the M0 behaviour). Each such MCP write lands at once in **Approvals** as a pending draft of that View or Doc, e.g. "#12 Cursor: amended View Checkout"; there is no send step. A pending Approval is a draft the AI keeps amending: a later write to the same View or Doc, from any agent run, folds into THAT Approval as a new revision instead of opening another. Each holds its base (the last approved version), its head (the latest draft) and its revisions (when, by whom, what changed); the review shows one diff, base to head, with the revisions in a list you can open. If the AI amends it while you have it open, the screen says "Updated since you opened it: reload diff", and Approve, which applies the head you saw as a new version, refuses until you reload. Deny discards the draft and keeps the base. The canvas follows the AI and shows each change as it lands: new in green, amended in amber, deleted in red, faded and struck through. Open an item to see the before and after of each View (side by side or overlaid; click an amber module to see what changed) and each doc as a coloured text diff. Approve or Deny it all at once, or change by change.

Badges on each module show its specs (S), docs (D) and history (H). Click one to read it beside the canvas, with Mermaid diagrams drawn. A Mermaid flowchart in any doc becomes a draft View in one click.

## Data

Projects live in your `SpatialViews` folder, which is visible and easy to find: `C:\Users\<you>\SpatialViews` on Windows, `/Users/<you>/SpatialViews` on a Mac, `~/SpatialViews` on Linux and WSL. Set `SPATIAL_VIEWS_HOME` to move it. In earlier builds the home folder was the hidden `~/.spatial-views`: on first run it is moved to `~/SpatialViews` automatically, unless `SPATIAL_VIEWS_HOME` is set or a `~/SpatialViews` folder is already there (then the old folder is left alone and a note says so). The data is plain JSON that diffs cleanly:

- `toolboxes/*.yaml`: your toolboxes, with a `README.md`.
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
- `projects/<slug>/toolboxes/<id>.yaml`: the project's toolboxes.

**One repo on its own.** `npx spatial-views init` in a repo makes it a single-repo project, with its data in the repo's `.spatial/` as in 0.1.0.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## Storage

Storage is a folder: the files above in `~/SpatialViews`, with live updates from the file system. There is nothing to set up.

**Optional: Postgres for teams.** It holds the same objects, one row each, in tables `projects`, `views`, `view_versions`, `gaps`, `docs`, `doc_versions`, `approvals`, `pins`, `settings`, `toolboxes` and `reports` (each with `id`, `project_id`, a `data` jsonb column holding exactly what the file holds, `version`, `updated_at` and `updated_by`). Every canvas and MCP server on the same database stays in sync through `LISTEN`/`NOTIFY`, and a save made from a stale version is refused. The schema is plain SQL in [`migrations/postgres/`](migrations/postgres), applied on connect. Pick it in Settings → Storage, or with `SPATIAL_VIEWS_STORAGE=postgres` and `SPATIAL_VIEWS_DATABASE_URL`. The environment wins over Settings. The URL is kept in `~/SpatialViews/config.json` (owner-only) and is never logged or shown; the canvas only sees host and database.

To move your projects, run `npx spatial-views migrate --to postgres` (or `--to folder`). It copies every project and checks the counts and a hash of every object. The source is left untouched, and a project the target already has is never overwritten. A single-repo project (`init`) always stays in its repo's `.spatial/`.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view` (flow or `kind: sequence`), `add_module`, `connect`, `layout_view`, `list_types`, `create_type`, `create_doc`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Swim lanes and sequences:** `set_lanes`, `assign_lane` (lanes are horizontal bands; a connection across lanes is drawn as a dependency), `add_message` (ordered calls on a sequence View). On the canvas, add or remove a View's lanes in Settings (Lanes on this View); drop a module in a band to put it in that lane.
- **Pins:** `pin`, `list_pins`, `import_docs`.
- **Projects:** `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `scan_source` (read-only, size-capped), `suggest_sources` (the other repos a source points at, with evidence; read-only), `record_audit`, `save_report`. With no project in use, every other tool answers "pick a project: list_projects, then use_project".
- **Versions:** `list_versions`, `get_version`, `restore_version`, `name_version`, for a View or a doc. Every save (by a person or the AI) writes a version; restore writes the old one as a new version, so nothing is deleted. `name_version` without `n` snapshots the View as it is now ("before pre-audit"). On the canvas: the View's name in the breadcrumb → Version history, or Properties with nothing selected.
- **Approvals:** `list_approvals`, `get_approval` (its state in words, e.g. "amended pending approval #12 (3 revisions, from v4)", its outcome: pending, approved, approved in part or denied, and its revisions), for the active project. No send step: writes to approved content land in Approvals at once; new and never-approved content is written directly.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), plus the audit Skills [`pre-audit`](skills/claude/pre-audit/SKILL.md), [`update-state`](skills/claude/update-state/SKILL.md) and [`post-audit`](skills/claude/post-audit/SKILL.md), and [`check-ui`](skills/claude/check-ui/SKILL.md) (open the page being built, screenshot it and compare it with the View or spec it was built from; it reports only), are served as MCP prompts by the server, installed as Claude Code skills by `setup`, and ship as Cursor rules and a Windsurf rules file for `init`. They are designed to work alongside OpenSpec's own commands.

### Check the UI with Playwright MCP

`check-ui` drives a browser through Microsoft's [Playwright MCP](https://github.com/microsoft/playwright-mcp) (`@playwright/mcp`, Apache-2.0). It is not bundled with Spatial Views: you add it yourself, next to the `spatial-views` server.

- **Claude Code:** `claude mcp add playwright -- npx @playwright/mcp@latest`
- **Cursor** (`.cursor/mcp.json`) and **Windsurf** (`~/.codeium/windsurf/mcp_config.json`): add to `mcpServers`:

  ```json
  {"mcpServers": {"playwright": {"command": "npx", "args": ["@playwright/mcp@latest"]}}}
  ```

Then ask for `check-ui <url> <view or spec>`, for example `check-ui http://localhost:5173/settings "Settings screen"`. Without the Playwright tools, the Skill stops and points here; it never installs anything.

## Experimental: Gaps and Features

Gaps, Features, the lasso (Make Gap, Make Feature) and the work-split and drift-Gap steps in the Skills are kept in the code but hidden. Set `SPATIAL_VIEWS_EXPERIMENTAL=1` (for both `npx spatial-views` and the MCP server) to turn them on. It adds the Lasso and Gaps buttons and Gap badges on the canvas; the tools `create_gap`, `list_gaps`, `update_gap` and `get_context` (everything one Gap needs, as XML with a token count); and the Skills [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md). In a SKILL.md, the parts between `<!-- experimental -->` and `<!-- /experimental -->` are served only with the flag.

## Troubleshooting

**The tools don't show up.** Run `npx spatial-views doctor`. It exits non-zero on any failure and prints a one-line fix. If the tools still do not show up, the agent should stop and say so. It should not write its own MCP client.

## Recording the demo

`spatial-views demo` plays a fixed script in a 1920x1080 browser window, for screen recording. It makes a throwaway home folder (your `~/SpatialViews` is never touched), starts the canvas on it, spawns this package's own MCP server over stdio as the AI, and drives the window with Playwright as the person: a visible cursor, typing at a person's pace, and a caption for each beat. Everything runs on 127.0.0.1. The steps:

1. An empty start: no projects, then a new project, Platform.
2. pre-audit (the AI, over MCP) adds the five repos of [examples/platform](examples/platform) and draws the System Overview, module by module, then the connections, then a Sub View per area with its PRD and SDD pinned.
3. Drill into the API, and back.
4. A person's edit: drag a module, bend a connection, rename a module, Save.
5. The AI amends the View over MCP. A person saved it, so the change waits in Approvals: green added, amber amended, red removed. Approve.
6. The Docs tree: open the API gateway's PRD.
7. Version history: preview the version from before the AI's change, and restore it.

It needs Playwright's Chromium, once. In a clone of this repo Playwright is a dev dependency; elsewhere install `playwright` next to `spatial-views`.

```bash
npm install && npm run build
npx playwright install chromium
node dist/cli/index.js demo           # or: npx spatial-views demo
```

| Flag | |
| --- | --- |
| *(none)* | wait for the space key before each step: in the browser window, or in the terminal |
| `--auto` | advance on a timer instead; `--delay <ms>` between steps (default 2500) |
| `--step <n>` | start at step n, for a retake: the state steps 1 to n-1 leave is set up at once, without animation |
| `--port <n>` | the canvas port (default: a free one) |

`q` or Ctrl+C in the terminal stops it, and closing the window does too; the throwaway folder is deleted either way.

**OBS.** Add a *Window Capture* of the Chromium window (its title is the page's, Spatial Views): it is an app window with no tabs, address bar or automation bar, and the page is exactly 1920x1080, so set the canvas (Settings → Video) to 1920x1080 and the capture fills it. On a 1920x1080 screen the window's title bar pushes it past the bottom edge; use a larger screen, or *Display Capture* with a crop. The theme is light (a fresh browser profile). Start recording, click into the window, then press space for each step. For a retake of one step, `--step <n>` gets you back there in seconds.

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
