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

JSON Schemas are in [`schema/`](schema). The AI gets XML by default; pass `format=json` for JSON.

## MCP tools

- **Read and show:** `list_views`, `get_view`, `open_view`.
- **Draw:** `create_view`, `add_module`, `connect`, `move_module`, `update_module`, `remove`, `link_module`, `unlink_module`, `add_file_pointer`.
- **Gaps:** `create_gap`, `list_gaps`, `update_gap`.
- **Pins and context:** `pin`, `list_pins`, `get_context`, `import_docs`.

The Skills [`draw-system`](skills/claude/draw-system/SKILL.md), [`gap-from-view`](skills/claude/gap-from-view/SKILL.md) and [`build-gap`](skills/claude/build-gap/SKILL.md) ship as Claude Code skills, Cursor rules and a Windsurf rules file. They are designed to work alongside OpenSpec's own commands.

## Troubleshooting

**Cursor on WSL.** When Cursor on Windows is connected to WSL, it starts MCP servers on the Windows side, so the `spatial-views` tools never show up. Run `npx spatial-views init` inside WSL: it detects WSL and writes `.cursor/mcp.json` in this form:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "wsl",
      "args": ["bash", "-lc", "npx -y spatial-views mcp --dir /home/you/your-repo"]
    }
  }
}
```

Then enable the server under Cursor Settings → MCP. If your repo is not in the default WSL distro, add `"-d", "<distro>"` before `"bash"`. If the tools still do not show up, the agent should stop and say so. It should not write its own MCP client.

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
