import { addDays } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

import { resolveAvailability } from "@/lib/availability/resolve";
import type { DaySlot } from "@/lib/availability/types";
import { withTenantTransaction } from "@/server/db/prisma";

export type AlternativeSlot = DaySlot & {
  isDifferentBarber: boolean;
};

function distance(slot: DaySlot, desiredStart: Date): number {
  return Math.abs(slot.startsAt.getTime() - desiredStart.getTime());
}

export async function findAlternatives(
  tenantId: string,
  serviceId: string,
  barberId: string,
  desiredStart: Date,
  now: Date,
  count = 3,
): Promise<AlternativeSlot[]> {
  const tenant = await withTenantTransaction((transaction) =>
    transaction.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { timezone: true },
    }),
  );
  const fromDate = formatInTimeZone(
    addDays(desiredStart, -7),
    tenant.timezone,
    "yyyy-MM-dd",
  );
  const toDate = formatInTimeZone(
    addDays(desiredStart, 7),
    tenant.timezone,
    "yyyy-MM-dd",
  );
  const sameBarber = await resolveAvailability({
    tenantId,
    serviceId,
    barberIds: [barberId],
    fromDate,
    toDate,
    now,
  });
  const preferred = Object.values(sameBarber.days)
    .flat()
    .sort((left, right) => distance(left, desiredStart) - distance(right, desiredStart))
    .slice(0, count)
    .map((slot) => ({ ...slot, isDifferentBarber: false }));

  if (preferred.length >= count) {
    return preferred;
  }

  const allBarbers = await resolveAvailability({
    tenantId,
    serviceId,
    barberIds: [],
    fromDate,
    toDate,
    now,
  });
  const preferredKeys = new Set(
    preferred.map(({ barberId: id, startsAt }) => `${id}:${startsAt.toISOString()}`),
  );
  const fallback = Object.values(allBarbers.days)
    .flat()
    .filter((slot) => slot.barberId !== barberId)
    .filter(
      ({ barberId: id, startsAt }) =>
        !preferredKeys.has(`${id}:${startsAt.toISOString()}`),
    )
    .sort((left, right) => distance(left, desiredStart) - distance(right, desiredStart))
    .slice(0, count - preferred.length)
    .map((slot) => ({ ...slot, isDifferentBarber: true }));

  return [...preferred, ...fallback];
}
