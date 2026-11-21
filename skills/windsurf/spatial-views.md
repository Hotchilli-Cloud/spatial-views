---
trigger: model_decision
description: "Spatial Views: draw the system as Views (draw-system), scope a change as a Gap (gap-from-view), and build a Gap from get_context (build-gap). Use for architecture, Gaps, OpenSpec changes and get_context."
---

# Spatial Views skills

Use the `spatial-views` MCP tools. Pick the skill that fits:

- **draw-system**: Draw (or update) this repo's architecture as Spatial Views and pin the existing specs and docs to it. Use when asked to draw, map or picture the system, or when .spatial/ has no Views yet.
- **gap-from-view**: Turn a change request into a Gap scoped to selected modules on a Spatial View (and an OpenSpec change when the repo uses OpenSpec). Use when asked to "make a Gap", plan a change, or scope work on the picture.
- **build-gap**: Build a Gap from its Spatial Views context - get_context first, build only inside the scope, then archive the OpenSpec change, update the View and close the Gap. Use when asked to build, implement or apply a Gap.

## draw-system

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

Build the picture of the system with the `spatial-views` MCP tools. People see it live on the canvas (`npx spatial-views`).

### Steps
1. `list_views`. If Views exist, `get_view` the top one first and update it rather than starting again.
2. Read the repo: the top-level folders, the entry points, `openspec/project.md` and `openspec/specs/*/spec.md` when OpenSpec is used, and `docs/`.
3. **High Level**: `create_view` with `type: "high-level"`. Add one module per deployable part or major component (`add_module`, with a one-line `description`), then `connect` them with short labels for what flows (`https`, `events`, `reads`).
4. **Drill down** only where it helps: `create_view` with `from_module` makes a sub-view linked from that module. Keep each View to 3–12 modules.
5. **File pointers**: `add_file_pointer` for each module's main source folder or file.
6. **Pin what exists**: for each OpenSpec spec, `pin` it to the module(s) it describes (`openspec/specs/<capability>/spec.md`). Pin PRDs, MDDs and Feature docs to the View, module or Feature they cover. Never edit the docs.
7. `import_docs` on `docs/` (and `openspec/`) to list everything; pass `draft_views: true` only if asked to turn Mermaid flowcharts into draft Views.
8. `open_view` the top View, and report: the Views drawn, which specs went on which modules, and anything left unpinned.

### Rules
- Names a person would use, not file names. One module per real boundary.
- Don't invent parts that aren't in the code or the docs; say what you could not place.
- OpenSpec stays OpenSpec: read `openspec/`, never rewrite it.

## gap-from-view

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

A Gap is one outcome, scoped to the modules it touches. The scope is what keeps the build from guessing.

### Steps
1. **Think**: restate what is wanted and why in one or two sentences (this becomes the intent).
2. **Pick the View**: `list_views`, then `get_view` the one where the change lives. Drill down (follow `LinkedView`) until the modules are the right size.
3. **Scope**: choose only the modules the change touches. If a person has lassoed modules on the canvas, use those; `list_gaps` shows Gaps they made there.
4. **Create**: `create_gap` with `title` (verb first: "Add rate limiting"), `intent`, `view`, `modules` and a `milestone` if one is given. With OpenSpec this also creates `openspec/changes/<id>/` and pins it to the Gap.
5. **Spec it the OpenSpec way**: fill in the change's `proposal.md`, `tasks.md` and delta specs (`specs/<capability>/spec.md` with `## ADDED` / `## MODIFIED` / `## REMOVED Requirements`) using OpenSpec's own proposal command or conventions, then validate with OpenSpec (`openspec validate <id>`).
6. **Pin** any other doc the work needs to the Gap (`pin` with `gap`).
7. Report the Gap id, its modules, and the change path.

### Rules
- One Gap, one outcome. Split a request that has two.
- No modules outside the selection. If the change needs more, say so and update the Gap (`update_gap` with `modules`).
- Without OpenSpec, the Gap file is the plan: put the detail in `intent`.

## build-gap

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

### Steps
1. **Context first**: `get_context` with the Gap id (XML by default). It holds the Big Picture, the path down to the Gap's View, the Gap's modules with their connections and files, and the text of every pinned spec, change and doc. Read all of it before touching code. Note the token count.
2. **Plan** from the change's `tasks.md` (or the Gap's intent). `update_gap` with `state: "building"`.
3. **Build** inside the scope: the Gap's modules and their files. A connection marked `Outside="true"` is a contract with a module outside the Gap; keep it. Tick tasks in `tasks.md` as they are done.
4. **Test** what you built.
5. **Archive** the change with OpenSpec (its archive command, or `openspec archive <id>` on the CLI), which folds the delta specs into `openspec/specs/`.
6. **Update the picture**: `add_file_pointer` for new files; `add_module` / `connect` / `update_module` if the architecture changed; `pin` any new spec to its module.
7. **Close**: `list_gaps` shows the Gap as done once the change is archived (or `update_gap` with `state: "done"` when there is no change). The module's history now shows the change.
8. Report what changed, the files, and the tests.

### Rules
- Never build from memory of the repo: build from `get_context`.
- Don't widen the scope silently. If the work needs another module, stop and update the Gap.
- Don't mark a Gap done while its tasks or tests are failing.
