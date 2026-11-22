---
trigger: model_decision
description: "Spatial Views: draw the system as Views (draw-system) and audit a project of repos and docs (pre-audit, update-state, post-audit). Use for architecture diagrams, the docs pinned to them, and audits."
---

# Spatial Views skills

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

Use the `spatial-views` MCP tools. Pick the skill that fits:

- **draw-system**: Draw (or update) a project's architecture as Spatial Views and pin the existing specs and docs to it. Use when asked to draw, map or picture the system, or when the project has no Views yet.
- **pre-audit**: In one go, create the project (if missing) from one or more repos, docs and diagram folders, suggest the related repos it points at, and draw the picture - the System Overview, one Repo View per repo, sequence Views for the main flows - pin the docs and write onboarding.md. Use for "pre-audit <project> <path...>" (one path is enough) on an empty or new project.
- **update-state**: Keep a Spatial Views project true - re-read only what changed in each source since its last audit, update the Views and file pointers, and write a short changes report. Use for "update-state <project>" (no paths needed; the project knows its sources).
- **post-audit**: Check the build against the spec - list every requirement in the pinned specs and docs, find evidence for each (a file, test or View) or mark it missing, and write audit-report.md with a coverage figure pinned to the System Overview. Use for "post-audit <project>" or "did we build what the specs say?".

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
4. **Drill down** only where it helps: `create_view` with `from_module` makes a sub-view linked from that module. Keep each View to 3–12 modules.
5. **File pointers**: `add_file_pointer` for each module's main source folder or file: `<source_id>:<path>` (repo-relative in a single-repo project).
6. **Pin what exists**: for each OpenSpec spec, `pin` it to the module(s) it describes (`<source_id>:openspec/specs/<capability>/spec.md`). Pin PRDs, MDDs and Feature docs to the View, module or Feature they cover. Never edit the docs.
7. In a single-repo project, `import_docs` on `docs/` (and `openspec/`) lists everything; pass `draft_views: true` only if asked to turn Mermaid flowcharts into draft Views.
8. `open_view` the top View, and report: the Views drawn, which specs went on which modules, and anything left unpinned.

### Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- **Layout**: leave out `x` and `y` on `add_module`. The View is laid out for you as you add modules and connections (layered, left to right, orthogonal lines). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.
- Names a person would use, not file names. One module per real boundary.
- Don't invent parts that aren't in the code or the docs; say what you could not place.
- OpenSpec stays OpenSpec: read `openspec/`, never rewrite it.
- **Approvals**: if a write's reply says "pending in Approvals", nothing is live yet. There is nothing to send: every write already sits in this run's Approval item. When the work is drawn, tell the person it is waiting in Approvals, and check `get_approval` (or `list_approvals`) later for the outcome (approved, approved in part or denied, with any note).

## pre-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`pre-audit <project> <path> [<path> ...]`. One path is enough: `pre-audit XYZ c:\git\1`. Several work too: `pre-audit payments c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`.

This one command does it all. The user never has to say "create the project", "create the System Overview" or "add the repos": do each of those yourself, in order, without asking. The only question you ask is the one in step 3, and only once.

Use the `spatial-views` MCP tools. The sources are only read: never write, move or reformat anything in them. Everything you make goes in the project's own folder (`~/.spatial-views/projects/<slug>/`).

### Start: the project
1. `list_projects`. If `<project>` is there, `use_project` it. If not, `create_project` with that name: the System Overview is made with it, and it becomes the active project.
2. Every tool now works on that project only, and reads only the folders you add. Nothing else on disk is read, even if it sits next to them.

### Steps
1. **Sources.** For each path given, `add_source` with the full path. It is a repo if it has `.git`, else docs or diagrams. Pass `kind` when the folder name doesn't say which. Paths can be Windows or POSIX. Each repo gets a module on the System Overview. If no path was given and the project has no sources, ask for one path, then go on.
2. **Read.** `scan_source` on each source:
   - Repos: services, entry points, manifests, HTTP routes, queues, DB use, and how the repos call each other (cross-repo calls with a target). Open the entry points and route files the scan points at when you need more.
   - Docs: PRD, SDD, TDD, PBIs, OpenSpec and any `.md`. Read each one, and list the requirements, endpoints, queues and flows it states.
   - Diagrams: Mermaid and draw.io come back as nodes and edges. Open the images, PDFs and Miro CSVs it lists and read them yourself.
