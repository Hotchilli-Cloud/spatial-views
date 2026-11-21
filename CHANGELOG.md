# Changelog

## 0.2.0 (M1): Projects first, Approvals, then the audit Skills

Install once. Point Cursor, Claude Code or Windsurf at a project, not your whole disk. Get the picture of its repos, docs and diagrams, keep it true, review every AI change before it goes live, and check the build against the spec.

### Added
- **One global install.** `npx spatial-views setup` adds `spatial-views` to the global MCP config of Cursor, Claude Code and Windsurf, in the WSL form when run in WSL, and installs the Skills in `~/.claude/skills`. No per-repo files. The server also serves the Skills as MCP prompts.
- **Projects.** They live in `~/.spatial-views/` (`SPATIAL_VIEWS_HOME` moves it): `projects.json`, and `projects/<slug>/{project.json, views/, gaps/, pins.json, reports/}`. It starts with no projects. `project.json` holds the sources (repo, docs or diagrams; Windows or POSIX paths), each source's `last_audit_sha`, and past audits. The schema is in `schema/project.schema.json`.
- **The project is the boundary, enforced in the server.** With no project in use, the tools refuse: "pick a project: list_projects, then use_project". `scan_source`, `add_file_pointer`, `pin`, `get_context` and every doc read accept only paths inside the active project's sources. Symlinks and `..` can't reach out, and a refusal lists the allowed sources. Sources are never written to.
- **MCP tools for projects.** `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `suggest_sources`, `record_audit`, and `save_report` (reports go to the project's `reports/` and are pinned to the System Overview). A new project gets a System Overview View, and each repo added gets a module on it.
- **Canvas.** A project list (empty state: "Create a project"), a project selector and a Sources panel. Switching project clears the canvas.
- **Approvals.** With "AI changes need approval" on (the default), every MCP write lands at once as a pending change in Approvals, and the live Views are not touched. There is no send step. Each agent run (MCP session) is one item, named from its changes (for example "Cursor: 2 new Views, 1 amended Doc"). Approvals belong to the active project and are stored at `projects/<slug>/approvals/<id>.json` (`.spatial/approvals/` for a single-repo project). Reads during the run see the pending changes on top of the live files.
  - **Picture diff.** The review screen shows before and after on the canvas: new in green, amended in amber, deleted in red. Docs are diffed by line and word. It works in light and dark.
  - **Decide.** Approve the whole item, deny it, or approve and deny change by change. Approve is atomic: every change must still start from what is live, otherwise nothing is applied.
  - **Follow mode.** The canvas shows the AI's change as it happens, with a toast and a Review button.
  - **Settings.** `projects/<slug>/settings.json` holds `ai_changes` (`approval` or `direct`) and `follow`, and can be changed from Settings on the canvas.
  - **MCP.** `list_approvals`, and `get_approval` (its outcome: pending, approved, approved in part or denied). A staged write's reply says it is pending. `save_report` waits for review like any doc.
  - The schemas are in `schema/approval.schema.json` and `schema/settings.schema.json`.
- **`suggest_sources`.** Finds the other repos a source points at, read-only. Each one comes with its evidence (`file:line` and the line) and the matching folders next to the project's sources; nothing in those folders is opened. `pre-audit` runs in one go and asks once whether to add them.
- **`scan_source`.** A read-only, size-capped read of one source:
  - repos: tree, languages, manifests, entry points, HTTP routes, queue and DB use, and calls to the other sources;
  - docs: `.md` by kind (PRD, SDD, TDD, PBI, OpenSpec);
  - diagrams: Mermaid (flowchart and sequence) and draw.io XML are parsed; images, PDFs and Miro CSVs are listed for the AI to read.
- **Swim lanes.** A View can have `lanes: [{id, label}]` and a module can have `lane`. Lanes are drawn as horizontal bands, a connection across lanes is drawn as a dependency, and dropping a module in a band moves it to that lane. MCP: `set_lanes`, `assign_lane`.
- **Sequence Views.** `kind: sequence`: the participants (the View's modules) and ordered `messages`, drawn on the canvas. MCP: `create_view` with `kind`, `add_message`, and `remove` with `message`.
- **XML.** `<Lane>`, a module's `Lane`, and `Dependency="true"` on cross-lane connections; `Kind="sequence"`, `<Participant>` and `<Message Order>`.
- **Docs in a source.** Pins and file pointers can be `<source_id>:<path>` (for example `docs:prd.md`). The file is read where it is by `pin`, `list_pins`, `get_context` and the canvas.
- **Draft Gaps.** `create_gap` with `draft: true` makes a Gap for a person to confirm; `update_gap` with `draft: false` confirms it.
- **Skills.** `pre-audit`, `update-state` and `post-audit` for Claude Code, Cursor and Windsurf. Every Skill starts with `list_projects`, then `use_project`, and stops if the MCP tools are missing. `pre-audit` creates the project and adds each path as a source. The README has a "Three commands" section.
- **Demo.** `examples/shop`: three repos (api, web, worker), docs (PRD, SDD, three PBIs) and diagrams (Mermaid and draw.io), with two deliberate drifts (a missing documented endpoint and an undocumented queue). Next to it are the decoy folders `examples/other-*`, which are never added. An e2e test scans the shop and checks that no decoy is touched.

### Changed
- `init` still makes one repo its own project, with its data in the repo's `.spatial/`, as in 0.1.0. In WSL it writes the WSL form of `.cursor/mcp.json`.
- The M0 single-repo OpenSpec example moved to `examples/shop-openspec`.
- The lasso selects modules only.
- AI changes no longer go live straight away: by default they wait in Approvals. Set `ai_changes` to `direct` in Settings for the 0.1.0 behaviour.

## 0.1.0 (M0)

The first release: the React Flow canvas with live updates, JSON storage with XML for the AI, pins, OpenSpec, Mermaid, Gaps, the MCP server, the Skills `draw-system`, `gap-from-view` and `build-gap`, and `init` for Cursor, Claude Code and Windsurf.
