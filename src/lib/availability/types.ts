/** Always a UTC instant. Never local or timezone-naive time. */
export type Interval = {
  start: Date;
  end: Date;
};

export type ComputeSlotsParams = {
  workIntervals: Interval[];
  busyIntervals: Interval[];
  serviceDurationMinutes: number;
  serviceBufferMinutes: number;
  granularityMinutes: number;
  earliestStart: Date;
  latestStart: Date;
  /**
   * Virtual midnight anchored to the UTC offset active when work begins:
   * firstWorkStart - firstWorkStartLocalMinutes.
   */
  gridOrigin: Date;
  allowBufferOverflow?: boolean;
};

export type ResolveAvailabilityParams = {
  tenantId: string;
  serviceId: string;
  barberIds?: string[];
  fromDate: string;
  toDate: string;
  now: Date;
};

export type AvailabilityResult = {
  days: Record<string, DaySlot[]>;
  nearestSlot: DaySlot | null;
};

export type DaySlot = {
  barberId: string;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  priceCzk: number;
};
