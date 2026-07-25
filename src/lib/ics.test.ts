import { describe, expect, it } from "vitest";

import { createIcs, foldIcsLine } from "./ics";

describe("ICS generation", () => {
  it("escapes text and emits UTC event times", () => {
    const ics = createIcs({
      appointmentId: "appointment-1",
      domain: "example.cz",
      startsAt: new Date("2026-08-14T14:30:00.000Z"),
      endsAt: new Date("2026-08-14T15:15:00.000Z"),
      serviceName: "Střih, vousy; péče\\finish",
      barberName: "Tomáš",
      location: "Praha 1,\nČesko",
      organizerEmail: "salon@example.cz",
      managementUrl: "https://demo.example.cz/r/token",
    });

    expect(ics).toContain("DTSTART:20260814T143000Z");
    expect(ics).toContain("DTEND:20260814T151500Z");
    expect(ics).toContain("Střih\\, vousy\\; péče\\\\finish");
    expect(ics).toContain("Praha 1\\,\\nČesko");
    expect(ics.endsWith("\r\n")).toBe(true);
  });

  it("folds every physical line to at most 75 UTF-8 octets", () => {
    const folded = foldIcsLine(
      `DESCRIPTION:${"Příliš žluťoučký kůň ".repeat(8)}`,
    );
    const encoder = new TextEncoder();

    expect(
      folded.split("\r\n").every((line) => encoder.encode(line).length <= 75),
    ).toBe(true);
    expect(folded).toContain("\r\n ");
  });
});

