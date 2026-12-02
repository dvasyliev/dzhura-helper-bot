import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  // Main and preload bundle every dependency: the packaged app loads nothing
  // from node_modules, and a sandboxed preload cannot load packages.
  main: {
    build: { externalizeDeps: false },
    // The folder the first launch offers as the bot's project: the repo above desktop/.
    define: {
      __DEFAULT_PROJECT_DIR__: JSON.stringify(resolve(__dirname, "..")),
    },
  },
  preload: { build: { externalizeDeps: false } },
  renderer: {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": resolve(__dirname, "src/renderer") } },
  },
});
