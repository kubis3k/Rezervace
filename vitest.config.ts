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
    // The dev database is a remote Neon branch (eu-central-1), so every query
    // costs a network round trip rather than ~0 ms on a local socket. An
    // integration test that books, cancels and then dispatches runs through
    // dozens of them, which does not fit the 5 s default.
    //
    // 30 s is chosen to absorb in-region latency while staying tight enough
    // that a real regression still surfaces as a red test rather than a slow
    // one. It was 120 s while the branch was in us-east-2; if this ever needs
    // raising again, check the branch region first (HANDOFF §9).
    testTimeout: 30_000,
    hookTimeout: 30_000,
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
