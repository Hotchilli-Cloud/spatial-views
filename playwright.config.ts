import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// One temp repo for the run: serve.mjs opens it, and specs can write to its .spatial/.
process.env.SV_UI_ROOT ??= mkdtempSync(join(tmpdir(), "sv-ui-"));

// Run `npm run build` first (npm run test:ui does both).
export default defineConfig({
  testDir: "test/ui",
  fullyParallel: false,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:4399", ...devices["Desktop Chrome"] },
  webServer: {
    command: "node test/ui/serve.mjs",
    url: "http://127.0.0.1:4399/api/views",
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
