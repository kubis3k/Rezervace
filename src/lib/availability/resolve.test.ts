import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import {
  AppointmentStatus,
  ExceptionKind,
  PrismaClient,
  TenantStatus,
} from "@prisma/client";
import { addMinutes } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { computeSlots } from "./compute";
import { resolveAvailability } from "./resolve";
import { systemPrisma } from "@/server/db/prisma";

const timezone = "Europe/Prague";
const tenantSlug = "availability-test-a";
const isolationTenantSlug = "availability-test-b";
const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

let tenantId: string;
let isolationTenantId: string;
let serviceId: string;
let marekId: string;
let tomasId: string;
let thirdBarberId: string;
let isolationAppointmentId: string;
let captureQueries = false;
let selectedQueryCount = 0;

systemPrisma.$on("query", ({ query }) => {
  if (
    captureQueries &&
    /^\s*SELECT\b/i.test(query) &&
    !query.includes("set_config")
  ) {
    selectedQueryCount += 1;
  }
});

function at(dateISO: string, time: string): Date {
  return fromZonedTime(`${dateISO}T${time}:00`, timezone);
}

function databaseDate(dateISO: string): Date {
  return fromZonedTime(`${dateISO}T00:00:00`, "UTC");
}

function localStarts(
  slots: Array<{ startsAt: Date }>,
): string[] {
  return slots.map(({ startsAt }) =>
    formatInTimeZone(startsAt, timezone, "HH:mm"),
  );
}

async function availability(
  dateISO: string,
  barberIds: string[],
) {
  return resolveAvailability({
    tenantId,
    serviceId,
    barberIds,
    fromDate: dateISO,
    toDate: dateISO,
    now: at(dateISO, "00:00"),
  });
}

async function createAppointment(
  barberId: string,
  clientId: string,
  dateISO: string,
  time: string,
  status: AppointmentStatus,
  targetTenantId = tenantId,
  targetServiceId = serviceId,
) {
  const startsAt = at(dateISO, time);
  const endsAt = addMinutes(startsAt, 45);

  return ownerPrisma.appointment.create({
    data: {
      tenantId: targetTenantId,
      barberId,
      serviceId: targetServiceId,
      clientId,
      startsAt,
      endsAt,
      blockedUntil: addMinutes(endsAt, 5),
      status,
      serviceNameSnapshot: "Střih",
      durationMinutes: 45,
      priceCzk: 450,
      publicToken: randomUUID(),
    },
  });
}

