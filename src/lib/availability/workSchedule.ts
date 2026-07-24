export type WorkWindow = {
  startMinute: number;
  endMinute: number;
};

export type WorkScheduleException = {
  kind: "CLOSED" | "CUSTOM_HOURS";
  startMinute: number | null;
  endMinute: number | null;
};

export type WorkScheduleSources = {
  barberExceptions: WorkScheduleException[];
  salonExceptions: WorkScheduleException[];
  barberHours: WorkWindow[];
  salonHours: WorkWindow[];
};

export function resolveWorkWindows(sources: WorkScheduleSources): WorkWindow[] {
  const selectedExceptions =
    sources.barberExceptions.length > 0
      ? sources.barberExceptions
      : sources.salonExceptions;

  if (selectedExceptions.some(({ kind }) => kind === "CLOSED")) {
    return [];
  }

  const selectedWindows =
    selectedExceptions.length > 0
      ? selectedExceptions.flatMap(({ kind, startMinute, endMinute }) =>
          kind === "CUSTOM_HOURS" && startMinute !== null && endMinute !== null
            ? [{ startMinute, endMinute }]
            : [],
        )
      : sources.barberHours.length > 0
        ? sources.barberHours
        : sources.salonHours;

  return selectedWindows
    .filter(({ startMinute, endMinute }) => endMinute > startMinute)
    .sort((left, right) => left.startMinute - right.startMinute)
    .map(({ startMinute, endMinute }) => ({ startMinute, endMinute }));
}
