# Install

Spatial Views is two things: a canvas (`npx spatial-views`) and an MCP server (`npx spatial-views mcp`, over stdio). Install it once. It starts with no projects; each project lists the folders (sources) it may read, and the server reads nothing else.

Node 20 or later.

## The quick way

```bash
npx spatial-views setup  # once, from anywhere
npx spatial-views        # the canvas on http://127.0.0.1:4317
```

`setup` adds one `spatial-views` entry to each editor's global MCP config, leaving every other entry as it is, and puts the Skills in `~/.claude/skills/`. It writes nothing into your repos. Options: `--cursor`, `--claude` or `--windsurf` for some editors only; `--force` replaces an existing `spatial-views` entry; `--dry-run` shows what it would write. Restart your editor afterwards.

The server's tools work on the active project only (`list_projects`, then `use_project`). With none in use they answer "pick a project: list_projects, then use_project". The six Skills are also served as MCP prompts, so every editor gets them from the server.

Projects and your toolboxes live in `~/SpatialViews/` (`C:\Users\<you>\SpatialViews` on Windows; set `SPATIAL_VIEWS_HOME` to move it). An old `~/.spatial-views` is moved there on first run. Canvas options: `--port <n>` (default 4317).

## The entry `setup` writes

The same in each file:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "npx",
      "args": ["-y", "spatial-views", "mcp", "--global"]
    }
  }
}
```

- **Cursor:** `~/.cursor/mcp.json`.
- **Claude Code:** `~/.claude.json` (user scope). Or: `claude mcp add spatial-views --scope user -- npx -y spatial-views mcp --global`.
- **Windsurf:** `~/.codeium/windsurf/mcp_config.json`.

## WSL

Run `setup` inside WSL. Cursor and Windsurf run on Windows and start MCP servers there, so `setup` writes their entries into your Windows profile (`/mnt/c/Users/<you>/.cursor/mcp.json` and `.codeium/windsurf/mcp_config.json`) in the WSL form:

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "wsl",
      "args": ["bash", "-lc", "npx -y spatial-views mcp --global"]
    }
  }
}
```

Claude Code runs inside WSL and gets the plain form. If `setup` can't find your Windows profile, set `SPATIAL_VIEWS_WIN_HOME=C:\Users\<you>` and run it again. If your folders are not in the default WSL distro, add `"-d", "<distro>"` before `"bash"`. Source paths can be given as `c:\git\api`; on WSL they are read from `/mnt/c/git/api`.

## One repo on its own

`init` still makes a single repo its own project, as in 0.1.0, with the data in the repo's `.spatial/`:

```bash
cd your-repo
npx spatial-views init   # Skills and MCP config in this repo, for Cursor, Claude Code and Windsurf
npx spatial-views        # the canvas, on this repo
```

It writes `.cursor/mcp.json` (`mcp --dir ${workspaceFolder}`), `.mcp.json` for Claude Code, the Skills as `.cursor/rules/*.mdc`, `.claude/skills/*/SKILL.md` and `.windsurf/rules/spatial-views.md`, and never overwrites a file that exists (`--force` replaces). In WSL it writes the WSL form of `.cursor/mcp.json`. The server then reads that repo, plus any sources added to it.

## From a clone

Before the npm package is out, or to work on Spatial Views itself:

```bash
git clone https://github.com/Hotchilli-Cloud/spatial-views
cd spatial-views && npm install && npm run build
node dist/cli/index.js setup
node dist/cli/index.js
```

Run from a clone, `setup` and `init` write `node /path/to/spatial-views/dist/cli/index.js` into the configs instead of `npx -y spatial-views`.

## OpenSpec

Spatial Views reads `openspec/` as it is, and needs nothing from OpenSpec to run. In a single-repo project with `openspec/`, a new Gap also creates its change folder. Install OpenSpec as its docs describe, to use its own propose, apply and archive commands next to the Skills.

## Check it works

Ask your agent: "list the Spatial Views projects". It should call `list_projects` and get `[]` back. Then: `pre-audit <name> <paths...>`.