beforeAll(async () => {
  await ownerPrisma.tenant.deleteMany({
    where: {
      slug: {
        in: [tenantSlug, isolationTenantSlug],
      },
    },
  });

  const tenant = await ownerPrisma.tenant.create({
    data: {
      slug: tenantSlug,
      name: "Availability Test A",
      timezone,
      status: TenantStatus.ACTIVE,
      slotGranularityMinutes: 15,
      minLeadTimeMinutes: 0,
      maxAdvanceDays: 90,
    },
  });
  const isolationTenant = await ownerPrisma.tenant.create({
    data: {
      slug: isolationTenantSlug,
      name: "Availability Test B",
      timezone,
      status: TenantStatus.ACTIVE,
      slotGranularityMinutes: 15,
      minLeadTimeMinutes: 0,
      maxAdvanceDays: 90,
    },
  });
  tenantId = tenant.id;
  isolationTenantId = isolationTenant.id;

  const [marek, tomas, thirdBarber] = await Promise.all([
    ownerPrisma.barber.create({
      data: {
        tenantId,
        slug: "marek-test",
        displayName: "Marek",
      },
    }),
    ownerPrisma.barber.create({
      data: {
        tenantId,
        slug: "tomas-test",
        displayName: "Tomáš",
      },
    }),
    ownerPrisma.barber.create({
      data: {
        tenantId,
        slug: "third-test",
        displayName: "Třetí barber",
      },
    }),
  ]);
  marekId = marek.id;
  tomasId = tomas.id;
  thirdBarberId = thirdBarber.id;

  const service = await ownerPrisma.service.create({
    data: {
      tenantId,
      name: "Střih",
      durationMinutes: 45,
      bufferMinutes: 5,
      priceCzk: 450,
    },
  });
  serviceId = service.id;

  await ownerPrisma.serviceBarber.createMany({
    data: [
      {
        tenantId,
        serviceId,
        barberId: marekId,
      },
      {
        tenantId,
        serviceId,
        barberId: tomasId,
        durationMinutes: 40,
        priceCzk: 500,
      },
      {
        tenantId,
        serviceId,
        barberId: thirdBarberId,
      },
    ],
  });

  await ownerPrisma.workingHours.createMany({
    data: [
      ...[1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        tenantId,
        barberId: null,
        weekday,
        startMinute: 9 * 60,
        endMinute: 18 * 60,
      })),
      {
        tenantId,
        barberId: marekId,
        weekday: 2,
        startMinute: 12 * 60,
        endMinute: 14 * 60,
      },
      {
        tenantId,
        barberId: tomasId,
        weekday: 5,
        startMinute: 11 * 60,
        endMinute: 14 * 60,
      },
      // Deliberately inserted in reverse order. Resolution must sort by start.
      {
        tenantId,
        barberId: marekId,
        weekday: 3,
        startMinute: 14 * 60,
        endMinute: 18 * 60,
      },
      {
        tenantId,
        barberId: marekId,
        weekday: 3,
        startMinute: 9 * 60,
        endMinute: 12 * 60,
      },
    ],
  });

  await ownerPrisma.scheduleException.createMany({
    data: [
      {
        tenantId,
        barberId: null,
        date: databaseDate("2026-04-15"),
        kind: ExceptionKind.CLOSED,
      },
      {
        tenantId,
        barberId: marekId,
        date: databaseDate("2026-04-16"),
        kind: ExceptionKind.CLOSED,
      },
      {
        tenantId,
        barberId: tomasId,
        date: databaseDate("2026-04-17"),
        kind: ExceptionKind.CUSTOM_HOURS,
        startMinute: 16 * 60,
        endMinute: 17 * 60,
      },
      {
        tenantId,
        barberId: marekId,
        date: databaseDate("2026-03-29"),
        kind: ExceptionKind.CUSTOM_HOURS,
        startMinute: 1 * 60,
        endMinute: 4 * 60,
      },
    ],
  });

  const clients = await Promise.all(
    Array.from({ length: 7 }, (_, index) =>
      ownerPrisma.client.create({
        data: {
          tenantId,
          name: `Availability Client ${index + 1}`,
          phoneE164: `+42077600010${index}`,
        },
      }),
    ),
  );
  const statuses = [
    AppointmentStatus.CONFIRMED,
    AppointmentStatus.CANCELLED_BY_CLIENT,
    AppointmentStatus.ARRIVED,
    AppointmentStatus.COMPLETED,
    AppointmentStatus.PENDING_DEPOSIT,
    AppointmentStatus.NO_SHOW,
  ];

  await Promise.all(
    statuses.map((status, index) =>
      createAppointment(
        thirdBarberId,
        clients[index]?.id ?? "",
        "2026-04-19",
        `${String(9 + index).padStart(2, "0")}:00`,
        status,
      ),
    ),
  );

  const isolationBarber = await ownerPrisma.barber.create({
    data: {
      tenantId: isolationTenantId,
      slug: "isolation-barber",
      displayName: "Isolation Barber",
    },
  });
  const isolationService = await ownerPrisma.service.create({
    data: {
      tenantId: isolationTenantId,
      name: "Isolation Service",
      durationMinutes: 45,
      bufferMinutes: 5,
      priceCzk: 450,
    },
  });
  const isolationClient = await ownerPrisma.client.create({
    data: {
      tenantId: isolationTenantId,
      name: "Isolation Client",
      phoneE164: "+420776999999",
    },
  });
  const isolationAppointment = await createAppointment(
    isolationBarber.id,
    isolationClient.id,
    "2026-04-13",
    "15:00",
    AppointmentStatus.CONFIRMED,
    isolationTenantId,
    isolationService.id,
  );
  isolationAppointmentId = isolationAppointment.id;
});

afterAll(async () => {
  await ownerPrisma.tenant.deleteMany({
    where: {
      slug: {
        in: [tenantSlug, isolationTenantSlug],
      },
    },
  });
  await Promise.all([ownerPrisma.$disconnect(), systemPrisma.$disconnect()]);
});

