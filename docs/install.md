# Install

Spatial Views is two things: a canvas (`npx spatial-views`) and an MCP server (`npx spatial-views mcp`, over stdio). Both work on the repo you point them at, and keep their data in its `.spatial/` folder.

Node 20 or later.

## The quick way

From your repo's root:

```bash
npx spatial-views init   # Skills and MCP config for Cursor, Claude Code and Windsurf
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

`init` writes the files below and never overwrites one that already exists (add `--force` to replace them). To set up one editor only, add `--cursor`, `--claude` or `--windsurf`. Reload your editor afterwards so it starts the server.

Canvas options: `--port <n>` (default 4317), and `--dir <path>` (default: the current folder).

## Cursor

`.cursor/mcp.json` in the repo:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "npx",
      "args": ["-y", "spatial-views", "mcp", "--dir", "${workspaceFolder}"]
    }
  }
}
```

Skills, as Cursor rules: `.cursor/rules/draw-system.mdc`, `gap-from-view.mdc`, `build-gap.mdc`, `pre-audit.mdc`, `update-state.mdc` and `post-audit.mdc` (copies of `skills/cursor/`).

## Claude Code

`.mcp.json` in the repo root. Claude Code starts project servers in the project folder.

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "npx",
      "args": ["-y", "spatial-views", "mcp"]
    }
  }
}
```

Or from the command line: `claude mcp add spatial-views --scope project -- npx -y spatial-views mcp`.

Skills: `.claude/skills/draw-system/SKILL.md`, `gap-from-view/SKILL.md`, `build-gap/SKILL.md`, `pre-audit/SKILL.md`, `update-state/SKILL.md` and `post-audit/SKILL.md` (copies of `skills/claude/`).

## Windsurf

Windsurf keeps MCP servers in one file for the user, `~/.codeium/windsurf/mcp_config.json` (on Windows, `%USERPROFILE%\.codeium\windsurf\mcp_config.json`). Pass the repo with `--dir`:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "npx",
      "args": ["-y", "spatial-views", "mcp", "--dir", "/absolute/path/to/your/repo"]
    }
  }
}
```

Skills: one rules file, `.windsurf/rules/spatial-views.md` (a copy of `skills/windsurf/spatial-views.md`). It uses `trigger: model_decision`, so Cascade reads it when the task fits.

## From a clone

Before the npm package is out, or to work on Spatial Views itself:

```bash
git clone https://github.com/Hotchilli-Cloud/spatial-views
cd spatial-views && npm install && npm run build
node dist/cli/index.js init --dir /path/to/your/repo
node dist/cli/index.js --dir /path/to/your/repo
```

Run from a clone, `init` writes `node /path/to/spatial-views/dist/cli/index.js` into the configs instead of `npx -y spatial-views`. Everything else stays the same.

## OpenSpec

Spatial Views reads `openspec/` as it is, and needs nothing from OpenSpec to run. When `openspec/` exists, a new Gap also creates its change folder. Install OpenSpec as its docs describe, to use its own propose, apply and archive commands next to the Skills.

## Check it works

Ask your agent: "list the Spatial Views". It should call `list_views`. On a new repo it gets `[]` back; then ask "draw the system".
