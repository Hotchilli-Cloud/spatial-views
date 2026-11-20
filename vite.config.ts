import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createApiHandler } from "./src/core/api.js";
import { ViewWatcher } from "./src/core/watch.js";
import { Spatial } from "./src/core/storage.js";

export default defineConfig({
  root: "src/app",
  plugins: [
    react(),
    {
      // `npm run dev` serves the same /api over the repo's .spatial/ as `npx spatial-views`.
      name: "spatial-views-api",
      configureServer(server) {
        const root = process.cwd();
        const api = createApiHandler(new Spatial(root), ViewWatcher.forRepo(root));
        server.middlewares.use((req, res, next) => {
          void api(req, res).then((handled) => handled || next());
        });
      },
    },
  ],
  // Mermaid loads elkjs (EPL-2.0 / GPL-3.0) only for its optional `layout: elk`.
  // A stub keeps that code out of the MIT bundle; every other layout works.
  resolve: { alias: { "elkjs/lib/elk.bundled.js": fileURLToPath(new URL("./src/app/elk-stub.ts", import.meta.url)) } },
  server: { host: "127.0.0.1" },
  build: { outDir: "../../dist/app", emptyOutDir: true },
});
