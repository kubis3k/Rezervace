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
      // Deliberately NOT defaulted to a localhost container. The dev database is
      // a Neon branch (see docs/DECISIONS.md, "Neon dev branch instead of local
      // Docker"), so these must come from the environment. Hardcoding a
      // localhost fallback here would silently override .env and point the
      // suite at a database that is not the one production runs on.
      AVAILABILITY_CACHE_DISABLED: "true",
    },
    sequence: {
      concurrent: false,
    },
  },
});
