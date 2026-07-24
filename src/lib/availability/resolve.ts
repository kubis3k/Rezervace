import {
  addDays,
  addMinutes,
  eachDayOfInterval,
  format,
  isMatch,
  isValid,
  parseISO,
} from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { unstable_cache } from "next/cache";
import { Prisma } from "@prisma/client";

import { computeSlots } from "./compute";
import type {
  AvailabilityResult,
  DaySlot,
  Interval,
  ResolveAvailabilityParams,
} from "./types";
import { systemPrisma, withTenantTransaction } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

const ACTIVE_APPOINTMENT_STATUSES = [
  "CONFIRMED",
  "ARRIVED",
  "COMPLETED",
  "PENDING_DEPOSIT",
] as const;
const SQL_DATE_ZONE = "UTC";
const EARLY_OPENING_MINUTE = 4 * 60;

type EffectiveBarber = {
  barberId: string;
  durationMinutes: number;
  priceCzk: number;
};

type ServiceAssignmentRow = {
  barberId: string;
  serviceDurationMinutes: number;
  serviceBufferMinutes: number;
  servicePriceCzk: number;
  overrideDurationMinutes: number | null;
  overridePriceCzk: number | null;
};

type LoadedAvailabilityData = {
  serviceBufferMinutes: number;
  barbers: EffectiveBarber[];
  workingHours: Array<{
    barberId: string | null;
    weekday: number;
    startMinute: number;
    endMinute: number;
  }>;
  exceptions: Array<{
    barberId: string | null;
    dateISO: string;
    kind: "CLOSED" | "CUSTOM_HOURS";
    startMinute: number | null;
    endMinute: number | null;
  }>;
  appointments: Array<{
    barberId: string;
    startsAtMilliseconds: number;
    blockedUntilMilliseconds: number;
  }>;
};

type LoadAvailabilityDataParams = {
  tenantId: string;
  tenantSlug: string;
  serviceId: string;
  requestedBarberIds: string[];
  fromDate: string;
  toDate: string;
  rangeStartUtc: Date;
  rangeEndUtc: Date;
};

export class TenantNotAvailableError extends Error {
  constructor() {
    super("Tenant is not available.");
    this.name = "TenantNotAvailableError";
  }
}

function emptyResult(): AvailabilityResult {
  return { days: {}, nearestSlot: null };
}

function assertDateISO(value: string): void {
  const parsed = parseISO(value);

  if (!isMatch(value, "yyyy-MM-dd") || !isValid(parsed)) {
    throw new RangeError(`Invalid local date: ${value}`);
  }
}

function dateRange(fromDate: string, toDate: string): string[] {
  if (fromDate > toDate) {
    return [];
  }

  return eachDayOfInterval({
    start: parseISO(fromDate),
    end: parseISO(toDate),
  }).map((date) => format(date, "yyyy-MM-dd"));
}

function sqlDateToISO(date: Date): string {
  return formatInTimeZone(date, SQL_DATE_ZONE, "yyyy-MM-dd");
}

function localMinutesToUtc(
  dateISO: string,
  minutes: number,
  timezone: string,
): Date {
  const localDateTime = addMinutes(parseISO(dateISO), minutes);
  const localValue = format(localDateTime, "yyyy-MM-dd'T'HH:mm:ss");

  return fromZonedTime(localValue, timezone);
}

function addTenantLocalDays(
  instant: Date,
  days: number,
  timezone: string,
): Date {
  const localDate = formatInTimeZone(instant, timezone, "yyyy-MM-dd");
  const localTime = formatInTimeZone(instant, timezone, "HH:mm:ss.SSS");
  const shiftedDate = format(
    addDays(parseISO(localDate), days),
    "yyyy-MM-dd",
  );

  return fromZonedTime(`${shiftedDate}T${localTime}`, timezone);
}

function laterDate(left: Date, right: Date): Date {
  return left.getTime() >= right.getTime() ? left : right;
}

function earlierDate(left: Date, right: Date): Date {
  return left.getTime() <= right.getTime() ? left : right;
}

function addToMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  const values = map.get(key);

  if (values) {
    values.push(value);
  } else {
    map.set(key, [value]);
  }
}

function barberKey(barberId: string | null): string {
  return barberId ?? "salon";
}

function scheduleKey(
  barberId: string | null,
  weekday: number,
): string {
  return `${barberKey(barberId)}:${weekday}`;
}

