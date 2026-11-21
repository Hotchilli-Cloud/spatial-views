---
name: draw-system
description: Draw (or update) this repo's architecture as Spatial Views and pin the existing specs and docs to it. Use when asked to draw, map or picture the system, or when .spatial/ has no Views yet.
---

# draw-system

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

Build the picture of the system with the `spatial-views` MCP tools. People see it live on the canvas (`npx spatial-views`).

## Steps
1. `list_views`. If Views exist, `get_view` the top one first and update it rather than starting again.
2. Read the repo: the top-level folders, the entry points, `openspec/project.md` and `openspec/specs/*/spec.md` when OpenSpec is used, and `docs/`.
3. **High Level**: `create_view` with `type: "high-level"`. Add one module per deployable part or major component (`add_module`, with a one-line `description`), then `connect` them with short labels for what flows (`https`, `events`, `reads`).
4. **Drill down** only where it helps: `create_view` with `from_module` makes a sub-view linked from that module. Keep each View to 3–12 modules.
5. **File pointers**: `add_file_pointer` for each module's main source folder or file.
6. **Pin what exists**: for each OpenSpec spec, `pin` it to the module(s) it describes (`openspec/specs/<capability>/spec.md`). Pin PRDs, MDDs and Feature docs to the View, module or Feature they cover. Never edit the docs.
7. `import_docs` on `docs/` (and `openspec/`) to list everything; pass `draft_views: true` only if asked to turn Mermaid flowcharts into draft Views.
8. `open_view` the top View, and report: the Views drawn, which specs went on which modules, and anything left unpinned.

## Rules
- Names a person would use, not file names. One module per real boundary.
- Don't invent parts that aren't in the code or the docs; say what you could not place.
- OpenSpec stays OpenSpec: read `openspec/`, never rewrite it.