3. **Related repos (ask once).** `suggest_sources` on each repo source. Merge the answers by name, and leave out any that is already a source. If there are any, show them in one short list: the name, the evidence (`file:line` and the line itself) and the folder it would add (`candidate_paths`), or "no folder found". Then ask once: "Add these to <project>?" (all, some, or none).
   - One path given: wait for the answer. On a yes, `add_source` each chosen folder and `scan_source` it, then go on. On a no, go on with what you have.
   - Several paths given: show the list and ask, but don't wait. Go on with the paths you were given. If the answer comes back yes, `add_source` and `scan_source` the chosen folders, then add them to the Views.
   - Never `add_source` a suggestion without a yes. Never read a suggested folder before it is added. A suggestion with no folder is only reported.
4. **Draw.**
   - The **System Overview** (made with the project, one module per repo already): add the stores, queues and outside services the repos use, and connect them with short labels (`https`, `order.created`, `reads`).
   - One **Repo View** per repo (`create_view`, `type: "repo"`, with `from_module` set to its System Overview module): its main parts, with `add_file_pointer` on each module. Write pointers as `<source_id>:<path>`.
   - A **sequence View** for each main flow, such as checkout (`create_view` with `kind: "sequence"`). Add the participants left to right with `add_module`, then the calls in order with `add_message` (`async` for queues, `reply` for responses).
5. **Pin.** `pin` each doc to the View or modules it describes. A doc in a source is `<source_id>:<path>`, for example `docs:pbis/PBI-2.md`.
6. **Onboarding.** `save_report` named `onboarding`: what the system is, its parts, where to start reading (entry points and docs), and the main flows. It is pinned to the System Overview.
7. **Record.** `record_audit` with `kind: "pre-audit"` and `report: "onboarding"`. This sets each source's last audit commit.
8. `open_view` the System Overview, and report: the sources (given and added from suggestions), the Views drawn, the docs pinned, the suggestions not added, anything you could not place, and each place the docs and the code disagree (the doc and line, and the file and line). Report drift only: don't change anything for it.

### Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw. Never call `layout_view` unless a person asks.
- Draw only what the code, docs or diagrams show. If you infer something, say so in the module's `description`.
- Use names a person would use, not file names. Keep each View to 3 to 12 modules.
- Never write to a source. Reports go only through `save_report`.
- Read only the project's sources. If a flow leads to a folder that isn't one, say so; don't read it. `suggest_sources` is how to find it: it reads only inside the sources, and only lists the folders next to them.
- A person decides whether the doc or the code is right.

## update-state

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`update-state <project>`. You don't need any paths: the project knows its sources.

Use the `spatial-views` MCP tools. The sources are only read.

### Steps
1. `get_project` and `list_sources`. Note each source's `last_audit_sha`.
2. **What changed.** For a repo, list the files changed since its `last_audit_sha`, with a read-only git command run in the source (`git diff --name-status <sha> HEAD`, plus `git status --porcelain` for uncommitted work). For a docs or diagrams folder, which isn't a git repo, `last_audit_sha` is a time: take the files whose mtime is later. If a source has no `last_audit_sha`, run `pre-audit` instead.
3. **Re-read.** `scan_source` on each changed source, and read the changed files themselves. Leave alone anything that hasn't changed.
4. **Update the picture.**
   - `list_views` and `get_view` the Views that hold the changed files (look for their file pointers).
   - Add, rename or remove modules (`add_module`, `update_module`, `remove`), and connections and messages (`connect`, `add_message`). Fix the file pointers (`add_file_pointer`, as `<source_id>:<path>`).
   - Re-`pin` new or moved docs.
5. **Report.** `save_report`, named `changes-<yyyy-mm-dd>`: for each source, what changed, then the Views updated and any new place where the docs and the code disagree. Keep it short. If nothing changed, don't write a report.
6. **Record.** `record_audit` with `kind: "update-state"`, `report` set to that report, and `sources` set to the sources you re-read.
7. Report the same summary back in a few lines, and `open_view` the View that changed most.

### Rules
- Change only what changed. Don't redraw Views that are still true.
- Never write to a source. The git commands are read-only: no checkout, no fetch, no stash.

## post-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`post-audit <project>`: did we build what the specs say?

Use the `spatial-views` MCP tools. The sources are only read.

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
