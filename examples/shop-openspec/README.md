# Example: a small shop, specced with OpenSpec

A tiny system to try Spatial Views on: a web app, an API gateway and four services, with their
specs in `openspec/` (the OpenSpec layout) and an architecture note in `docs/`. There is no
`.spatial/` yet. Drawing it is the first step.

```bash
cp -r examples/shop-openspec /tmp/shop && cd /tmp/shop
npx spatial-views init        # Skills + MCP config for Cursor, Claude Code and Windsurf
npx spatial-views             # the canvas on http://127.0.0.1:4317
```

Then, in your editor's agent:

1. "Draw the example system". The Views draw live, and the OpenSpec specs show as badges on their modules.
2. Lasso API Gateway, Auth Service and Orders, then **Make Gap**: "Add rate limiting". The Gap and its
   OpenSpec change (`openspec/changes/add-rate-limiting/`) are created and pinned.
3. "Build that Gap". `get_context` (XML), apply, archive. The Gap closes and the modules' history shows the change.
