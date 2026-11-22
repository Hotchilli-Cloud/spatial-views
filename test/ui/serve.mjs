// Starts the built app on a fresh temp repo with the UI fixture, for Playwright.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { writeFixture } from "./fixture.mjs";

// playwright.config.ts sets SV_UI_ROOT so the specs can write files directly.
const root = process.env.SV_UI_ROOT ?? mkdtempSync(join(tmpdir(), "sv-ui-"));
// The second server (experimental flag on) shares the first one's repo.
if (process.env.SV_UI_NO_FIXTURE !== "1") writeFixture(root);

const cli = new URL("../../dist/cli/index.js", import.meta.url).pathname;
const child = spawn(process.execPath, [cli, "--port", process.env.SV_UI_PORT ?? "4399", "--dir", root], {
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
