# Changelog

## 0.2.0 (release candidate, 27 Nov 2026)

Install once, point the AI at a project, draw its system, review AI changes as a picture, and check the build against the spec.

### Added
- **Setup and doctor.** `npx spatial-views setup` adds the MCP server to Cursor, Claude Code and Windsurf, with the right entry for Windows, WSL, macOS and Linux, and installs the Skills. `npx spatial-views doctor` starts each entry as the editor would and reports OK or the fix.
- **Projects.** A project lists its sources, and the server reads nothing outside them (symlinks and `..` included). Sources are never written to. MCP: `list_projects`, `create_project`, `use_project`, `get_project`, `add_source`, `remove_source`, `list_sources`, `scan_source`, `suggest_sources`, `record_audit`, `save_report`.
- **Audit Skills.** `pre-audit` draws the System Overview and a Sub View per repo and pins each doc. `update-state` re-reads what changed. `post-audit` lists each requirement with its evidence. All are for Claude Code, Cursor and Windsurf.
- **`check-ui` Skill.** Compares a built page with its View or spec through Playwright MCP, which you install yourself.
- **Toolbox.** Software, Cloud, AWS, Azure and Docs toolboxes in YAML. Drag a type onto the canvas; a click only shows its description. Your own go in the visible `~/SpatialViews/toolboxes` folder or the project's, and reload live. CLI: `toolbox new`, `check`, `list`. MCP: `list_toolboxes`, `list_types`, `create_type`, `create_toolbox`, `create_doc`.
- **Approvals.** AI changes to approved content wait as one pending draft per View or Doc, which the AI keeps amending. Review before and after on the canvas (new green, amended amber, deleted red), with docs as a text diff, then approve or deny all or part. Content nobody has approved is written directly. MCP: `list_approvals`, `get_approval`.
- **Versions.** Every save of a View or Doc writes a version you can compare, name and restore. MCP: `list_versions`, `get_version`, `restore_version`, `name_version`.
- **Save model.** Edits on the canvas are a local draft until Save (Ctrl/Cmd+S) or Discard.
- **Canvas.** Orthogonal connections with editable bends, auto-layout by tier with Tidy layout, a Properties panel, alignment guides, multi-select move, module colour bands, and labels that don't overlap. A right-hand bar with Settings, Home, Diagrams and Docs. Breadcrumbs, Back and browser history. A light theme by default, with Dark and System in Settings.
- **Swim lanes and sequence Views.** MCP: `set_lanes`, `assign_lane`, `add_message`.
- **Spec format per project.** Spatial Views Spec or OpenSpec.
- **Storage.** A folder (`~/SpatialViews`), with optional Postgres and `npx spatial-views migrate`.
- **Demo.** `examples/platform`: five repos with a PRD and an SDD each.

### Changed
- AI changes to approved content wait in Approvals. Set "Apply directly" in Settings for the 0.1.0 behaviour.
- Gaps, Features and the lasso are hidden unless `SPATIAL_VIEWS_EXPERIMENTAL=1`.
- Earlier builds' hidden `~/.spatial-views` moves to `~/SpatialViews` on first run.
- `init` still makes one repo its own project, with its data in `.spatial/`. The 0.1.0 OpenSpec example is now `examples/shop-openspec`.

### Fixed
- `setup` and `mcp --global` exit cleanly (no core dump).
- WSL: the Cursor config uses a form the editor can spawn, and the Skills stop when the MCP tools are missing.

## 0.1.0 (M0)

The first release: the React Flow canvas with live updates, JSON storage with XML for the AI, pins, OpenSpec, Mermaid, Gaps, the MCP server, the Skills `draw-system`, `gap-from-view` and `build-gap`, and `init` for Cursor, Claude Code and Windsurf.
