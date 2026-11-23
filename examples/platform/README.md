# Example: platform

A small, invented commerce platform for trying Spatial Views: five repos and a folder of docs.

| Folder | What it is |
|---|---|
| `frontend/` | The storefront (browser): browse, search, a product's price, sign in. |
| `api/` | The API gateway: one front door; checks tokens, limits rates, forwards. |
| `auth/` | Sign-in and short-lived tokens (Postgres users, JWKS). |
| `products/` | The catalogue (Postgres), search, and `products.changed` events. |
| `pricing/` | Prices and quotes, a Redis cache, and it follows `products.changed`. |
| `docs/<area>/` | A short PRD and an SDD for each of the five areas. |

## Try it

```bash
cp -r examples/platform /tmp/platform
for r in frontend api auth products pricing; do (cd /tmp/platform/$r && git init -q && git add . && git commit -qm "initial"); done
npx spatial-views setup      # once
npx spatial-views            # the canvas, in another terminal
```

Then, in Cursor, Claude Code or Windsurf:

```
pre-audit platform /tmp/platform/frontend /tmp/platform/api /tmp/platform/auth /tmp/platform/products /tmp/platform/pricing /tmp/platform/docs
```

pre-audit draws the **System Overview** (Frontend, API, Auth, Products, Pricing), creates a **Sub View** for each (3 to 6 modules, with their files), and pins each area's PRD and SDD to its module. Nothing else. Double-click a module to drill down.

On Windows, copy to `c:\platform` and pass `c:\platform\frontend` and so on.

The decoy folders `examples/other-billing` and `examples/other-notes` sit next to it on disk and are never added. Nothing in them is ever read; the end-to-end test (`test/demo-platform.test.ts`) checks that.
