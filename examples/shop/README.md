# Example: shop (a project of three repos, docs and diagrams)

An invented, tiny shop for trying the three commands. It has three repos (`api`, `web` and `worker`), a `docs/` folder (a PRD, an SDD and three PBIs) and a `diagrams/` folder (a Mermaid checkout sequence and a draw.io system diagram).

It has two deliberate drifts for the audits to find:
- **A documented endpoint is missing.** The SDD and PBI-3 document `GET /orders/:id`, and `web` calls it, but `api` has no such route.
- **A queue is undocumented.** `worker` publishes and consumes `stock.low`, which no doc or diagram mentions.

`api` names its neighbours: it publishes to the `worker.orders` queue and allows `WEB_URL` (`http://web:8080`). So `pre-audit shop /tmp/shop-sources/api` alone suggests `worker` and `web`, with that evidence, and asks once before adding them.

## Try it

```bash
cp -r examples/shop /tmp/shop-sources
for r in api web worker; do (cd /tmp/shop-sources/$r && git init -q && git add . && git commit -qm "initial"); done
npx spatial-views setup      # once
npx spatial-views            # the canvas, in another terminal
```

Then, in Cursor, Claude Code or Windsurf:

1. The short way: `pre-audit shop /tmp/shop-sources/api`. It creates the project, suggests `worker` and `web` (and asks once), then draws. Or give every folder up front: `pre-audit shop /tmp/shop-sources/api /tmp/shop-sources/web /tmp/shop-sources/worker /tmp/shop-sources/docs /tmp/shop-sources/diagrams`. Expect a new project `shop` with its System Overview (the three repos), three Repo Views, a checkout sequence View, a two-lane work split (Engineer A: web and api, Engineer B: worker), `onboarding.md`, and two drift Gaps.
2. Change a file in the api repo (for example, add `GET /orders/:id`) and commit it, then `update-state shop`. The api View and a changes report are updated.
3. `post-audit shop`. This writes `audit-report.md` with a coverage figure. Before step 2, it finds the missing endpoint.

On Windows, copy to `c:\shop-sources` and pass `c:\shop-sources\api` and so on.

The decoy folders `examples/other-billing` and `examples/other-notes` sit next to it on disk and are never added. Nothing in them is ever read; the end-to-end test checks that.
