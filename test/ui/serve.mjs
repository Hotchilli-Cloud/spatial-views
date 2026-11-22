// Starts the built app on a fresh temp repo with the UI fixture, for Playwright.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { writeFixture } from "./fixture.mjs";

// playwright.config.ts sets SV_UI_ROOT so the specs can write files directly.
const root = process.env.SV_UI_ROOT ?? mkdtempSync(join(tmpdir(), "sv-ui-"));
// The second server (experimental flag on) shares the first one's repo.
if (process.env.SV_UI_NO_FIXTURE !== "1") writeFixture(root);

const cli = new URL("../../dist/cli/index.js", import.meta.url).pathname;
// A temp home folder too, so the tester's own ~/SpatialViews/toolboxes don't show up in the Toolbox.
// Its toolboxes/ folder is made up front, so the app does not add its example toolbox.
const home = process.env.SPATIAL_VIEWS_HOME ?? mkdtempSync(join(tmpdir(), "sv-ui-home-"));
mkdirSync(join(home, "toolboxes"), { recursive: true });
const child = spawn(process.execPath, [cli, "--port", process.env.SV_UI_PORT ?? "4399", "--dir", root], {
  stdio: "inherit",
  env: { ...process.env, SPATIAL_VIEWS_HOME: home },
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
