import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  // Main and preload bundle every dependency: the packaged app loads nothing
  // from node_modules, and a sandboxed preload cannot load packages.
  main: { build: { externalizeDeps: false } },
  preload: { build: { externalizeDeps: false } },
  renderer: { plugins: [react()] },
});
