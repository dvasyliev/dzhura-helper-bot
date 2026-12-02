import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Main, preload and shared code run in plain Node; the window's code in a
    // fake browser.
    projects: [
      {
        test: {
          name: "main",
          environment: "node",
          include: ["src/{main,preload,shared}/**/*.test.ts"],
        },
      },
      {
        plugins: [react()],
        test: {
          name: "renderer",
          environment: "jsdom",
          include: ["src/renderer/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
});
