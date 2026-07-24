import { addMilliseconds } from "date-fns";

import type { ComputeSlotsParams, Interval } from "./types";

const MILLISECONDS_PER_MINUTE = 60_000;

export class InvalidServiceDurationError extends Error {
  constructor() {
    super("Service duration must be a positive integer.");
    this.name = "InvalidServiceDurationError";
  }
}

function normalizeBusyIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals
    .filter(({ start, end }) => end.getTime() > start.getTime())
    .map(({ start, end }) => ({ start, end }))
    .sort((left, right) => left.start.getTime() - right.start.getTime());

  const merged: Interval[] = [];

  for (const interval of sorted) {
    const previous = merged.at(-1);

    if (!previous || interval.start.getTime() > previous.end.getTime()) {
      merged.push(interval);
      continue;
    }

    if (interval.end.getTime() > previous.end.getTime()) {
      previous.end = interval.end;
    }
  }

  return merged;
}

function subtractBusyIntervals(
  workIntervals: Interval[],
  busyIntervals: Interval[],
): Interval[] {
  const gaps: Interval[] = [];
  const sortedWork = workIntervals
    .filter(({ start, end }) => end.getTime() > start.getTime())
    .sort((left, right) => left.start.getTime() - right.start.getTime());

  for (const work of sortedWork) {
    let cursor = work.start;

    for (const busy of busyIntervals) {
      if (busy.end.getTime() <= cursor.getTime()) {
        continue;
      }

      if (busy.start.getTime() >= work.end.getTime()) {
        break;
      }

      if (busy.start.getTime() > cursor.getTime()) {
        gaps.push({
          start: cursor,
          end:
            busy.start.getTime() < work.end.getTime()
              ? busy.start
              : work.end,
        });
      }

      if (busy.end.getTime() > cursor.getTime()) {
        cursor =
          busy.end.getTime() < work.end.getTime() ? busy.end : work.end;
      }

      if (cursor.getTime() >= work.end.getTime()) {
        break;
      }
    }

    if (cursor.getTime() < work.end.getTime()) {
      gaps.push({ start: cursor, end: work.end });
    }
  }

  return gaps.sort((left, right) => left.start.getTime() - right.start.getTime());
}

function alignUpToGrid(
  instant: Date,
  gridOrigin: Date,
  granularityMilliseconds: number,
): Date {
  const offset = instant.getTime() - gridOrigin.getTime();
  const gridIndex = Math.max(0, Math.ceil(offset / granularityMilliseconds));

  return addMilliseconds(
    gridOrigin,
    gridIndex * granularityMilliseconds,
  );
}

export function computeSlots(params: ComputeSlotsParams): Interval[] {
  if (
    !Number.isInteger(params.serviceDurationMinutes) ||
    params.serviceDurationMinutes <= 0
  ) {
    throw new InvalidServiceDurationError();
  }

  if (
    !Number.isInteger(params.serviceBufferMinutes) ||
    params.serviceBufferMinutes < 0
  ) {
    throw new RangeError("Service buffer must be a non-negative integer.");
  }

  if (
    !Number.isInteger(params.granularityMinutes) ||
    params.granularityMinutes <= 0
  ) {
    throw new RangeError("Granularity must be a positive integer.");
  }

  const durationMilliseconds =
    params.serviceDurationMinutes * MILLISECONDS_PER_MINUTE;
  const bufferMilliseconds =
    params.serviceBufferMinutes * MILLISECONDS_PER_MINUTE;
  const granularityMilliseconds =
    params.granularityMinutes * MILLISECONDS_PER_MINUTE;
  const busyIntervals = normalizeBusyIntervals(params.busyIntervals);
  const freeGaps = subtractBusyIntervals(
    params.workIntervals,
    busyIntervals,
  );
  const finalWorkEnd = params.workIntervals.reduce(
    (latest, interval) =>
      interval.end.getTime() > latest ? interval.end.getTime() : latest,
    Number.NEGATIVE_INFINITY,
  );
  const slots = new Map<number, Interval>();

  freeGaps.forEach((gap, gapIndex) => {
    const isLastGap = gapIndex === freeGaps.length - 1;
    let start = alignUpToGrid(
      gap.start,
      params.gridOrigin,
      granularityMilliseconds,
    );

    while (start.getTime() < gap.end.getTime()) {
      const serviceEnd = addMilliseconds(start, durationMilliseconds);
      const blockedEnd = addMilliseconds(serviceEnd, bufferMilliseconds);
      const fitsNormally = blockedEnd.getTime() <= gap.end.getTime();
      const fitsWithOverflow =
        params.allowBufferOverflow === true &&
        isLastGap &&
        gap.end.getTime() === finalWorkEnd &&
        serviceEnd.getTime() <= gap.end.getTime();

      if (!fitsNormally && !fitsWithOverflow) {
        break;
      }

      if (
        start.getTime() >= params.earliestStart.getTime() &&
        start.getTime() <= params.latestStart.getTime()
      ) {
        slots.set(start.getTime(), { start, end: serviceEnd });
      }

      start = addMilliseconds(start, granularityMilliseconds);
    }
  });

  return [...slots.values()].sort(
    (left, right) => left.start.getTime() - right.start.getTime(),
  );
}
