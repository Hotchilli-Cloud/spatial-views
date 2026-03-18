# Community Modules

This directory is for community-contributed extensions to Spatial Views.

**We will NEVER modify files in this directory during upgrades.**

You own this space. Build on top of Spatial Views.

## Directory Structure

```
community/
├── toolbox-modules/    # Custom toolbox items (YAML)
├── mcp-tools/          # Custom MCP server extensions (JS)
└── themes/             # Custom themes (CSS/JSON)
```

## Adding Custom Toolbox Modules

Create a YAML file in `toolbox-modules/`:

```yaml
# community/toolbox-modules/aws-services.yaml
name: "AWS Services"
categories:
  - name: "Compute"
    modules:
      - name: "Lambda"
        techType: "lambda"
        icon: "Zap"
        defaultColor: "#ff9900"
        properties:
          - name: "runtime"
            type: "select"
            options: ["python3.11", "nodejs18.x", "go1.x"]
          - name: "memory"
            type: "number"
            label: "Memory (MB)"

      - name: "ECS Service"
        techType: "ecs"
        icon: "Server"
        defaultColor: "#ff9900"

  - name: "Storage"
    modules:
      - name: "S3 Bucket"
        techType: "s3"
        icon: "Database"
        defaultColor: "#569a31"

      - name: "DynamoDB"
        techType: "dynamodb"
        icon: "Table"
        defaultColor: "#4053d6"
```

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
