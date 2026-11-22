# Community Modules

This directory is for community-contributed extensions to Spatial Views.

**We will NEVER modify files in this directory during upgrades.**

You own this space. Build on top of Spatial Views.

## Directory Structure

```
community/
├── mcp-tools/          # Custom MCP server extensions (JS)
└── themes/             # Custom themes (CSS/JSON)
```

## Toolboxes

Toolboxes have moved to `toolboxes/*.yaml`. Your own go in `~/.spatial-views/toolboxes/` or a project's `toolboxes/` folder; `npx spatial-views toolbox new <name>` scaffolds one. See the README's "Toolboxes" section, and [CONTRIBUTING.md](../CONTRIBUTING.md#add-a-toolbox) to send one upstream.

## Adding Custom MCP Tools

Create a JS file in `mcp-tools/`:

```javascript
// community/mcp-tools/my-closed-loop.js
// Extend the MCP server with your own tools

export const tools = [
  {
    name: 'update_module_state',
    description: 'Update module state (your implementation)',
    handler: async (args, project) => {
      // Your closed loop implementation
      // We don't care - build what you need
    }
  }
];
```

## Adding Custom Themes

Create a JSON file in `themes/`:

```json
{
  "name": "Dark Neon",
  "colors": {
    "background": "#0a0a0f",
    "primary": "#00ff88",
    "secondary": "#ff00ff"
  }
}
```

## Contributing Back

If you build something useful, consider:
1. Opening a PR to add it as an official module
2. Publishing as a separate npm package
3. Sharing in the community Discord

## License

Community modules are yours. License them however you want.
