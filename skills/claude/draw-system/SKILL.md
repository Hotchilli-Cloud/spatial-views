---
name: draw-system
description: Draw (or update) a project's architecture as Spatial Views and pin the existing specs and docs to it. Use when asked to draw, map or picture the system, or when the project has no Views yet.
---

# draw-system

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

## Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

Build the picture of the system with the `spatial-views` MCP tools. People see it live on the canvas (`npx spatial-views`).

## Steps
1. `list_views`. If Views exist, `get_view` the top one (the System Overview) first and update it rather than starting again.
2. Read the project's sources: `scan_source` each one for the top-level folders, the entry points, `openspec/project.md` and `openspec/specs/*/spec.md` when OpenSpec is used, and the docs.
3. **System Overview**: the project's high-level View (`create_view` with `type: "high-level"` only if there is none). Add one module per deployable part or major component (`add_module`, with a one-line `description`), then `connect` them with short labels for what flows (`https`, `events`, `reads`).
4. **Drill down** only where it helps: `create_view` with `from_module` makes a sub-view linked from that module. Keep each View to 3 to 9 modules.
5. **File pointers**: `add_file_pointer` for each module's main source folder or file: `<source_id>:<path>` (repo-relative in a single-repo project).
6. **Pin what exists**: for each OpenSpec spec, `pin` it to the module(s) it describes (`<source_id>:openspec/specs/<capability>/spec.md`). Pin PRDs, MDDs and Feature docs to the View, module or Feature they cover. Never edit the docs.
7. In a single-repo project, `import_docs` on `docs/` (and `openspec/`) lists everything; pass `draft_views: true` only if asked to turn Mermaid flowcharts into draft Views.
8. `open_view` the top View, and report: the Views drawn, which specs went on which modules, and anything left unpinned.

## Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

## Rules
- **Types**: `list_toolboxes` once (Software, Cloud, AWS, Azure, Docs, and any of the user's or the project's), then `list_types` for the toolboxes that fit the system (`toolbox: aws` for an AWS system) and give each module the `type` that fits (Service, API, Database, Queue, Worker, Gateway..., or aws-lambda, azure-functions...) and fill in the properties you know. A doc for a module (PRD, SDD, MDD, Feature doc, ADR, Runbook, Plain doc) is `create_doc` with its doc type, which pins it there. If none fits, say so; only `create_type` or `create_toolbox` when a person asks.
- Names a person would use, not file names.
- Don't invent parts that aren't in the code or the docs; say what you could not place.
- OpenSpec stays OpenSpec: read `openspec/`, never rewrite it.
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.
