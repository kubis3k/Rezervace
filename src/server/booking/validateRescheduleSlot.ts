import { format, parseISO } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { computeSlots } from "@/lib/availability/compute";
import type { Interval } from "@/lib/availability/types";
import {
  resolveWorkWindows,
  type WorkWindow,
} from "@/lib/availability/workSchedule";
import type { TenantTransactionClient } from "@/server/db/prisma";

function minuteWallTime(dateISO: string, minute: number): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${dateISO}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}

export async function loadTransactionWorkWindows(
  transaction: TenantTransactionClient,
  params: {
    tenantId: string;
    barberId: string;
    startsAt: Date;
  },
): Promise<{
  timezone: string;
  slotGranularityMinutes: number;
  dateISO: string;
  windows: WorkWindow[];
}> {
  const tenant = await transaction.tenant.findUniqueOrThrow({
    where: { id: params.tenantId },
    select: {
      timezone: true,
      slotGranularityMinutes: true,
    },
  });
  const dateISO = formatInTimeZone(
    params.startsAt,
    tenant.timezone,
    "yyyy-MM-dd",
  );
  const weekday = Number(format(parseISO(dateISO), "i"));
  const databaseDate = fromZonedTime(`${dateISO}T00:00:00`, "UTC");
  const [exceptions, workingHours] = await Promise.all([
    transaction.scheduleException.findMany({
      where: {
        date: databaseDate,
        OR: [{ barberId: params.barberId }, { barberId: null }],
      },
    }),
    transaction.workingHours.findMany({
      where: {
        weekday,
        OR: [{ barberId: params.barberId }, { barberId: null }],
      },
    }),
  ]);
  const barberExceptions = exceptions.filter(
    ({ barberId }) => barberId === params.barberId,
  );
  const salonExceptions = exceptions.filter(
    ({ barberId }) => barberId === null,
  );
  const barberHours = workingHours.filter(
    ({ barberId }) => barberId === params.barberId,
  );
  const salonHours = workingHours.filter(({ barberId }) => barberId === null);
  return {
    timezone: tenant.timezone,
    slotGranularityMinutes: tenant.slotGranularityMinutes,
    dateISO,
    windows: resolveWorkWindows({
      barberExceptions,
      salonExceptions,
      barberHours,
      salonHours,
    }),
  };
}

export async function validateRescheduleSlot(
  transaction: TenantTransactionClient,
  params: {
    tenantId: string;
    barberId: string;
    startsAt: Date;
    durationMinutes: number;
    bufferMinutes: number;
  },
): Promise<boolean> {
  const schedule = await loadTransactionWorkWindows(transaction, params);
  const openLocalMinutes = schedule.windows[0]?.startMinute;

  if (openLocalMinutes === undefined) {
    return false;
  }

  const workIntervals: Interval[] = schedule.windows.map(
    ({ startMinute, endMinute }) => ({
      start: fromZonedTime(
        minuteWallTime(schedule.dateISO, startMinute),
        schedule.timezone,
      ),
      end: fromZonedTime(
        minuteWallTime(schedule.dateISO, endMinute),
        schedule.timezone,
      ),
    }),
  );
  const firstWorkInterval = workIntervals[0];

  if (!firstWorkInterval) {
    return false;
  }

  const gridOrigin = new Date(
    firstWorkInterval.start.getTime() - openLocalMinutes * 60_000,
  );
  const slots = computeSlots({
    workIntervals,
    busyIntervals: [],
    serviceDurationMinutes: params.durationMinutes,
    serviceBufferMinutes: params.bufferMinutes,
    granularityMinutes: schedule.slotGranularityMinutes,
    earliestStart: params.startsAt,
    latestStart: params.startsAt,
    gridOrigin,
    allowBufferOverflow: false,
  });

  return slots.some(
    ({ start }) => start.getTime() === params.startsAt.getTime(),
  );
}
