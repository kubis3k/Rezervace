import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { fromZonedTime } from "date-fns-tz";

import type { CreateBookingInput } from "@/server/booking/createBooking";
import { InMemoryRateLimiter } from "@/server/rateLimit";

export const ownerPrisma = new PrismaClient({
  datasources: {
    db: { url: process.env.MIGRATION_DATABASE_URL },
  },
});

export const BOOKING_NOW = fromZonedTime(
  "2026-04-20T08:00:00",
  "Europe/Prague",
);

export function bookingAt(
  dateISO: string,
  time = "10:00",
): Date {
  return fromZonedTime(
    `${dateISO}T${time}:00`,
    "Europe/Prague",
  );
}

export type BookingFixture = {
  tenantId: string;
  tenantSlug: string;
  barberId: string;
  secondBarberId: string;
  serviceId: string;
  noBufferServiceId: string;
};

export async function createBookingFixture(
  prefix: string,
): Promise<BookingFixture> {
  const tenantSlug = `${prefix}-${randomUUID()}`;
  const tenant = await ownerPrisma.tenant.create({
    data: {
      slug: tenantSlug,
      name: `Booking ${prefix}`,
      timezone: "Europe/Prague",
      status: "ACTIVE",
      slotGranularityMinutes: 15,
      minLeadTimeMinutes: 0,
      maxAdvanceDays: 90,
      cancelDeadlineHours: 4,
      rescheduleDeadlineHours: 4,
    },
  });
  const [barber, secondBarber] = await Promise.all([
    ownerPrisma.barber.create({
      data: {
        tenantId: tenant.id,
        slug: "primary",
        displayName: "Primary Barber",
      },
    }),
    ownerPrisma.barber.create({
      data: {
        tenantId: tenant.id,
        slug: "secondary",
        displayName: "Secondary Barber",
      },
    }),
  ]);
  const [service, noBufferService] = await Promise.all([
    ownerPrisma.service.create({
      data: {
        tenantId: tenant.id,
        name: "Střih",
        durationMinutes: 45,
        bufferMinutes: 10,
        priceCzk: 450,
      },
    }),
    ownerPrisma.service.create({
      data: {
        tenantId: tenant.id,
        name: "Střih bez bufferu",
        durationMinutes: 45,
        bufferMinutes: 0,
        priceCzk: 400,
      },
    }),
  ]);
  await ownerPrisma.serviceBarber.createMany({
    data: [
      {
        tenantId: tenant.id,
        serviceId: service.id,
        barberId: barber.id,
      },
      {
        tenantId: tenant.id,
        serviceId: service.id,
        barberId: secondBarber.id,
      },
      {
        tenantId: tenant.id,
        serviceId: noBufferService.id,
        barberId: barber.id,
      },
      {
        tenantId: tenant.id,
        serviceId: noBufferService.id,
        barberId: secondBarber.id,
      },
    ],
  });
  await ownerPrisma.workingHours.createMany({
    data: [barber.id, secondBarber.id].flatMap((barberId) =>
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        tenantId: tenant.id,
        barberId,
        weekday,
        startMinute: 9 * 60,
        endMinute: 18 * 60,
      })),
    ),
  });

  return {
    tenantId: tenant.id,
    tenantSlug,
    barberId: barber.id,
    secondBarberId: secondBarber.id,
    serviceId: service.id,
    noBufferServiceId: noBufferService.id,
  };
}

export async function deleteBookingFixture(
  fixture: BookingFixture,
): Promise<void> {
  await ownerPrisma.tenant.delete({
    where: { id: fixture.tenantId },
  });
}

export function bookingInput(
  fixture: BookingFixture,
  overrides: Partial<CreateBookingInput> = {},
): CreateBookingInput {
  return {
    barberId: fixture.barberId,
    serviceId: fixture.serviceId,
    startsAtIso: bookingAt("2026-04-22").toISOString(),
    clientName: "Jan Test",
    clientPhone: "+420777123456",
    clientEmail: "jan@example.cz",
    idempotencyKey: randomUUID(),
    consentAcknowledged: true,
    source: "WEB",
    ...overrides,
  };
}

export function bookingOptions(overrides: {
  now?: Date;
  ipAddress?: string;
} = {}) {
  return {
    now: overrides.now ?? BOOKING_NOW,
    ipAddress: overrides.ipAddress ?? `127.0.0.${Math.floor(Math.random() * 200) + 1}`,
    ipHashSalt: "test-salt",
    rateLimiter: new InMemoryRateLimiter(),
  };
}
