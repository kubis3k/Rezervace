import { describe, expect, it } from "vitest";

import { defaultLocale, supportedLocales } from "./config";

describe("i18n configuration", () => {
  it("uses Czech as the default locale", () => {
    expect(defaultLocale).toBe("cs");
    expect(supportedLocales).toContain(defaultLocale);
  });
});
