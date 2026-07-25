import { describe, expect, it } from "vitest";

import { isBookingSlotConflict } from "@/lib/bookingConflict";

describe("public booking conflict UI", () => {
  it.each(["SLOT_INVALID", "SLOT_TAKEN"])(
    "treats %s as the same recoverable slot conflict",
    (code) => {
      expect(isBookingSlotConflict(code)).toBe(true);
    },
  );

  it("does not treat unrelated failures as a slot conflict", () => {
    expect(isBookingSlotConflict("RATE_LIMITED")).toBe(false);
  });
});
