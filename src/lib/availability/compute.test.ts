import { describe, expect, it } from "vitest";

import { computeSlots, InvalidServiceDurationError } from "./compute";
import { baseParams, iv, localStarts, pt } from "./fixtures";

function clockGrid(
  firstMinute: number,
  lastMinute: number,
  stepMinutes: number,
): string[] {
  const values: string[] = [];

  for (
    let minute = firstMinute;
    minute <= lastMinute;
    minute += stepMinutes
  ) {
    const hours = Math.floor(minute / 60);
    const minutes = minute % 60;
    values.push(
      `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    );
  }

  return values;
}

function dayParams(date: string) {
  return baseParams({
    workIntervals: [iv(`${date} 09:00`, `${date} 18:00`)],
    earliestStart: pt(`${date} 00:00`),
    latestStart: pt(`${date} 23:59`),
    gridOrigin: pt(`${date} 00:00`),
  });
}

describe("computeSlots", () => {
  it("keeps the local grid across the spring DST transition", () => {
    const before = computeSlots(dayParams("2026-03-28"));
    const after = computeSlots(dayParams("2026-03-29"));
    const expected = clockGrid(9 * 60, 17 * 60 + 15, 15);

    expect(localStarts(before)).toEqual(expected);
    expect(localStarts(after)).toEqual(expected);
    expect(before[0]?.start.toISOString()).toBe("2026-03-28T08:00:00.000Z");
    expect(after[0]?.start.toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });

  it("keeps unique local starts across the autumn DST transition", () => {
    const before = computeSlots(dayParams("2026-10-23"));
    const after = computeSlots(dayParams("2026-10-26"));
    const expected = clockGrid(9 * 60, 17 * 60 + 15, 15);

    expect(localStarts(before)).toEqual(expected);
    expect(localStarts(after)).toEqual(expected);
    expect(new Set(localStarts(before)).size).toBe(expected.length);
    expect(new Set(localStarts(after)).size).toBe(expected.length);
    expect(before[0]?.start.toISOString()).toBe("2026-10-23T07:00:00.000Z");
    expect(after[0]?.start.toISOString()).toBe("2026-10-26T08:00:00.000Z");
  });

  it("returns no slot when the service is longer than the work window", () => {
    const slots = computeSlots(
      baseParams({
        workIntervals: [iv("2026-04-13 09:00", "2026-04-13 09:30")],
      }),
    );

    expect(localStarts(slots)).toEqual([]);
  });

  it("requires the buffer to fit before the work window ends", () => {
    const slots = computeSlots(
      baseParams({ serviceBufferMinutes: 10 }),
    );

    expect(localStarts(slots)).toEqual(clockGrid(9 * 60, 17 * 60, 15));
  });

  it("allows only the final buffer to overflow when configured", () => {
    const slots = computeSlots(
      baseParams({
        serviceBufferMinutes: 10,
        allowBufferOverflow: true,
      }),
    );

    expect(localStarts(slots)).toEqual(
      clockGrid(9 * 60, 17 * 60 + 15, 15),
    );
  });

  it("uses half-open semantics for a single adjacent booking", () => {
    const slots = computeSlots(
      baseParams({
        busyIntervals: [iv("2026-04-13 10:00", "2026-04-13 10:45")],
      }),
    );

    expect(localStarts(slots)).toEqual([
      ...clockGrid(9 * 60, 9 * 60 + 15, 15),
      ...clockGrid(10 * 60 + 45, 17 * 60 + 15, 15),
    ]);
  });

  it("merges two adjacent busy intervals", () => {
    const slots = computeSlots(
      baseParams({
        busyIntervals: [
          iv("2026-04-13 10:00", "2026-04-13 10:45"),
          iv("2026-04-13 10:45", "2026-04-13 11:30"),
        ],
      }),
    );

    expect(localStarts(slots)).toEqual([
      ...clockGrid(9 * 60, 9 * 60 + 15, 15),
      ...clockGrid(11 * 60 + 30, 17 * 60 + 15, 15),
    ]);
  });

  it("creates stable grids on both sides of a midday booking", () => {
    const slots = computeSlots(
      baseParams({
        busyIntervals: [iv("2026-04-13 12:00", "2026-04-13 13:00")],
      }),
    );

    expect(localStarts(slots)).toEqual([
      ...clockGrid(9 * 60, 11 * 60 + 15, 15),
      ...clockGrid(13 * 60, 17 * 60 + 15, 15),
    ]);
  });

  it("supports a split shift without filling the break", () => {
    const slots = computeSlots(
      baseParams({
        workIntervals: [
          iv("2026-04-13 11:00", "2026-04-13 14:00"),
          iv("2026-04-13 15:00", "2026-04-13 20:00"),
        ],
        serviceDurationMinutes: 40,
        serviceBufferMinutes: 5,
      }),
    );

    expect(localStarts(slots)).toEqual([
      ...clockGrid(11 * 60, 13 * 60 + 15, 15),
      ...clockGrid(15 * 60, 19 * 60 + 15, 15),
    ]);
  });

  it("rounds lead time up to the next grid point", () => {
    const slots = computeSlots(
      baseParams({
        earliestStart: pt("2026-04-13 15:05"),
      }),
    );

    expect(localStarts(slots)).toEqual(
      clockGrid(15 * 60 + 15, 17 * 60 + 15, 15),
    );
  });

  it("does not return a start beyond the horizon", () => {
    const slots = computeSlots(
      baseParams({
        latestStart: pt("2026-04-13 12:00"),
      }),
    );

    expect(localStarts(slots)).toEqual(clockGrid(9 * 60, 12 * 60, 15));
  });

  it("keeps the grid independent of an off-grid busy interval", () => {
    const slots = computeSlots(
      baseParams({
        busyIntervals: [iv("2026-04-13 10:07", "2026-04-13 10:52")],
      }),
    );

    expect(localStarts(slots)).toEqual([
      ...clockGrid(9 * 60, 9 * 60 + 15, 15),
      ...clockGrid(11 * 60, 17 * 60 + 15, 15),
    ]);
  });

  it("returns an empty result for empty working hours", () => {
    const slots = computeSlots(baseParams({ workIntervals: [] }));

    expect(localStarts(slots)).toEqual([]);
  });

  it("rejects a zero-duration service", () => {
    expect(() =>
      computeSlots(baseParams({ serviceDurationMinutes: 0 })),
    ).toThrow(InvalidServiceDurationError);
  });

  it("supports a 30-minute granularity", () => {
    const slots = computeSlots(baseParams({ granularityMinutes: 30 }));

    expect(localStarts(slots)).toEqual(clockGrid(9 * 60, 17 * 60, 30));
  });

  it("returns the complete baseline grid", () => {
    const slots = computeSlots(baseParams());

    expect(localStarts(slots)).toEqual(
      clockGrid(9 * 60, 17 * 60 + 15, 15),
    );
  });

  it("aligns off-grid custom hours to gridOrigin", () => {
    // On a non-transition day, the opening-offset anchor reproduces the
    // tenant-local midnight grid, so 09:07 rounds up to 09:15.
    const slots = computeSlots(
      baseParams({
        workIntervals: [iv("2026-04-13 09:07", "2026-04-13 17:00")],
      }),
    );

    expect(localStarts(slots)).toEqual(
      clockGrid(9 * 60 + 15, 16 * 60 + 15, 15),
    );
  });

  it("anchors a 45-minute grid to the working-hours DST offset", () => {
    const firstWorkInterval = iv(
      "2026-03-29 09:00",
      "2026-03-29 18:00",
    );
    const openLocalMinutes = 9 * 60;
    const gridOrigin = new Date(
      firstWorkInterval.start.getTime() - openLocalMinutes * 60_000,
    );
    const slots = computeSlots(
      baseParams({
        workIntervals: [firstWorkInterval],
        serviceDurationMinutes: 45,
        serviceBufferMinutes: 0,
        granularityMinutes: 45,
        earliestStart: pt("2026-03-29 00:00"),
        latestStart: pt("2026-03-29 23:59"),
        gridOrigin,
      }),
    );

    expect(localStarts(slots)).toEqual(
      clockGrid(9 * 60, 17 * 60 + 15, 45),
    );
    expect(localStarts(slots)[0]).toBe("09:00");
  });
});
