# Spatial Views MCP Server

Provides architectural context to AI tools like Cursor, Windsurf, and Claude Code.

## What is this?

This MCP (Model Context Protocol) server exposes your Spatial Views architecture diagrams to AI coding assistants. When you ask Cursor "build the login feature", it can call this server to understand:

- What views exist in your project
- What modules are in each view
- How modules connect to each other
- What features are defined and their scoped modules

## Installation

```bash
cd mcp-server
npm install
```

## Usage

### With Claude Code

Add to your Claude Code settings (`~/.claude/settings.json`):

```json
{
  "mcpServers": {
    "spatial-views": {
      "command": "node",
      "args": ["/path/to/spatial-views/mcp-server/index.js"],
      "env": {
        "SPATIAL_VIEWS_URL": "http://localhost:3003"
      }
    }
  }
}
```

### With Cursor

Add to Cursor MCP settings:

```json
{
  "spatial-views": {
    "command": "node",
    "args": ["/path/to/spatial-views/mcp-server/index.js"]
  }
}
```

## Available Tools

| Tool | Description |
|------|-------------|
| `get_project` | Get full project structure |
| `list_views` | List all views with module counts |
| `get_view` | Get a specific view with modules and connections |
| `get_view_xml` | Get view as XML (AI-optimized format) |
| `list_modules` | List modules in a view |
| `get_module` | Get module details with connections |
| `list_features` | List all features |
| `get_feature_context` | Get XML context for a feature (scoped modules only) |
| `get_architecture_summary` | High-level architecture overview |

## Example: AI Understanding Your Architecture

When you tell Cursor: "Add error handling to the Auth Service"

Cursor calls `get_view_xml("Main Architecture")` and receives:

```xml
<?xml version="1.0" encoding="utf-8" ?>
<View Name="Main Architecture" Type="normal">
  <Modules>
    <Module Name="Auth Service" Type="fastapi">
      <Description>Handles user authentication</Description>
      <NextModule>
        <Condition Value="token" GoTo="Redis Cache" LineType="solid"/>
        <Condition Value="error" GoTo="Error Handler" LineType="dashed"/>
      </NextModule>
    </Module>
  </Modules>
</View>
```

Now Cursor knows:
- Auth Service is FastAPI
- It connects to Redis Cache for tokens
- It has an Error Handler for failures
- The connection types (solid = real path, dashed = error path)

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `SPATIAL_VIEWS_URL` | `http://localhost:3003` | URL of Spatial Views app |
| `STORAGE_PATH` | `../src/config/demo-project.json` | Path to project file |

## Open Source

This is the open source context provider. For full agent orchestration, ticket management, and closed-loop development, see [AGIAgent](https://agiagent.bot).
