# Spatial Views™

**Visual architecture for AI-assisted development.**

Draw your system → Export context → AI understands → AI builds.

![Spatial Views](https://img.shields.io/badge/status-beta-blue)
![License](https://img.shields.io/badge/license-MIT-green)

## What is this?

Spatial Views lets you visually design system architecture that AI coding assistants can understand. Instead of describing your system in text, you draw it - and AI sees the connections, data flows, and boundaries.

```
┌─────────────┐      ┌─────────────┐      ┌─────────────┐
│  Frontend   │──────│ API Gateway │──────│Auth Service │
│   NextJS    │      │     Go      │      │   FastAPI   │
└─────────────┘      └─────────────┘      └─────────────┘
                            │
                     ┌──────┴──────┐
                     │             │
              ┌──────▼────┐  ┌─────▼─────┐
              │ Products  │  │  Orders   │
              │  FastAPI  │  │  FastAPI  │
              └───────────┘  └───────────┘
```

When you ask Cursor: *"Add error handling to Auth Service"*

Cursor calls the MCP server, gets the context, and knows:
- Auth Service is FastAPI
- It connects to PostgreSQL for data
- It sends tokens to Redis Cache
- Errors should go to the Error Handler

## Quick Start

```bash
git clone https://github.com/Hotchilli-Cloud/spatial-views
cd spatial-views
npm install
npm run build

npm start          # canvas on http://127.0.0.1:4317 (or: npm run dev)
npm run mcp        # MCP server on stdio, for Cursor / Claude Code
```

## Connect to Cursor

Add to your Cursor MCP settings:

```json
{
  "spatial-views": {
    "command": "node",
    "args": ["/path/to/spatial-views/dist/cli/index.js", "mcp"]
  }
}
```

Now Cursor can access your architecture context.

## Key Features

### Visual Architecture
- Drag-and-drop modules from YAML-driven toolbox
- Connect with labeled relationships
- Multiple views (high-level, detailed)
- Line types: solid (real path), dashed (functional), dotted (data)

### MCP Server (AI Context)
- `get_view_xml` - Architecture as AI-readable XML
- `get_feature_context` - Scoped context for a feature
- `find_path` - Trace connections between modules
- `list_modules`, `get_module` - Module details
- `create_feature` - Create features from modules

### Features & Docs
- Create features from lasso-selected modules
- Tag docs to features
- Feature Docs go to AI, guides stay human-only

### Community Modules
- Add custom toolbox items in `community/toolbox-modules/`
- We never touch your community additions on upgrades
- Build AWS, GCP, Kubernetes modules - share with others

## Export Formats

### XML (AI-optimized)
```xml
<View Name="Main" Type="normal">
  <Module Name="Auth Service" Type="fastapi">
    <NextModule>
      <Condition Value="token" GoTo="Redis Cache" LineType="solid"/>
      <Condition Value="error" GoTo="Error Handler" LineType="dashed"/>
    </NextModule>
  </Module>
</View>
```

### JSON (full data)
Complete project with positions, colors, all metadata.

## Project Structure

```
spatial-views/
├── src/
│   ├── app/                # React Flow canvas (Vite + React)
│   ├── cli/                # `spatial-views` and `spatial-views mcp`
│   ├── core/               # Schema and .spatial/ storage (shared)
│   └── mcp/                # MCP server (official TypeScript SDK)
├── test/                   # vitest
├── community/              # Your custom modules (never touched)
│   ├── toolbox-modules/    # Custom toolbox items
│   ├── mcp-tools/          # Custom MCP extensions
│   └── themes/             # Custom themes
└── docs/                   # Documentation
    ├── features/           # Feature docs (AI reads)
    ├── guides/             # Human guides
    └── reference/          # API reference
```

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| Arrow keys | Move selected modules |
| Shift + Arrow | Fine move (1px) |
| Delete/Backspace | Delete selected |
| Ctrl/Cmd + A | Select all |
| Shift + Click (connection) | Add bend point |
| Right-click (bend point) | Delete bend point |
| Double-click module | Edit label |
| Double-click connection | Edit result label |

## Customizing the Toolbox

Edit `src/config/toolbox.yaml` or add files to `community/toolbox-modules/`:

```yaml
categories:
  - name: "Your Category"
    icon: "Server"
    modules:
      - name: "Custom Module"
        techType: "custom"
        icon: "Box"
        defaultColor: "#10b981"
        properties:
          - name: "endpoint"
            type: "text"
            label: "API Endpoint"
```

## MCP Tools Reference

| Tool | Description |
|------|-------------|
| `get_project` | Full project structure |
| `list_views` | All views with stats |
| `get_view` | Single view JSON |
| `get_view_xml` | View as AI-readable XML |
| `list_modules` | Modules in a view |
| `get_module` | Module details + connections |
| `list_features` | All features |
| `get_feature_context` | Feature-scoped XML context |
| `get_architecture_summary` | High-level stats |
| `create_feature` | Create feature from modules |
| `get_module_connections` | In/out connections |
| `find_path` | Path between modules |

## Enterprise

For agent orchestration, ticket workflows, squads, and closed-loop development:

**[AGIAgent.bot](https://agiagent.bot)** - The full platform with:
- AI agents that build features
- Squad coordination
- Ticket management
- Closed-loop state updates (nonExist → Exist)
- File pointer tracking

## Trademark Notice

**Spatial Views™** is a trademark of Anthony Turner / NodeMax Limited.

You are free to use this open source software under the MIT License. However, you may not create a commercial product using "Spatial Views" as the product name. The name "Spatial Views" is reserved.

## License

MIT - Build whatever you want (except using our name).

---

Built by [Hotchilli.ai](https://hotchilli.ai) | Views, not Docs.
