---
name: build-gap
description: Build a Gap from its Spatial Views context - get_context first, build only inside the scope, then archive the OpenSpec change, update the View and close the Gap. Use when asked to build, implement or apply a Gap.
---

# build-gap

> If the spatial-views MCP tools are not available, stop and tell the user to enable the spatial-views MCP server (and to check the WSL form on Windows). Do not write your own MCP client or call the CLI directly.

## Start: pick the project
1. `list_projects`, then `use_project` with the project's name. If it isn't listed, or you can't tell which one is meant, stop and ask (a new project starts with `pre-audit`).
2. Every tool now works on that project only, and reads only its sources (`list_sources`). A path outside them is refused: don't look for another way in, ask for the folder to be added with `add_source`.

## Steps
1. **Context first**: `get_context` with the Gap id (XML by default). It holds the Big Picture, the path down to the Gap's View, the Gap's modules with their connections and files, and the text of every pinned spec, change and doc. Read all of it before touching code. Note the token count.
2. **Plan** from the change's `tasks.md` (or the Gap's intent). `update_gap` with `state: "building"`.
3. **Build** inside the scope: the Gap's modules and their files. A connection marked `Outside="true"` is a contract with a module outside the Gap; keep it. Tick tasks in `tasks.md` as they are done.
4. **Test** what you built.
5. **Archive** the change with OpenSpec (its archive command, or `openspec archive <id>` on the CLI), which folds the delta specs into `openspec/specs/`.
6. **Update the picture**: `add_file_pointer` for new files; `add_module` / `connect` / `update_module` if the architecture changed; `pin` any new spec to its module.
7. **Close**: `list_gaps` shows the Gap as done once the change is archived (or `update_gap` with `state: "done"` when there is no change). The module's history now shows the change.
8. Report what changed, the files, and the tests.

## Rules
- Never build from memory of the repo: build from `get_context`.
- Build only in the project's sources. A file outside them is out of scope: stop and say so.
- Don't widen the scope silently. If the work needs another module, stop and update the Gap.
- Don't mark a Gap done while its tasks or tests are failing.
