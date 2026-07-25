import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: {
    jsx: {
      runtime: "automatic",
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    exclude: ["tests/e2e/**", "node_modules/**"],
    fileParallelism: false,
    env: {
      DATABASE_URL:
        "postgresql://booking_app:booking_app@localhost:55432/barbershop?schema=public",
      MIGRATION_DATABASE_URL:
        "postgresql://postgres:postgres@localhost:55432/barbershop?schema=public",
      AVAILABILITY_CACHE_DISABLED: "true",
    },
    sequence: {
      concurrent: false,
    },
  },
});
