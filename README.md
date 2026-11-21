# Spatial Views

**The picture for spec-driven development.**

Specs tell the AI *what* to build. A Spatial View shows *where* it sits in the system and what it touches. Spatial Views is a canvas of your architecture that people and AI edit live. OpenSpec specs and changes, any `.md` doc, and Gaps are pinned to the modules they touch, and the AI reads all of it through MCP.

It comes from the [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf) (January 2025) at [spatialthinking.ai](https://spatialthinking.ai): the Big Picture plus the Little Picture, so the AI stops guessing.

## Quick start

```bash
cd your-repo
npx spatial-views init   # Skills + MCP config for Cursor, Claude Code and Windsurf
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

The exact MCP config for each editor is in [docs/install.md](docs/install.md). To try it on a small system that uses OpenSpec, see [examples/shop](examples/shop).

## How it works

1. **Draw**: the AI draws the system as Views (High Level, then Repo, Sub-view and Feature), and pins your existing specs and docs to it. Double-click a module to drill down; the breadcrumbs take you back up.
2. **Scope**: lasso the modules a change touches, then **Make Gap**. If the repo uses OpenSpec, this also creates the OpenSpec change.
3. **Build**: `get_context(gap)` gives the AI only what that Gap needs: the Big Picture, the Gap's modules, their connections and files, and the pinned specs and docs. It comes as XML, with a token count.
4. **Close**: archive the change. The Gap closes, and the module's history keeps the change.

Badges on each module show its specs (S), docs (D), open Gaps (G) and history (H). Click one to read it beside the canvas, with Mermaid diagrams drawn. A Mermaid flowchart in any doc becomes a draft View in one click.

## Data

Everything lives in `.spatial/` in your repo, as plain JSON that diffs cleanly:

- `views/<id>.json`: one file per View.
- `gaps/<id>.json`: one file per Gap.
- `pins.json`: maps doc paths to Views, modules, Features and Gaps. Your docs are never rewritten.
- `project.json`: a project made with `npx spatial-views new <name>`: its sources (repos, docs and diagram folders, Windows or POSIX paths) and its audits. Sources are only read.
- `reports/<name>.md`: onboarding and audit reports, pinned like any doc.

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view` (flow or `kind: sequence`), `add_module`, `connect`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Swim lanes and sequences:** `set_lanes`, `assign_lane` (lanes are horizontal bands; a connection across lanes is drawn as a dependency), `add_message` (ordered calls on a sequence View).
- **Gaps:** `create_gap`, `list_gaps`, `update_gap`.
- **Pins and context:** `pin`, `list_pins`, `get_context`, `import_docs`.
- **Projects:** `create_project`, `get_project`, `add_source`, `list_sources`, `scan_source` (read-only, size-capped), `record_audit`, `save_report`.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md) ship as Claude Code skills, Cursor rules and a Windsurf rules file. They are designed to work alongside OpenSpec's own commands.

## Develop

```bash
npm install
npm run build      # the canvas (Vite) and the CLI / MCP server (tsc)
npm test           # unit tests (vitest)
npm run test:ui    # Playwright, including the end-to-end flow on examples/shop
```

## Credits

- The [Spatial Context paper](https://spatialthinking.ai/spatial-context-paper.pdf), [spatialthinking.ai](https://spatialthinking.ai).
- [OpenSpec](https://github.com/Fission-AI/OpenSpec), read as an external tool and not bundled.
- [React Flow](https://reactflow.dev) (MIT), [Mermaid](https://mermaid.js.org) (MIT), [marked](https://marked.js.org) (MIT), [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 or MPL-2.0), and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT).

## License

MIT. "Spatial Views" is a trademark of Anthony Turner / NodeMax Limited. Use the code freely, but please don't name a product "Spatial Views".
