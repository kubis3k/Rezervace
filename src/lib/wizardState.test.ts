import { describe, expect, it } from "vitest";

import {
  deriveWizardStep,
  readWizardSelection,
  updateWizardUrl,
} from "./wizardState";

describe("wizard URL state", () => {
  it.each([
    ["", 1],
    ["barber=marek", 2],
    ["barber=marek&service=strih", 3],
    ["barber=marek&service=strih&date=2026-08-14", 3],
    [
      "barber=marek&service=strih&date=2026-08-14&time=2026-08-14T14%3A30%3A00.000Z",
      4,
    ],
  ])("derives the step from %s", (query, expected) => {
    const selection = readWizardSelection(new URLSearchParams(query));
    expect(deriveWizardStep(selection)).toBe(expected);
  });

  it("uses only shareable selection fields and never adds idempotency", () => {
    const url = updateWizardUrl(
      "/rezervace",
      new URLSearchParams("barber=marek"),
      { service: "strih" },
    );

    expect(url).toBe("/rezervace?barber=marek&service=strih");
    expect(url).not.toContain("idempotency");
  });
});

