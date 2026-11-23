---
name: update-state
description: Keep a Spatial Views project true - re-read only what changed in each source since its last audit, update the Views and file pointers, and write a short changes report. Use for "update-state <project>" (no paths needed; the project knows its sources).
description_experimental: Keep a Spatial Views project true - re-read only what changed in each source since its last audit, update the Views and file pointers, close Gaps whose code has landed, flag new drift as draft Gaps, and write a short changes report. Use for "update-state <project>" (no paths needed; the project knows its sources).
---

# update-state

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

## Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

`update-state <project>`. You don't need any paths: the project knows its sources.

Use the `spatial-views` MCP tools. The sources are only read.

## Spec format
Call `get_project` once and read its spec_format (Settings → Project → Spec format). Read and write specs in that format only:
- **spatial-views**: the specs are PRD, MDD and Gap docs (`specs/prd/`, `specs/mdd/`, `specs/gaps/`). A Gap here is a doc: title, intent, modules, acceptance.
- **openspec**: the specs are `openspec/specs/<capability>/spec.md`, and proposed work is a change in `openspec/changes/<id>/` (`proposal.md`, `tasks.md`, delta specs under `specs/`). Don't write PRD, MDD or Gap docs.

## Steps
1. `get_project` and `list_sources`. Note each source's `last_audit_sha`.
2. **What changed.** For a repo, list the files changed since its `last_audit_sha`, with a read-only git command run in the source (`git diff --name-status <sha> HEAD`, plus `git status --porcelain` for uncommitted work). For a docs or diagrams folder, which isn't a git repo, `last_audit_sha` is a time: take the files whose mtime is later. If a source has no `last_audit_sha`, run `pre-audit` instead.
3. **Re-read.** `scan_source` on each changed source, and read the changed files themselves. Leave alone anything that hasn't changed.
4. **Update the picture.**
   - `list_views` and `get_view` the Views that hold the changed files (look for their file pointers).
   - Add, rename or remove modules (`add_module`, `update_module`, `remove`), and connections and messages (`connect`, `add_message`), keeping to the drawing rules below. A new module gets its `type` (`list_types`). Fix the file pointers (`add_file_pointer`, as `<source_id>:<path>`).
   - Re-`pin` new or moved docs.
<!-- experimental -->
5. **Gaps.** `list_gaps`. Close each Gap whose code has landed (`update_gap` with `state: "done"`), and say what evidence closed it (the file, the commit or the test). Leave the others alone.
6. **Drift.** Each new place where the docs and the code disagree becomes a draft Gap (`create_gap` with `draft: true`), with the evidence in `intent`. Don't raise a Gap twice: check `list_gaps` first.
7. **Report.** `save_report`, named `changes-<yyyy-mm-dd>`: for each source, what changed, then the Views updated, the Gaps closed and the new drift. Keep it short.
<!-- /experimental -->
<!-- default -->
7. **Report.** `save_report`, named `changes-<yyyy-mm-dd>`: for each source, what changed, then the Views updated and any new place where the docs and the code disagree. Keep it short. If nothing changed, don't write a report.
<!-- /default -->
8. **Record.** `record_audit` with `kind: "update-state"`, `report` set to that report, and `sources` set to the sources you re-read.
9. Report the same summary back in a few lines, and `open_view` the View that changed most.

## Drawing rules (draw it as an architect would)
- **Top down.** Frontend at the top, then the gateway and the API, then the services side by side, then workers and queues, and the data stores at the bottom. Externals (payments, email, someone else's API) go to the side. The `type` says where a module goes (each type has a `tier` in `list_types`), so give every module the type that fits and the layout puts it in its row.
- **One module per real deployable or store**: a frontend, a service you deploy, a database, a queue, an external service. Not a folder, a class or a library.
- **Short labels**: a module name of one to three words ("Pricing", "Orders DB"), a connection label of a word or two (`https`, `/prices`, `order.created`).
- **No more than about 9 modules on a View.** When there are more, group them and drill into Sub Views (`create_view` with `from_module`) instead.
- Leave out `x` and `y` on `add_module`: the layout places each module as you draw (top down, by tier, orthogonal lines that leave from the bottom and enter from the top). On a View a person has arranged, only what you add is placed. Call `layout_view` only when a person asks to tidy a View.

## Rules
- Change only what changed. Don't redraw Views that are still true.
- Never write to a source. The git commands are read-only: no checkout, no fetch, no stash.
<!-- experimental -->
- Close a Gap only with evidence.
<!-- /experimental -->
- **Approvals**: a new project, and a View or Doc you make that no person has approved yet, take your writes directly. Only a change to approved content waits, as a draft of that View or Doc: the reply says "pending in Approvals" and where it stands, e.g. "amended pending approval #12 (3 revisions, from v4)", and nothing is live yet. A later write to the same View or Doc amends that same draft (a new revision), so keep working; there is nothing to send. When you are done, tell the person what is waiting in their words ("amended pending approval #12"), and check `get_approval` later for the outcome (approved, approved in part or denied, with any note). If nothing changed, nothing waits.
