---
name: pre-audit
description: Point Spatial Views at a set of repos, docs and diagram folders and draw the picture - High Level, one Repo View per repo, sequence Views for the main flows, swim lanes for the work split - pin the docs, write onboarding.md, and raise a draft Gap for every place docs and code disagree. Use for "pre-audit <project> <paths...>" on an empty or new project.
---

# pre-audit

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

`pre-audit <project> <path> <path> ...`, for example `pre-audit payments c:\git\api c:\git\web c:\git\worker c:\git\docs c:\git\diagrams`.

Use the `spatial-views` MCP tools. The sources are only read: never write, move or reformat anything in them. Everything you make goes in this project's `.spatial/`.

## Steps
1. **Project.** `get_project`. If there is none, `create_project` with the project name.
2. **Sources.** For each path, `add_source`. It is a repo if it has `.git`, else docs or diagrams. Pass `kind` when the folder name doesn't say which. Paths can be Windows or POSIX. Then `list_sources`.
3. **Read repos.** `scan_source` on each repo: services, entry points, manifests, HTTP routes, queues, DB use, and how the repos call each other (cross-repo calls with a target). Open the entry points and route files the scan points at when you need more.
4. **Read docs.** `scan_source` on each docs source: PRD, SDD, TDD, PBIs, OpenSpec and any `.md`. Read each one, and list the requirements, endpoints, queues and flows it states.
5. **Read diagrams.** `scan_source` on each diagrams source. Mermaid and draw.io come back as nodes and edges. Open the images, PDFs and Miro CSVs it lists and read them yourself.
6. **Draw.**
   - A **High Level** View (`create_view`, `type: "high-level"`): one module per repo, plus the stores, queues and outside services they use, connected with short labels (`https`, `order.created`, `reads`).
   - One **Repo View** per repo (`create_view`, `type: "repo"`, with `from_module` set to its High Level module): its main parts, with `add_file_pointer` on each module. Write pointers as `<source_id>:<path>`.
   - A **sequence View** for each main flow, such as checkout (`create_view` with `kind: "sequence"`). Add the participants left to right with `add_module`, then the calls in order with `add_message` (`async` for queues, `reply` for responses).
7. **Pin.** `pin` each doc to the View or modules it describes. A doc in a source is `<source_id>:<path>`, for example `docs:pbis/PBI-2.md`.
8. **Work split.** `set_lanes` on the High Level View: one lane per engineer or team (Engineer A, Engineer B, ...), from the docs or a sensible split. `assign_lane` each module. Connections between lanes are drawn as dependencies, showing who waits on whom.
9. **Onboarding.** `save_report` named `onboarding`: what the system is, its parts, where to start reading (entry points and docs), and the main flows. It is pinned to High Level.
10. **Drift.** Compare the docs and diagrams with the code. Each place they disagree becomes a draft Gap: `create_gap` with `draft: true`, on the modules involved, with a title that says what disagrees (for example "Documented GET /orders/:id is missing in api" or "Queue order.audit in worker is not documented"). Put the evidence in `intent`: the doc and line, and the file and line.
11. **Record.** `record_audit` with `kind: "pre-audit"` and `report: "onboarding"`. This sets each source's last audit commit.
12. `open_view` High Level, and report: the Views drawn, the lanes, the docs pinned, the drift Gaps raised, and anything you could not place.

## Rules
- Draw only what the code, docs or diagrams show. If you infer something, say so in the module's `description`.
- Use names a person would use, not file names. Keep each View to 3 to 12 modules.
- Never write to a source. Reports go only through `save_report`.
- A drift Gap is a draft. A person decides whether the doc or the code is right.