function exceptionKey(
  barberId: string | null,
  dateISO: string,
): string {
  return `${barberKey(barberId)}:${dateISO}`;
}

function warnAboutEarlyOpening(
  dateISO: string,
  barberId: string,
  startMinutes: number[],
): void {
  if (
    process.env.NODE_ENV === "production" ||
    !startMinutes.some((minute) => minute < EARLY_OPENING_MINUTE)
  ) {
    return;
  }

  const message =
    `Availability grid invariant may be violated for barber ${barberId} ` +
    `on ${dateISO}: a work interval starts before 04:00 local time.`;

  console.assert(false, message);
  console.warn(message);
}

function intervalsFromMinutes(
  dateISO: string,
  timezone: string,
  barberId: string,
  windows: Array<{ startMinute: number; endMinute: number }>,
): Interval[] {
  warnAboutEarlyOpening(
    dateISO,
    barberId,
    windows.map(({ startMinute }) => startMinute),
  );

  return windows
    .filter(({ startMinute, endMinute }) => endMinute > startMinute)
    .map(({ startMinute, endMinute }) => ({
      start: localMinutesToUtc(dateISO, startMinute, timezone),
      end: localMinutesToUtc(dateISO, endMinute, timezone),
    }))
    .sort((left, right) => left.start.getTime() - right.start.getTime());
}

function resolveWorkIntervals(
  dateISO: string,
  weekday: number,
  timezone: string,
  barberId: string,
  workingHours: Map<
    string,
    Array<{ startMinute: number; endMinute: number }>
  >,
  exceptions: Map<
    string,
    Array<{
      kind: "CLOSED" | "CUSTOM_HOURS";
      startMinute: number | null;
      endMinute: number | null;
    }>
  >,
): Interval[] {
  const barberExceptions =
    exceptions.get(exceptionKey(barberId, dateISO)) ?? [];
  const salonExceptions =
    exceptions.get(exceptionKey(null, dateISO)) ?? [];
  const selectedExceptions =
    barberExceptions.length > 0 ? barberExceptions : salonExceptions;

  if (selectedExceptions.length > 0) {
    if (selectedExceptions.some(({ kind }) => kind === "CLOSED")) {
      return [];
    }

    return intervalsFromMinutes(
      dateISO,
      timezone,
      barberId,
      selectedExceptions.flatMap(({ kind, startMinute, endMinute }) =>
        kind === "CUSTOM_HOURS" &&
        startMinute !== null &&
        endMinute !== null
          ? [{ startMinute, endMinute }]
          : [],
      ),
    );
  }

  const barberHours =
    workingHours.get(scheduleKey(barberId, weekday)) ?? [];
  const salonHours = workingHours.get(scheduleKey(null, weekday)) ?? [];

  return intervalsFromMinutes(
    dateISO,
    timezone,
    barberId,
    barberHours.length > 0 ? barberHours : salonHours,
  );
}

