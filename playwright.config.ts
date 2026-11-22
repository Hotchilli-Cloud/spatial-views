import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// One temp repo for the run: serve.mjs opens it, and specs can write to its .spatial/.
process.env.SV_UI_ROOT ??= mkdtempSync(join(tmpdir(), "sv-ui-"));

/** Specs for the features behind SPATIAL_VIEWS_EXPERIMENTAL=1 (Gaps, Features, the lasso). Lanes are always on. */
const EXPERIMENTAL = [/done-when\.spec/, /canvas\.spec/, /icons\.spec/, /theme\.spec/];

// Run `npm run build` first (npm run test:ui does both). Two servers on the same repo:
// the default app (4399) and the app with the experimental flag on (4396).
export default defineConfig({
  testDir: "test/ui",
  fullyParallel: false,
  workers: 1,
  projects: [
    { name: "default", testIgnore: EXPERIMENTAL, use: { baseURL: "http://127.0.0.1:4399", ...devices["Desktop Chrome"] } },
    { name: "experimental", testMatch: EXPERIMENTAL, use: { baseURL: "http://127.0.0.1:4396", ...devices["Desktop Chrome"] } },
  ],
  webServer: [
    {
      command: "node test/ui/serve.mjs",
      url: "http://127.0.0.1:4399/api/views",
      reuseExistingServer: false,
      timeout: 20_000,
    },
    {
      command: "node test/ui/serve.mjs",
      url: "http://127.0.0.1:4396/api/views",
      reuseExistingServer: false,
      timeout: 20_000,
      env: { SV_UI_PORT: "4396", SV_UI_NO_FIXTURE: "1", SPATIAL_VIEWS_EXPERIMENTAL: "1" },
    },
  ],
});
