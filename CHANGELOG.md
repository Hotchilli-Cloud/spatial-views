# Changelog

## 0.2.0 (M1): Projects and the audit Skills

Point your AI at a set of repos, docs and diagrams to get the picture, keep it true, and check the build against the spec.

### Added
- **Projects.** `npx spatial-views new <name>` creates a project folder with `.spatial/project.json`: its sources (repo, docs or diagrams; Windows or POSIX paths), each source's `last_audit_sha`, and past audits. Sources are only ever read. The schema is in `schema/project.schema.json`.
- **MCP tools for projects.** `create_project`, `get_project`, `add_source`, `list_sources`, `record_audit`, and `save_report` (reports go to `.spatial/reports/*.md` and are pinned to the High Level View).
- **`scan_source`.** A read-only, size-capped read of one source:
  - repos: tree, languages, manifests, entry points, HTTP routes, queue and DB use, and calls to the other sources;
  - docs: `.md` by kind (PRD, SDD, TDD, PBI, OpenSpec);
  - diagrams: Mermaid (flowchart and sequence) and draw.io XML are parsed; images, PDFs and Miro CSVs are listed for the AI to read.
- **Swim lanes.** A View can have `lanes: [{id, label}]` and a module can have `lane`. Lanes are drawn as horizontal bands, a connection across lanes is drawn as a dependency, and dropping a module in a band moves it to that lane. MCP: `set_lanes`, `assign_lane`.
- **Sequence Views.** `kind: sequence`: the participants (the View's modules) and ordered `messages`, drawn on the canvas. MCP: `create_view` with `kind`, `add_message`, and `remove` with `message`.
- **XML.** `<Lane>`, a module's `Lane`, and `Dependency="true"` on cross-lane connections; `Kind="sequence"`, `<Participant>` and `<Message Order>`.
- **Docs in a source.** Pins and file pointers can be `<source_id>:<path>` (for example `docs:prd.md`). The file is read where it is by `pin`, `list_pins`, `get_context` and the canvas.
- **Draft Gaps.** `create_gap` with `draft: true` makes a Gap for a person to confirm; `update_gap` with `draft: false` confirms it.
- **Skills.** `pre-audit`, `update-state` and `post-audit` for Claude Code, Cursor and Windsurf, installed by `init`. The README has a "Three commands" section.
- **Demo.** `examples/shop`: three repos (api, web, worker), docs (PRD, SDD, three PBIs) and diagrams (Mermaid and draw.io), with two deliberate drifts (a missing documented endpoint and an undocumented queue). An e2e test scans all of it.

### Changed
- The M0 single-repo OpenSpec example moved to `examples/shop-openspec`.
- The lasso selects modules only.

## 0.1.0 (M0)

The first release: the React Flow canvas with live updates, JSON storage with XML for the AI, pins, OpenSpec, Mermaid, Gaps, the MCP server, the Skills `draw-system`, `gap-from-view` and `build-gap`, and `init` for Cursor, Claude Code and Windsurf.
