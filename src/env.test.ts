import { describe, expect, it } from "vitest";

import { parseEnvironment } from "@/env";

describe("environment validation", () => {
  it("requires Upstash credentials in Vercel production", () => {
    expect(() => parseEnvironment({ VERCEL_ENV: "production" })).toThrow(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required in production.",
    );
  });

  it("allows the in-memory limiter outside production", () => {
    expect(parseEnvironment({ VERCEL_ENV: "preview" })).toMatchObject({
      VERCEL_ENV: "preview",
    });
  });

  it("accepts complete production credentials", () => {
    expect(
      parseEnvironment({
        VERCEL_ENV: "production",
        UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "secret",
      }),
    ).toMatchObject({ VERCEL_ENV: "production" });
  });
});