describe("resolveAvailability", () => {
  it("applies all five exclusive working-hours priorities", async () => {
    const salonOnly = await availability("2026-04-13", [thirdBarberId]);
    const barberHours = await availability("2026-04-14", [marekId]);
    const salonClosed = await availability("2026-04-15", [
      marekId,
      tomasId,
    ]);
    const barberClosed = await availability("2026-04-16", [
      marekId,
      tomasId,
    ]);
    const customHours = await availability("2026-04-17", [tomasId]);

    expect(localStarts(salonOnly.days["2026-04-13"] ?? [])).toContain(
      "09:00",
    );
    expect(localStarts(barberHours.days["2026-04-14"] ?? [])[0]).toBe(
      "12:00",
    );
    expect(salonClosed.days["2026-04-15"]).toEqual([]);
    expect(
      (barberClosed.days["2026-04-16"] ?? []).some(
        ({ barberId }) => barberId === marekId,
      ),
    ).toBe(false);
    expect(
      (barberClosed.days["2026-04-16"] ?? []).some(
        ({ barberId }) => barberId === tomasId,
      ),
    ).toBe(true);
    expect(localStarts(customHours.days["2026-04-17"] ?? [])[0]).toBe(
      "16:00",
    );
  });

  it("uses per-barber duration and price overrides", async () => {
    const result = await availability("2026-04-18", [marekId, tomasId]);
    const slots = result.days["2026-04-18"] ?? [];
    const marekSlots = slots.filter(({ barberId }) => barberId === marekId);
    const tomasSlots = slots.filter(({ barberId }) => barberId === tomasId);

    expect(
      marekSlots.map(({ durationMinutes, priceCzk }) => ({
        durationMinutes,
        priceCzk,
      })),
    ).toContainEqual({ durationMinutes: 45, priceCzk: 450 });
    expect(
      tomasSlots.map(({ durationMinutes, priceCzk }) => ({
        durationMinutes,
        priceCzk,
      })),
    ).toContainEqual({ durationMinutes: 40, priceCzk: 500 });
    expect(localStarts(marekSlots).at(-1)).toBe("17:00");
    expect(localStarts(tomasSlots).at(-1)).toBe("17:15");
  });

  it("sorts working-hours rows independently of insertion order", async () => {
    const result = await availability("2026-04-22", [marekId]);
    const starts = localStarts(result.days["2026-04-22"] ?? []);

    expect(starts).toEqual([
      "09:00",
      "09:15",
      "09:30",
      "09:45",
      "10:00",
      "10:15",
      "10:30",
      "10:45",
      "11:00",
      "14:00",
      "14:15",
      "14:30",
      "14:45",
      "15:00",
      "15:15",
      "15:30",
      "15:45",
      "16:00",
      "16:15",
      "16:30",
      "16:45",
      "17:00",
    ]);
  });

  it("warns when a DST transition occurs inside working hours", async () => {
    const assertSpy = vi
      .spyOn(console, "assert")
      .mockImplementation(() => undefined);
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    try {
      await availability("2026-03-29", [marekId]);

      expect(assertSpy).toHaveBeenCalledWith(
        false,
        expect.stringContaining(
          "a DST transition occurs inside a work interval",
        ),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          "a DST transition occurs inside a work interval",
        ),
      );
    } finally {
      assertSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("blocks only active appointment statuses", async () => {
    const result = await availability("2026-04-19", [thirdBarberId]);
    const starts = localStarts(result.days["2026-04-19"] ?? []);

    expect(starts).not.toContain("09:00");
    expect(starts).toContain("10:00");
    expect(starts).not.toContain("11:00");
    expect(starts).not.toContain("12:00");
    expect(starts).not.toContain("13:00");
    expect(starts).toContain("14:00");
  });

  it("does not let tenant B block tenant A even without the extension", async () => {
    const leakedRows = await systemPrisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${tenantId}, true)
        `;

        return transaction.appointment.findMany({
          where: { id: isolationAppointmentId },
        });
      },
    );
    const result = await availability("2026-04-13", [marekId]);

    expect(leakedRows).toEqual([]);
    expect(localStarts(result.days["2026-04-13"] ?? [])).toContain(
      "15:00",
    );
  });

  it("blocks cross-tenant reads through direct SQL", async () => {
    const leakedRows = await systemPrisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${tenantId}, true)
        `;

        return transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Appointment"
          WHERE "id" = ${isolationAppointmentId}
        `;
      },
    );

    expect(leakedRows).toEqual([]);
  });

  it("stays within query and compute budgets for 14 days and 3 barbers", async () => {
    selectedQueryCount = 0;
    captureQueries = true;
    const result = await resolveAvailability({
      tenantId,
      serviceId,
      barberIds: [],
      fromDate: "2026-04-20",
      toDate: "2026-05-03",
      now: at("2026-04-20", "00:00"),
    });
    captureQueries = false;

    const computationStartedAt = performance.now();

    for (const dateISO of Object.keys(result.days)) {
      const gridOrigin = at(dateISO, "00:00");

      for (const barberId of [marekId, tomasId, thirdBarberId]) {
        computeSlots({
          workIntervals: [
            {
              start: at(dateISO, "09:00"),
              end: at(dateISO, "18:00"),
            },
          ],
          busyIntervals: [],
          serviceDurationMinutes: barberId === tomasId ? 40 : 45,
          serviceBufferMinutes: 5,
          granularityMinutes: 15,
          earliestStart: gridOrigin,
          latestStart: at(dateISO, "23:59"),
          gridOrigin,
          allowBufferOverflow: false,
        });
      }
    }

    const computeMilliseconds = performance.now() - computationStartedAt;

    console.info(
      `Availability benchmark: ${selectedQueryCount} SELECT queries, ` +
        `${computeMilliseconds.toFixed(2)} ms compute`,
    );
    expect(Object.keys(result.days)).toHaveLength(14);
    expect(selectedQueryCount).toBeLessThanOrEqual(10);
    expect(computeMilliseconds).toBeLessThan(50);
  });
});
