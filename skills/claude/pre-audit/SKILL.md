---
name: pre-audit
description: In one go, create the project (if missing) from one or more repos and doc folders, and draw it - the System Overview (one module per repo, connected), a Sub View for each - and pin each doc to the module it describes. Nothing else. Use for "pre-audit <project> <path...>" on an empty or new project.
description_experimental: In one go, create the project (if missing) from one or more repos, docs and diagram folders, suggest the related repos it points at, and draw the picture - the System Overview, one Repo View per repo, sequence Views for the main flows, swim lanes for the work split - pin the docs, write onboarding.md, and raise a draft Gap for every place docs and code disagree. Use for "pre-audit <project> <path...>" (one path is enough) on an empty or new project.
---

# pre-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`pre-audit <project> <path> [<path> ...]`. One path is enough: `pre-audit XYZ c:\git\1`. Several work too: `pre-audit payments c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`.

This one command does it all. The user never has to say "create the project", "create the System Overview" or "add the repos": do each of those yourself, in order, without asking.

Use the `spatial-views` MCP tools. The sources are only read: never write, move or reformat anything in them. Everything you make goes in the project's own folder (`~/SpatialViews/projects/<slug>/`).

## Start: the project
1. `list_projects`. If `<project>` is there, `use_project` it. If not, `create_project` with that name: the System Overview is made with it, and it becomes the active project.
2. Every tool now works on that project only, and reads only the folders you add. Nothing else on disk is read, even if it sits next to them.
3. Before you change a View that already has modules, `name_version` it with `name: "before pre-audit"`, so a person can preview and restore it from History.

## Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

## Steps
<!-- default -->
1. **Sources.** For each path given, `add_source` with the full path. It is a repo if it has `.git`, else docs. Pass `kind` when the folder name doesn't say which. Paths can be Windows or POSIX. Each repo gets a module on the System Overview. If no path was given and the project has no sources, ask for one path, then go on.
2. **Read.** `scan_source` on each source. Repos: the parts, entry points, HTTP routes, queues, stores, and how the repos call each other. Docs: read each PRD and SDD (and any other `.md`): which part of the system it is about.
3. **System Overview.** It already has one module per repo. `list_types` once, then `update_module` each repo module: the name a person would use ("Pricing", not `pricing-svc`), its `type` and a one-line `description`. `connect` the modules that call each other, with short labels (`https`, `/products`, `products.changed`). Keep the System Overview to the repos and the connections between them.
4. **Sub Views.** For each repo module, `create_view` with `type: "sub-view"` and `from_module` set to it, named after it. Add its main parts with `add_module` (3 to 6 modules, each with its `type` and the properties you know), `connect` them with short labels, and `add_file_pointer` on each (`<source_id>:<path>`).
5. **Pin.** `pin` each doc to the module it describes: an area's PRD and SDD go on that area's module on the System Overview (`docs:pricing/SDD.md` on Pricing). A doc about the whole system goes on the System Overview itself.
6. **Record.** `record_audit` with `kind: "pre-audit"`. This sets each source's last audit commit.
7. `open_view` the System Overview, and report in a few lines: the Views drawn, the docs pinned, and anything you could not place.
<!-- /default -->
<!-- experimental -->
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
6. **Work split.** `set_lanes` on the System Overview: one lane per engineer or team (Engineer A, Engineer B, ...), from the docs or a sensible split. `assign_lane` each module. Connections between lanes are drawn as dependencies, showing who waits on whom.
7. **Onboarding.** `save_report` named `onboarding`: what the system is, its parts, where to start reading (entry points and docs), and the main flows. It is pinned to the System Overview.
8. **Drift.** Compare the docs and diagrams with the code. Each place they disagree becomes a draft Gap: `create_gap` with `draft: true`, on the modules involved, with a title that says what disagrees (for example "Documented GET /orders/:id is missing in api" or "Queue order.audit in worker is not documented"). Put the evidence in `intent`: the doc and line, and the file and line.
9. **Record.** `record_audit` with `kind: "pre-audit"` and `report: "onboarding"`. This sets each source's last audit commit.
10. `open_view` the System Overview, and report: the sources (given and added from suggestions), the Views drawn, the lanes, the docs pinned, the drift Gaps raised, the suggestions not added, and anything you could not place.

<!-- /experimental -->

## Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

## Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Draw only what the code, docs or diagrams show. If you infer something, say so in the module's `description`.
- Use names a person would use, not file names. Keep each Sub View to 3 to 6 modules.
- Never write to a source.
- Read only the project's sources. If a flow leads to a folder that isn't one, say so; don't read it.
<!-- experimental -->
- Reports go only through `save_report`. `suggest_sources` is how to find a related repo: it reads only inside the sources, and only lists the folders next to them.
<!-- /experimental -->
<!-- experimental -->
- A drift Gap is a draft. A person decides whether the doc or the code is right.
<!-- /experimental -->
<!-- default -->
- Draw and pin, nothing else: no reports, no sequence Views, no changes for drift. If the docs and the code disagree, say so in your report; a person decides which is right.
<!-- /default -->
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.
