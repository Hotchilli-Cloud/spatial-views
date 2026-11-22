---
name: gap-from-view
description: Turn a change request into a Gap scoped to selected modules on a Spatial View (and an OpenSpec change when the repo uses OpenSpec). Use when asked to "make a Gap", plan a change, or scope work on the picture.
---

# gap-from-view

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

## Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

A Gap is one outcome, scoped to the modules it touches. The scope is what keeps the build from guessing.

## Steps
1. **Think**: restate what is wanted and why in one or two sentences (this becomes the intent).
2. **Pick the View**: `list_views`, then `get_view` the one where the change lives. Drill down (follow `LinkedView`) until the modules are the right size.
3. **Scope**: choose only the modules the change touches. If a person has lassoed modules on the canvas, use those; `list_gaps` shows Gaps they made there.
4. **Create**: `create_gap` with `title` (verb first: "Add rate limiting"), `intent`, `view`, `modules` and a `milestone` if one is given. With OpenSpec this also creates `openspec/changes/<id>/` and pins it to the Gap.
   If the reply says "pending in Approvals", the Gap and its change folder are not live yet: tell the person it is waiting in Approvals, and go on to step 5 only once `get_approval` says approved.
5. **Spec it the OpenSpec way**: fill in the change's `proposal.md`, `tasks.md` and delta specs (`specs/<capability>/spec.md` with `## ADDED` / `## MODIFIED` / `## REMOVED Requirements`) using OpenSpec's own proposal command or conventions, then validate with OpenSpec (`openspec validate <id>`).
6. **Pin** any other doc the work needs to the Gap (`pin` with `gap`).
7. Report the Gap id, its modules, and the change path.

## Rules
- One Gap, one outcome. Split a request that has two.
- No modules outside the selection. If the change needs more, say so and update the Gap (`update_gap` with `modules`).
- Without OpenSpec, the Gap file is the plan: put the detail in `intent`.
