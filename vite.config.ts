import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "src/app",
  plugins: [react()],
  server: { host: "127.0.0.1" },
  build: { outDir: "../../dist/app", emptyOutDir: true },
});
