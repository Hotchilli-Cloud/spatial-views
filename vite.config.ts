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
  server: { host: "127.0.0.1" },
  build: { outDir: "../../dist/app", emptyOutDir: true },
});
