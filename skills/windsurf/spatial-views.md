---
trigger: model_decision
description: "Spatial Views: draw the system as Views (draw-system) and audit a project of repos and docs (pre-audit, update-state, post-audit), and check a built page against its View or spec (check-ui). Use for architecture diagrams, the docs pinned to them, audits and UI checks."
---

# Spatial Views skills

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

Use the `spatial-views` MCP tools. Pick the skill that fits:

- **draw-system**: Draw (or update) a project's architecture as Spatial Views and pin the existing specs and docs to it. Use when asked to draw, map or picture the system, or when the project has no Views yet.
- **pre-audit**: In one go, create the project (if missing) from one or more repos and doc folders, and draw it - the System Overview (one module per repo, connected), a Sub View for each - and pin each doc to the module it describes. Nothing else. Use for "pre-audit <project> <path...>" on an empty or new project.
- **update-state**: Keep a Spatial Views project true - re-read only what changed in each source since its last audit, update the Views and file pointers, and write a short changes report. Use for "update-state <project>" (no paths needed; the project knows its sources).
- **post-audit**: Check the build against the spec - list every requirement in the pinned specs and docs, find evidence for each (a file, test or View) or mark it missing, and write audit-report.md with a coverage figure pinned to the System Overview. Use for "post-audit <project>" or "did we build what the specs say?".
- **check-ui**: Open the page being built in a browser (Microsoft's Playwright MCP), screenshot it, and compare it with the View or spec it was built from, then report the differences as a short table. Reports only, never changes the spec or the code. Use for "check-ui <url> <view or spec>" or when asked whether the UI matches its design.

## draw-system

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

Build the picture of the system with the `spatial-views` MCP tools. People see it live on the canvas (`npx spatial-views`).

### Steps
1. `list_views`. If Views exist, `get_view` the top one (the System Overview) first and update it rather than starting again.
2. Read the project's sources: `scan_source` each one for the top-level folders, the entry points, `openspec/project.md` and `openspec/specs/*/spec.md` when OpenSpec is used, and the docs.
3. **System Overview**: the project's high-level View (`create_view` with `type: "high-level"` only if there is none). Add one module per deployable part or major component (`add_module`, with a one-line `description`), then `connect` them with short labels for what flows (`https`, `events`, `reads`).
4. **Drill down** only where it helps: `create_view` with `from_module` makes a sub-view linked from that module. Keep each View to 3 to 9 modules.
5. **File pointers**: `add_file_pointer` for each module's main source folder or file: `<source_id>:<path>` (repo-relative in a single-repo project).
6. **Pin what exists**: for each OpenSpec spec, `pin` it to the module(s) it describes (`<source_id>:openspec/specs/<capability>/spec.md`). Pin PRDs, MDDs and Feature docs to the View, module or Feature they cover. Never edit the docs.
7. In a single-repo project, `import_docs` on `docs/` (and `openspec/`) lists everything; pass `draft_views: true` only if asked to turn Mermaid flowcharts into draft Views.
8. `open_view` the top View, and report: the Views drawn, which specs went on which modules, and anything left unpinned.

### Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

### Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Names a person would use, not file names.
- Don't invent parts that aren't in the code or the docs; say what you could not place.
- OpenSpec stays OpenSpec: read `openspec/`, never rewrite it.
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.

## pre-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`pre-audit <project> <path> [<path> ...]`. One path is enough: `pre-audit XYZ c:\git\1`. Several work too: `pre-audit payments c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`.

This one command does it all. The user never has to say "create the project", "create the System Overview" or "add the repos": do each of those yourself, in order, without asking.

Use the `spatial-views` MCP tools. The sources are only read: never write, move or reformat anything in them. Everything you make goes in the project's own folder (`~/SpatialViews/projects/<slug>/`).

### Start: the project
1. `list_projects`. If `<project>` is there, `use_project` it. If not, `create_project` with that name: the System Overview is made with it, and it becomes the active project.
2. Every tool now works on that project only, and reads only the folders you add. Nothing else on disk is read, even if it sits next to them.
3. Before you change a View that already has modules, `name_version` it with `name: "before pre-audit"`, so a person can preview and restore it from History.

### Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

### Steps
1. **Sources.** For each path given, `add_source` with the full path. It is a repo if it has `.git`, else docs. Pass `kind` when the folder name doesn't say which. Paths can be Windows or POSIX. Each repo gets a module on the System Overview. If no path was given and the project has no sources, ask for one path, then go on.
2. **Read.** `scan_source` on each source. Repos: the parts, entry points, HTTP routes, queues, stores, and how the repos call each other. Docs: read each PRD and SDD (and any other `.md`): which part of the system it is about.
3. **System Overview.** It already has one module per repo. `list_types` once, then `update_module` each repo module: the name a person would use ("Pricing", not `pricing-svc`), its `type` and a one-line `description`. `connect` the modules that call each other, with short labels (`https`, `/products`, `products.changed`). Keep the System Overview to the repos and the connections between them.
4. **Sub Views.** For each repo module, `create_view` with `type: "sub-view"` and `from_module` set to it, named after it. Add its main parts with `add_module` (3 to 6 modules, each with its `type` and the properties you know), `connect` them with short labels, and `add_file_pointer` on each (`<source_id>:<path>`).
5. **Pin.** `pin` each doc to the module it describes: an area's PRD and SDD go on that area's module on the System Overview (`docs:pricing/SDD.md` on Pricing). A doc about the whole system goes on the System Overview itself.
6. **Record.** `record_audit` with `kind: "pre-audit"`. This sets each source's last audit commit.
7. `open_view` the System Overview, and report in a few lines: the Views drawn, the docs pinned, and anything you could not place.

### Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

### Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Draw only what the code, docs or diagrams show. If you infer something, say so in the module's `description`.
- Use names a person would use, not file names. Keep each Sub View to 3 to 6 modules.
- Never write to a source.
- Read only the project's sources. If a flow leads to a folder that isn't one, say so; don't read it.
- Draw and pin, nothing else: no reports, no sequence Views, no changes for drift. If the docs and the code disagree, say so in your report; a person decides which is right.
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.

## update-state

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`update-state <project>`. You don't need any paths: the project knows its sources.

Use the `spatial-views` MCP tools. The sources are only read.

### Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

### Steps
1. `get_project` and `list_sources`. Note each source's `last_audit_sha`.
2. **What changed.** For a repo, list the files changed since its `last_audit_sha`, with a read-only git command run in the source (`git diff --name-status <sha> HEAD`, plus `git status --porcelain` for uncommitted work). For a docs or diagrams folder, which isn't a git repo, `last_audit_sha` is a time: take the files whose mtime is later. If a source has no `last_audit_sha`, run `pre-audit` instead.
3. **Re-read.** `scan_source` on each changed source, and read the changed files themselves. Leave alone anything that hasn't changed.
4. **Update the picture.**
   - `list_views` and `get_view` the Views that hold the changed files (look for their file pointers).
   - Add, rename or remove modules (`add_module`, `update_module`, `remove`), and connections and messages (`connect`, `add_message`), keeping to the drawing rules below. A new module gets its `type` (`list_types`). Fix the file pointers (`add_file_pointer`, as `<source_id>:<path>`).
   - Re-`pin` new or moved docs.
5. **Report.** `save_report`, named `changes-<yyyy-mm-dd>`: for each source, what changed, then the Views updated and any new place where the docs and the code disagree. Keep it short. If nothing changed, don't write a report.
6. **Record.** `record_audit` with `kind: "update-state"`, `report` set to that report, and `sources` set to the sources you re-read.
7. Report the same summary back in a few lines, and `open_view` the View that changed most.

### Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

### Rules
- Change only what changed. Don't redraw Views that are still true.
- Never write to a source. The git commands are read-only: no checkout, no fetch, no stash.
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.

## post-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`post-audit <project>`: did we build what the specs say?

Use the `spatial-views` MCP tools. The sources are only read.

### Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

### Steps
1. `get_project`, `list_sources` and `list_pins`. The pinned specs and docs are what you audit against.
2. **Requirements.** Read each pinned spec and doc: OpenSpec requirements, PRD and SDD statements, PBI acceptance criteria, and documented endpoints, queues and flows. List each requirement once, with an id (for example `R1`) and where it is stated (`<source_id>:<path>` and the heading or line).
3. **Evidence.** For each requirement, look for evidence:
   - **file**: the code that does it (`scan_source` routes, queues and DB use, then the file and line);
   - **test**: a test that checks it;
   - **View**: the module, connection or sequence message that shows it.
   Mark each requirement **met** (evidence found), **partial** (some of it, and say what's missing) or **missing**. A requirement is never met without evidence.
4. **Coverage.** Coverage is met / total, as a percentage. Count partial as not met, and give its count separately.
5. **Report.** `save_report`, named `audit-report`:
   - a header line: the date, the project, and coverage `N% (met/total)`, with partial and missing counts;
   - a table: id, requirement, where it is stated, status, evidence;
   - a list of the misses.
   It is pinned to the System Overview.
6. **Record.** `record_audit` with `kind: "post-audit"` and `report: "audit-report"`.
7. Report the coverage figure and the misses.

### Rules
- Quote requirements as they are written. Don't reword them to fit the code.
- Every "met" cites a file and line, a test, or a View.
- Never fix code in an audit. Report the miss.
- Never write to a source.

## check-ui

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`check-ui <url> <view or spec>`, for example `check-ui http://localhost:5173/settings "Settings screen"` or `check-ui http://localhost:3000 docs/specs/checkout.md`.

You need two things: the URL of the page being built, and the View or spec doc it was built from. If either is missing, ask for it.

### Start: the project and the browser
1. `list_projects`, then `use_project` with the project's name. If you can't tell which one is meant, stop and ask.
2. Check that the Playwright MCP tools are there (`browser_navigate`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot`). If they are not, stop and tell the user to add Microsoft's Playwright MCP (`@playwright/mcp`) themselves, as the README shows under "Check the UI with Playwright MCP". Never install it yourself.

### Steps
1. **Read what it should be.** For a View: `list_views`, then `get_view` it, and `list_pins` for the specs pinned to it; read those too. For a spec doc: read the file. List every screen, section, module, label, button, field and state (empty, loading, error) it names, in the order it gives them.
2. **Open the page.** `browser_resize` to a desktop size (1440 by 900), then `browser_navigate` to the URL. If it doesn't load, stop and report that.
3. **Look at it.** `browser_take_screenshot` (full page) and note where it was saved. `browser_snapshot` for the page's text, headings, landmarks and controls.
4. **Light and dark.** If the app has both, switch with `browser_emulate_media` (`colorScheme: "dark"`) or the app's own theme toggle, and take a second screenshot and snapshot. Then switch back.
5. **Compare.** Check each item from step 1 against the snapshot and the screenshot:
   - Present: every screen, section, module, label and state the spec names is on the page.
   - Order: the layout follows the spec (top to bottom, left to right).
   - Text: headings, labels and button text match the spec's words.
   - Nothing extra: anything on the page the spec doesn't name.
   - Both themes: text readable and nothing missing in light and dark.
6. **Report.** A short table, one row per difference:

   | Expected (spec) | Seen on page | Where | Severity |
   |---|---|---|---|
   | "Save" button under the form | missing | Settings, Profile section | high |

   Severity: **high** (missing or wrong function), **medium** (wrong order, wrong text), **low** (spacing, colour, small extras). Then the screenshot paths, and one line saying what matched. If nothing differs, say so.

### Rules
- Report only. Never change the spec, the View or the code in this skill, and never fix what you find; a person decides what to do.
- Compare with what the spec says, not with what you think looks good.
- Say what you could not check (a state you could not reach, a page behind a login).
