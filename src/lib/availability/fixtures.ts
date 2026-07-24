import { fromZonedTime, formatInTimeZone } from "date-fns-tz";

import type { ComputeSlotsParams, Interval } from "./types";

export const ZONE = "Europe/Prague";

export function pt(local: string): Date {
  return fromZonedTime(local.replace(" ", "T"), ZONE);
}

export function iv(startLocal: string, endLocal: string): Interval {
  return {
    start: pt(startLocal),
    end: pt(endLocal),
  };
}

export function baseParams(
  overrides: Partial<ComputeSlotsParams> = {},
): ComputeSlotsParams {
  return {
    workIntervals: [iv("2026-04-13 09:00", "2026-04-13 18:00")],
    busyIntervals: [],
    serviceDurationMinutes: 45,
    serviceBufferMinutes: 0,
    granularityMinutes: 15,
    earliestStart: pt("2026-04-13 00:00"),
    latestStart: pt("2026-04-13 23:59"),
    gridOrigin: pt("2026-04-13 00:00"),
    allowBufferOverflow: false,
    ...overrides,
  };
}

export function localStarts(slots: Interval[]): string[] {
  return slots.map(({ start }) =>
    formatInTimeZone(start, ZONE, "HH:mm"),
  );
}
