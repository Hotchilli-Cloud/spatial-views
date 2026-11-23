# Contributing to Spatial Views

Thank you for building on Spatial Views. Bug reports, fixes and new toolboxes are all welcome.

## Add a toolbox

A toolbox is one YAML file: one icon on the canvas's bar, with its module types and doc types. We would like GCP, Kubernetes, Telecoms, Data platforms, Security, IoT and more. Here is how to send one in, in 3 steps.

**1. Scaffold it.** In a clone of this repo:

```sh
npm install && npm run build
node dist/cli/index.js toolbox new "GCP" --out toolboxes
```

This writes `toolboxes/gcp.yaml` with one example type and the schema line for your editor. Fill it in:

- `name` and `icon` for the bar. Use `lucide:<name>` from [lucide.dev/icons](https://lucide.dev/icons).
- `order` places it on the bar. The built-in ones are Software 10, Cloud 20, AWS 30, Azure 40 and Docs 90. Vendor and domain toolboxes go between 41 and 89.
- Each type needs an `id` that starts with the toolbox id (`gcp-cloud-run`, `k8s-ingress`), a `name`, a `description` (one line), a lucide `icon` and a `color`. Give it the `properties` people will want to fill in, with sensible defaults.
- Doc types (`docs:`) are optional. Each one is a markdown template using `{{title}}`, `{{module}}`, `{{view}}` and `{{date}}`.

Do **not** add vendor icon files (AWS, Azure, Google Cloud and the like). Their terms usually limit redistribution. Use lucide icons, and say in a comment at the top of the file how people can point at the official set themselves (see [`toolboxes/aws.yaml`](toolboxes/aws.yaml) and the README's "Use the official AWS or Azure icons").

**2. Check it.**

```sh
node dist/cli/index.js toolbox check toolboxes/gcp.yaml
npm test
```

`toolbox check` must say `ok`. Every problem names the file and line. `npm test` checks that every built-in toolbox loads with no errors, that type ids are unique across toolboxes, and that every lucide icon exists. Then open the canvas (`npm run build && node dist/cli/index.js --dir <a repo>`), add a few types from your toolbox, and take a screenshot of its flyout.

**3. Open a pull request** into `dev`, using the toolbox template: add `?template=toolbox.md` to the compare URL, e.g. `https://github.com/Hotchilli-Cloud/spatial-views/compare/dev...<you>:<branch>?template=toolbox.md`. Add the toolbox to the table in the README's "Toolboxes" section and attach your screenshot.

### What we look for

- Names people use every day ("Cloud Run", not "Google Cloud Run fully managed serverless platform").
- About 8 to 20 types. Several toolboxes are better than one huge one.
- Properties that matter when you design a system (tier, region, runtime), not every setting the product has.
- Nothing that duplicates the Software or Cloud toolboxes. Those are for vendor-neutral parts.

## Other changes

- Run `npm run typecheck`, `npm test` and, for canvas changes, `npm run test:ui`.
- Keep the UI clean: no explainer text or roadmap lines in the app.
- Make small commits and open a pull request into `dev`.
