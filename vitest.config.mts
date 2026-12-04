import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Tests never use the real bot: these let src/lib/config/config.ts load on CI, which has no secrets file.
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_OWNER_ID: "1" },
    setupFiles: ["src/lib/state/pending.setup.testing.ts"],
    include: ["**/*.{test,spec}.{js,mjs,ts}"],
    // desktop/ has its own tests (`npm run -s -w desktop test`).
    exclude: ["node_modules", ".venv", ".claude", "desktop"],
  },
});
