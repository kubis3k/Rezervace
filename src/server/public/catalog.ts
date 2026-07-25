import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { cs } from "date-fns/locale";
import { formatInTimeZone } from "date-fns-tz";

import { resolveAvailability } from "@/lib/availability/resolve";
import { withTenantTransaction } from "@/server/db/prisma";
import { requireTenantContext } from "@/server/tenancy/context";

export type PublicService = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCzk: number;
  barberId: string;
};

export type PublicBarber = {
  id: string;
  slug: string;
  displayName: string;
  bio: string | null;
  photoUrl: string | null;
  nearestAvailableDate: string | null;
  nearestAvailabilityLabel: string | null;
};

function availabilityLabel(date: string, today: string): string {
  const daysAway = differenceInCalendarDays(parseISO(date), parseISO(today));
  if (daysAway === 0) return "Volno už dnes";
  if (daysAway === 1) return "Nejbližší volno: zítra";
  return `Nejbližší volno: ${format(parseISO(date), "EEEE", { locale: cs })}`;
}

export async function loadPublicCatalog(now: Date) {
  const { tenantId } = requireTenantContext();
  const data = await withTenantTransaction(async (transaction) => {
    const tenant = await transaction.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    const barbers = await transaction.barber.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { displayName: "asc" }],
      include: {
        services: {
          where: { service: { isActive: true } },
          include: { service: true },
        },
      },
    });

    return { tenant, barbers };
  });
  const services: PublicService[] = data.barbers.flatMap((barber) =>
    barber.services.map((assignment) => ({
      id: assignment.service.id,
      name: assignment.service.name,
      description: assignment.service.description,
      durationMinutes:
        assignment.durationMinutes ??
        assignment.service.durationMinutes,
      priceCzk: assignment.priceCzk ?? assignment.service.priceCzk,
      barberId: barber.id,
    })),
  );
  const shortestService = [...services].sort(
    (left, right) => left.durationMinutes - right.durationMinutes,
  )[0];
  const eligibleBarberIds = shortestService
    ? services
        .filter(({ id }) => id === shortestService.id)
        .map(({ barberId }) => barberId)
    : [];
  const today = formatInTimeZone(
    now,
    data.tenant.timezone,
    "yyyy-MM-dd",
  );
  const toDate = format(
    addDays(new Date(`${today}T00:00:00`), 14),
    "yyyy-MM-dd",
  );
  const availability =
    shortestService && eligibleBarberIds.length > 0
      ? await resolveAvailability({
          tenantId,
          serviceId: shortestService.id,
          barberIds: eligibleBarberIds,
          fromDate: today,
          toDate,
          now,
        })
      : null;
  const slots = availability
    ? Object.values(availability.days).flat()
    : [];
  const barbers: PublicBarber[] = data.barbers.map((barber) => {
    const nearestSlot = slots
      .filter(({ barberId }) => barberId === barber.id)
      .sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime())[0];
    const nearestAvailableDate = nearestSlot
      ? formatInTimeZone(nearestSlot.startsAt, data.tenant.timezone, "yyyy-MM-dd")
      : null;

    return {
      id: barber.id,
      slug: barber.slug,
      displayName: barber.displayName,
      bio: barber.bio,
      photoUrl: barber.photoUrl,
      nearestAvailableDate,
      nearestAvailabilityLabel: nearestAvailableDate
        ? availabilityLabel(nearestAvailableDate, today)
        : null,
    };
  });

  return {
    tenant: {
      id: data.tenant.id,
      slug: data.tenant.slug,
      name: data.tenant.name,
      timezone: data.tenant.timezone,
      currency: data.tenant.currency,
      logoUrl: data.tenant.logoUrl,
      accentColor: data.tenant.accentColor,
      heroImageUrl: data.tenant.heroImageUrl,
      address: data.tenant.address,
      phone: data.tenant.phone,
      email: data.tenant.email,
      mapsUrl: data.tenant.mapsUrl,
      cancellationPolicyText: data.tenant.cancellationPolicyText,
      cancelDeadlineHours: data.tenant.cancelDeadlineHours,
      rescheduleDeadlineHours: data.tenant.rescheduleDeadlineHours,
      allowClientCancel: data.tenant.allowClientCancel,
      allowClientReschedule: data.tenant.allowClientReschedule,
    },
    barbers,
    services,
  };
}
