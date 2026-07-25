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
    // The dev database is a remote Neon branch, so every query costs a network
    // round trip instead of ~0 ms on a local socket. The concurrency suites
    // (race.test.ts drives 20 sequential two-way races) need far more headroom
    // than the 5 s default.
    //
    // This number is a symptom, not a fix: the branch currently lives in
    // us-east-2 while development and the intended deployment are in Europe.
    // Once the branch is in-region (HANDOFF §9, "region databáze musí odpovídat
    // regionu deploymentu"), bring this back down.
    testTimeout: 120_000,
    hookTimeout: 120_000,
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
