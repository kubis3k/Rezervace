import { describe, expect, it } from "vitest";

import {
  addCalendarDays,
  formatCalendarDate,
  formatDate,
  formatPrice,
  formatTime,
} from "./format";

describe("tenant-aware formatting", () => {
  const instant = new Date("2026-08-14T14:30:00.000Z");

  it("formats time in the explicitly supplied tenant timezone", () => {
    expect(formatTime(instant, "Europe/Prague")).toBe("16:30");
    expect(formatTime(instant, "America/New_York")).toBe("10:30");
  });

  it("formats dates in the tenant timezone across a date boundary", () => {
    const nearMidnight = new Date("2026-08-14T22:30:00.000Z");

    expect(formatDate(nearMidnight, "Europe/Prague")).toContain(
      "15. srpna",
    );
    expect(formatDate(nearMidnight, "America/New_York")).toContain(
      "14. srpna",
    );
  });

  it("formats Czech crowns without fractional noise", () => {
    expect(formatPrice(450)).toContain("450");
    expect(formatPrice(450)).toContain("Kč");
  });

  it("adds tenant calendar days without browser timezone or DST drift", () => {
    expect(addCalendarDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addCalendarDays("2026-10-24", 2)).toBe("2026-10-26");
  });

  it("formats an already-local tenant date as a stable calendar label", () => {
    expect(formatCalendarDate("2026-08-14")).toBe("pá 14. 8.");
  });
});