async function loadAvailabilityData(
  params: LoadAvailabilityDataParams,
): Promise<LoadedAvailabilityData | null> {
  return runWithTenantContext(
    { tenantId: params.tenantId, tenantSlug: params.tenantSlug },
    () =>
      withTenantTransaction(async (transaction) => {
        const requestedFilter =
          params.requestedBarberIds.length > 0
            ? Prisma.sql`
                AND sb."barberId" IN (${Prisma.join(
                  params.requestedBarberIds,
                )})
              `
            : Prisma.empty;
        const assignments = await transaction.$queryRaw<
          ServiceAssignmentRow[]
        >`
          SELECT
            sb."barberId" AS "barberId",
            s."durationMinutes" AS "serviceDurationMinutes",
            s."bufferMinutes" AS "serviceBufferMinutes",
            s."priceCzk" AS "servicePriceCzk",
            sb."durationMinutes" AS "overrideDurationMinutes",
            sb."priceCzk" AS "overridePriceCzk"
          FROM "Service" s
          INNER JOIN "ServiceBarber" sb
            ON sb."serviceId" = s.id
            AND sb."tenantId" = s."tenantId"
          INNER JOIN "Barber" b
            ON b.id = sb."barberId"
            AND b."tenantId" = s."tenantId"
          WHERE s.id = ${params.serviceId}
            AND s."tenantId" = ${params.tenantId}
            AND s."isActive" = true
            AND b."isActive" = true
            ${requestedFilter}
          ORDER BY b."sortOrder", b.id
        `;

        if (assignments.length === 0) {
          return null;
        }

        const firstAssignment = assignments[0];

        if (!firstAssignment) {
          return null;
        }

        const effectiveBarbers = assignments.map((assignment) => ({
          barberId: assignment.barberId,
          durationMinutes:
            assignment.overrideDurationMinutes ??
            assignment.serviceDurationMinutes,
          priceCzk:
            assignment.overridePriceCzk ?? assignment.servicePriceCzk,
        }));
        const barberIds = effectiveBarbers.map(({ barberId }) => barberId);
        const fromSqlDate = fromZonedTime(
          `${params.fromDate}T00:00:00`,
          SQL_DATE_ZONE,
        );
        const toSqlDate = fromZonedTime(
          `${params.toDate}T00:00:00`,
          SQL_DATE_ZONE,
        );

        const [workingHours, exceptions, appointments] = await Promise.all([
          transaction.workingHours.findMany({
            where: {
              OR: [{ barberId: { in: barberIds } }, { barberId: null }],
            },
            select: {
              barberId: true,
              weekday: true,
              startMinute: true,
              endMinute: true,
            },
          }),
          transaction.scheduleException.findMany({
            where: {
              date: {
                gte: fromSqlDate,
                lte: toSqlDate,
              },
              OR: [{ barberId: { in: barberIds } }, { barberId: null }],
            },
            select: {
              barberId: true,
              date: true,
              kind: true,
              startMinute: true,
              endMinute: true,
            },
          }),
          transaction.appointment.findMany({
            where: {
              barberId: { in: barberIds },
              status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
              blockedUntil: { gt: params.rangeStartUtc },
              startsAt: { lt: params.rangeEndUtc },
            },
            select: {
              barberId: true,
              startsAt: true,
              blockedUntil: true,
            },
          }),
        ]);

        return {
          serviceBufferMinutes: firstAssignment.serviceBufferMinutes,
          barbers: effectiveBarbers,
          workingHours,
          exceptions: exceptions.map((exception) => ({
            ...exception,
            dateISO: sqlDateToISO(exception.date),
          })),
          appointments: appointments.map((appointment) => ({
            barberId: appointment.barberId,
            startsAtMilliseconds: appointment.startsAt.getTime(),
            blockedUntilMilliseconds: appointment.blockedUntil.getTime(),
          })),
        };
      }),
  );
}

async function getAvailabilityData(
  params: LoadAvailabilityDataParams,
): Promise<LoadedAvailabilityData | null> {
  if (process.env.AVAILABILITY_CACHE_DISABLED === "true") {
    return loadAvailabilityData(params);
  }

  const barberKeyPart =
    params.requestedBarberIds.length > 0
      ? [...params.requestedBarberIds].sort().join(",")
      : "all";
  const cacheTags = [
    `availability:${params.tenantId}`,
    ...params.requestedBarberIds.map(
      (barberId) => `availability:${params.tenantId}:${barberId}`,
    ),
  ];
  const cachedLoad = unstable_cache(
    () => loadAvailabilityData(params),
    [
      "availability-data",
      params.tenantId,
      params.serviceId,
      barberKeyPart,
      params.fromDate,
      params.toDate,
    ],
    {
      revalidate: 30,
      tags: cacheTags,
    },
  );

  return cachedLoad();
}

