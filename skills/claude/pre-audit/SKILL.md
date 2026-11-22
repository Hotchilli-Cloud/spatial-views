---
name: pre-audit
description: In one go, create the project (if missing) from one or more repos, docs and diagram folders, suggest the related repos it points at, and draw the picture - the System Overview, one Repo View per repo, sequence Views for the main flows - pin the docs and write onboarding.md. Use for "pre-audit <project> <path...>" (one path is enough) on an empty or new project.
description_experimental: In one go, create the project (if missing) from one or more repos, docs and diagram folders, suggest the related repos it points at, and draw the picture - the System Overview, one Repo View per repo, sequence Views for the main flows, swim lanes for the work split - pin the docs, write onboarding.md, and raise a draft Gap for every place docs and code disagree. Use for "pre-audit <project> <path...>" (one path is enough) on an empty or new project.
---

# pre-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`pre-audit <project> <path> [<path> ...]`. One path is enough: `pre-audit XYZ c:\git\1`. Several work too: `pre-audit payments c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`.

This one command does it all. The user never has to say "create the project", "create the System Overview" or "add the repos": do each of those yourself, in order, without asking. The only question you ask is the one in step 3, and only once.

Use the `spatial-views` MCP tools. The sources are only read: never write, move or reformat anything in them. Everything you make goes in the project's own folder (`~/.spatial-views/projects/<slug>/`).

## Start: the project
1. `list_projects`. If `<project>` is there, `use_project` it. If not, `create_project` with that name: the System Overview is made with it, and it becomes the active project.
2. Every tool now works on that project only, and reads only the folders you add. Nothing else on disk is read, even if it sits next to them.

## Steps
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
<!-- experimental -->
6. **Work split.** `set_lanes` on the System Overview: one lane per engineer or team (Engineer A, Engineer B, ...), from the docs or a sensible split. `assign_lane` each module. Connections between lanes are drawn as dependencies, showing who waits on whom.
<!-- /experimental -->
7. **Onboarding.** `save_report` named `onboarding`: what the system is, its parts, where to start reading (entry points and docs), and the main flows. It is pinned to the System Overview.
<!-- experimental -->
8. **Drift.** Compare the docs and diagrams with the code. Each place they disagree becomes a draft Gap: `create_gap` with `draft: true`, on the modules involved, with a title that says what disagrees (for example "Documented GET /orders/:id is missing in api" or "Queue order.audit in worker is not documented"). Put the evidence in `intent`: the doc and line, and the file and line.
<!-- /experimental -->
9. **Record.** `record_audit` with `kind: "pre-audit"` and `report: "onboarding"`. This sets each source's last audit commit.
<!-- experimental -->
10. `open_view` the System Overview, and report: the sources (given and added from suggestions), the Views drawn, the lanes, the docs pinned, the drift Gaps raised, the suggestions not added, and anything you could not place.
<!-- /experimental -->
<!-- default -->
10. `open_view` the System Overview, and report: the sources (given and added from suggestions), the Views drawn, the docs pinned, the suggestions not added, anything you could not place, and each place the docs and the code disagree (the doc and line, and the file and line). Report drift only: don't change anything for it.
<!-- /default -->

## Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw. Never call `layout_view` unless a person asks.
- Draw only what the code, docs or diagrams show. If you infer something, say so in the module's `description`.
- Use names a person would use, not file names. Keep each View to 3 to 12 modules.
- Never write to a source. Reports go only through `save_report`.
- Read only the project's sources. If a flow leads to a folder that isn't one, say so; don't read it. `suggest_sources` is how to find it: it reads only inside the sources, and only lists the folders next to them.
<!-- experimental -->
- A drift Gap is a draft. A person decides whether the doc or the code is right.
<!-- /experimental -->
<!-- default -->
- A person decides whether the doc or the code is right.
<!-- /default -->
