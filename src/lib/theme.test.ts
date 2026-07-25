import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_ACCENT,
  contrastRatio,
  safeAccentColor,
} from "./theme";

describe("tenant accent contrast", () => {
  it("keeps an accessible accent", () => {
    expect(safeAccentColor("#ffffff")).toBe("#ffffff");
    expect(contrastRatio("#ffffff", "#0b0b0c")).toBeGreaterThan(4.5);
  });

  it("falls back and warns for an inaccessible accent", () => {
    const warn = vi.fn();
    expect(safeAccentColor("#111111", warn)).toBe(DEFAULT_ACCENT);
    expect(warn).toHaveBeenCalledOnce();
  });
});