export async function resolveAvailability(
  params: ResolveAvailabilityParams,
): Promise<AvailabilityResult> {
  assertDateISO(params.fromDate);
  assertDateISO(params.toDate);

  const tenant = await systemPrisma.tenant.findUnique({
    where: { id: params.tenantId },
    select: {
      id: true,
      slug: true,
      status: true,
      timezone: true,
      slotGranularityMinutes: true,
      minLeadTimeMinutes: true,
      maxAdvanceDays: true,
    },
  });

  if (!tenant || tenant.status === "SUSPENDED") {
    throw new TenantNotAvailableError();
  }

  const today = formatInTimeZone(params.now, tenant.timezone, "yyyy-MM-dd");
  const maximumDate = format(
    addDays(parseISO(today), tenant.maxAdvanceDays),
    "yyyy-MM-dd",
  );
  const effectiveFrom =
    params.fromDate > today ? params.fromDate : today;
  const effectiveTo =
    params.toDate < maximumDate ? params.toDate : maximumDate;

  if (effectiveFrom > effectiveTo) {
    return emptyResult();
  }

  const dates = dateRange(effectiveFrom, effectiveTo);
  const rangeStartUtc = fromZonedTime(
    `${effectiveFrom}T00:00:00`,
    tenant.timezone,
  );
  const rangeEndDate = format(
    addDays(parseISO(effectiveTo), 1),
    "yyyy-MM-dd",
  );
  const rangeEndUtc = fromZonedTime(
    `${rangeEndDate}T00:00:00`,
    tenant.timezone,
  );
  const requestedBarberIds = [
    ...new Set(params.barberIds?.filter(Boolean) ?? []),
  ];
  const data = await getAvailabilityData({
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    serviceId: params.serviceId,
    requestedBarberIds,
    fromDate: effectiveFrom,
    toDate: effectiveTo,
    rangeStartUtc,
    rangeEndUtc,
  });

  if (!data) {
    return emptyResult();
  }

  const workingHours = new Map<
    string,
    Array<{ startMinute: number; endMinute: number }>
  >();
  const exceptions = new Map<
    string,
    Array<{
      kind: "CLOSED" | "CUSTOM_HOURS";
      startMinute: number | null;
      endMinute: number | null;
    }>
  >();
  const busyIntervals = new Map<string, Interval[]>();

  data.workingHours.forEach((hours) => {
    addToMap(
      workingHours,
      scheduleKey(hours.barberId, hours.weekday),
      {
        startMinute: hours.startMinute,
        endMinute: hours.endMinute,
      },
    );
  });
  data.exceptions.forEach((exception) => {
    addToMap(
      exceptions,
      exceptionKey(exception.barberId, exception.dateISO),
      {
        kind: exception.kind,
        startMinute: exception.startMinute,
        endMinute: exception.endMinute,
      },
    );
  });
  data.appointments.forEach((appointment) => {
    addToMap(busyIntervals, appointment.barberId, {
      start: new Date(appointment.startsAtMilliseconds),
      end: new Date(appointment.blockedUntilMilliseconds),
    });
  });

  const days: Record<string, DaySlot[]> = Object.fromEntries(
    dates.map((dateISO) => [dateISO, []]),
  );
  const leadTimeStart = addMinutes(params.now, tenant.minLeadTimeMinutes);
  const horizonEnd = addTenantLocalDays(
    params.now,
    tenant.maxAdvanceDays,
    tenant.timezone,
  );

  dates.forEach((dateISO) => {
    const weekday = Number(format(parseISO(dateISO), "i"));
    const gridOrigin = fromZonedTime(
      `${dateISO}T00:00:00`,
      tenant.timezone,
    );

    data.barbers.forEach((barber) => {
      const workIntervals = resolveWorkIntervals(
        dateISO,
        weekday,
        tenant.timezone,
        barber.barberId,
        workingHours,
        exceptions,
      );

      if (workIntervals.length === 0) {
        return;
      }

      const firstWorkInterval = workIntervals[0];
      const lastWorkInterval = workIntervals.at(-1);

      if (!firstWorkInterval || !lastWorkInterval) {
        return;
      }

      const slots = computeSlots({
        workIntervals,
        busyIntervals: busyIntervals.get(barber.barberId) ?? [],
        serviceDurationMinutes: barber.durationMinutes,
        serviceBufferMinutes: data.serviceBufferMinutes,
        granularityMinutes: tenant.slotGranularityMinutes,
        earliestStart: laterDate(leadTimeStart, firstWorkInterval.start),
        latestStart: earlierDate(horizonEnd, lastWorkInterval.end),
        gridOrigin,
        // TODO(v6): make configurable per tenant
        allowBufferOverflow: false,
      });
      const daySlots = days[dateISO];

      if (!daySlots) {
        return;
      }

      daySlots.push(
        ...slots.map((slot) => ({
          barberId: barber.barberId,
          startsAt: slot.start,
          endsAt: slot.end,
          durationMinutes: barber.durationMinutes,
          priceCzk: barber.priceCzk,
        })),
      );
    });
  });

  const allSlots = Object.values(days).flatMap((daySlots) => {
    daySlots.sort(
      (left, right) =>
        left.startsAt.getTime() - right.startsAt.getTime() ||
        left.barberId.localeCompare(right.barberId),
    );

    return daySlots;
  });

  return {
    days,
    nearestSlot:
      allSlots.reduce<DaySlot | null>(
        (nearest, slot) =>
          !nearest || slot.startsAt.getTime() < nearest.startsAt.getTime()
            ? slot
            : nearest,
        null,
      ),
  };
}
