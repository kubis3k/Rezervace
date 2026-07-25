import { randomUUID } from "node:crypto";

import {
  AppointmentSource,
  AppointmentStatus,
  ExceptionKind,
  PartOfDay,
  PrismaClient,
  Role,
  TenantStatus,
  WaitlistStatus,
} from "@prisma/client";
import { addDays, addMinutes, format, getISODay, parseISO } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

const timezone = "Europe/Prague";
const databaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("MIGRATION_DATABASE_URL or DATABASE_URL is required.");
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl,
    },
  },
});

function localDate(offsetDays) {
  const today = formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
  return format(addDays(parseISO(today), offsetDays), "yyyy-MM-dd");
}

function databaseDate(date) {
  return parseISO(`${date}T00:00:00.000Z`);
}

function instant(date, time) {
  return fromZonedTime(`${date}T${time}:00`, timezone);
}

async function seed() {
  await prisma.tenant.deleteMany({
    where: {
      slug: {
        in: ["pepa", "brnobarber"],
      },
    },
  });

  const owner = await prisma.user.upsert({
    where: { email: "owner@pepa.example.cz" },
    update: { name: "Petr Novák" },
    create: {
      email: "owner@pepa.example.cz",
      name: "Petr Novák",
    },
  });

  const brnoOwner = await prisma.user.upsert({
    where: { email: "owner@brnobarber.example.cz" },
    update: { name: "Jan Brněnský" },
    create: {
      email: "owner@brnobarber.example.cz",
      name: "Jan Brněnský",
    },
  });

  const manager = await prisma.user.upsert({
    where: { email: "manager@pepa.example.cz" },
    update: { name: "Lucie Správná" },
    create: {
      email: "manager@pepa.example.cz",
      name: "Lucie Správná",
    },
  });

  const marekUser = await prisma.user.upsert({
    where: { email: "marek@pepa.example.cz" },
    update: { name: "Marek Holič" },
    create: {
      email: "marek@pepa.example.cz",
      name: "Marek Holič",
    },
  });

  const tomasUser = await prisma.user.upsert({
    where: { email: "tomas@pepa.example.cz" },
    update: { name: "Tomáš Střihač" },
    create: {
      email: "tomas@pepa.example.cz",
      name: "Tomáš Střihač",
    },
  });

  // Intentionally inconsistent fixture: role BARBER with no linked Barber row.
  // PHASE-6A §3.2 requires this state to produce ForbiddenError rather than an
  // empty list, and tests/adminSession.test.ts relies on it existing.
  const orphanBarber = await prisma.user.upsert({
    where: { email: "orphan@pepa.example.cz" },
    update: { name: "Bývalý Barber" },
    create: {
      email: "orphan@pepa.example.cz",
      name: "Bývalý Barber",
    },
  });

  // Member of BOTH tenants, so the tenant switcher (§2.3) has something to switch.
  const multiTenant = await prisma.user.upsert({
    where: { email: "dvojrole@example.cz" },
    update: { name: "Eva Dvojrole" },
    create: {
      email: "dvojrole@example.cz",
      name: "Eva Dvojrole",
    },
  });

  const pepa = await prisma.tenant.create({
    data: {
      slug: "pepa",
      name: "Pepa Barber",
      timezone,
      status: TenantStatus.ACTIVE,
      accentColor: "#C8963E",
      address: "Náměstí 1, Chomutov",
      phone: "+420777000111",
      email: "rezervace@pepa.example.cz",
      cancellationPolicyText:
        "Rezervaci lze bezplatně zrušit nejpozději 4 hodiny před termínem.",
    },
  });

  const brno = await prisma.tenant.create({
    data: {
      slug: "brnobarber",
      name: "Barber Brno",
      timezone,
      status: TenantStatus.ACTIVE,
    },
  });

  const [marek, tomas, brnoBarber] = await Promise.all([
    prisma.barber.create({
      data: {
        tenantId: pepa.id,
        displayName: "Marek",
        slug: "marek",
        colorHex: "#3B82F6",
        sortOrder: 0,
      },
    }),
    prisma.barber.create({
      data: {
        tenantId: pepa.id,
        displayName: "Tomáš",
        slug: "tomas",
        colorHex: "#3E9B5F",
        sortOrder: 1,
      },
    }),
    prisma.barber.create({
      data: {
        tenantId: brno.id,
        displayName: "Jan",
        slug: "jan",
      },
    }),
  ]);

  await prisma.membership.createMany({
    data: [
      {
        tenantId: pepa.id,
        userId: owner.id,
        role: Role.OWNER,
      },
      {
        tenantId: pepa.id,
        userId: manager.id,
        role: Role.MANAGER,
      },
      {
        tenantId: pepa.id,
        userId: marekUser.id,
        role: Role.BARBER,
        barberId: marek.id,
      },
      {
        tenantId: pepa.id,
        userId: tomasUser.id,
        role: Role.BARBER,
        barberId: tomas.id,
      },
      {
        // No barberId on purpose — see the orphanBarber comment above.
        tenantId: pepa.id,
        userId: orphanBarber.id,
        role: Role.BARBER,
      },
      {
        tenantId: pepa.id,
        userId: multiTenant.id,
        role: Role.MANAGER,
      },
      {
        tenantId: brno.id,
        userId: brnoOwner.id,
        role: Role.OWNER,
        barberId: brnoBarber.id,
      },
      {
        tenantId: brno.id,
        userId: multiTenant.id,
        role: Role.MANAGER,
      },
    ],
  });

  const serviceDefinitions = [
    {
      name: "Střih",
      durationMinutes: 45,
      priceCzk: 450,
      bufferMinutes: 5,
    },
    {
      name: "Střih + vousy",
      durationMinutes: 60,
      priceCzk: 650,
      bufferMinutes: 10,
    },
    {
      name: "Úprava vousů",
      durationMinutes: 30,
      priceCzk: 300,
      bufferMinutes: 5,
    },
    {
      name: "Dětský střih",
      durationMinutes: 30,
      priceCzk: 300,
      bufferMinutes: 5,
    },
    {
      name: "Holení břitvou",
      durationMinutes: 45,
      priceCzk: 550,
      bufferMinutes: 10,
    },
  ];

  const services = await Promise.all(
    serviceDefinitions.map((service, sortOrder) =>
      prisma.service.create({
        data: {
          tenantId: pepa.id,
          sortOrder,
          ...service,
        },
      }),
    ),
  );

  const haircut = services[0];

  if (!haircut) {
    throw new Error("Haircut service was not created.");
  }

  await prisma.serviceBarber.createMany({
    data: services.flatMap((service) => [
      {
        tenantId: pepa.id,
        serviceId: service.id,
        barberId: marek.id,
      },
      {
        tenantId: pepa.id,
        serviceId: service.id,
        barberId: tomas.id,
        ...(service.id === haircut.id
          ? { durationMinutes: 40, priceCzk: 500 }
          : {}),
      },
    ]),
  });

  await prisma.workingHours.createMany({
    data: [
      ...[1, 2, 3, 4, 5, 6].map((weekday) => ({
        tenantId: pepa.id,
        barberId: null,
        weekday,
        startMinute: 9 * 60,
        endMinute: 20 * 60,
      })),
      ...[1, 2, 3, 4, 5].map((weekday) => ({
        tenantId: pepa.id,
        barberId: marek.id,
        weekday,
        startMinute: 9 * 60,
        endMinute: 18 * 60,
      })),
      ...[2, 3, 4, 5, 6].flatMap((weekday) => [
        {
          tenantId: pepa.id,
          barberId: tomas.id,
          weekday,
          startMinute: 11 * 60,
          endMinute: 14 * 60,
        },
        {
          tenantId: pepa.id,
          barberId: tomas.id,
          weekday,
          startMinute: 15 * 60,
          endMinute: 20 * 60,
        },
      ]),
    ],
  });

  await prisma.scheduleException.createMany({
    data: [
      {
        tenantId: pepa.id,
        barberId: null,
        date: databaseDate("2026-09-28"),
        kind: ExceptionKind.CLOSED,
        note: "Státní svátek",
      },
      ...[21, 22, 23, 24, 25].map((offsetDays) => ({
        tenantId: pepa.id,
        barberId: marek.id,
        date: databaseDate(localDate(offsetDays)),
        kind: ExceptionKind.CLOSED,
        note: "Dovolená",
      })),
    ],
  });

  const clients = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      prisma.client.create({
        data: {
          tenantId: pepa.id,
          phoneE164: `+42077712${String(340 + index)}`,
          name: `Klient ${index + 1}`,
          email: `klient${index + 1}@example.cz`,
        },
      }),
    ),
  );

  const upcomingDates = Array.from({ length: 14 }, (_, index) =>
    localDate(index + 1),
  );
  const marekDates = upcomingDates
    .filter((date) => getISODay(parseISO(date)) <= 5)
    .slice(0, 10);
  const tomasDates = upcomingDates
    .filter((date) => {
      const weekday = getISODay(parseISO(date));
      return weekday >= 2 && weekday <= 6;
    })
    .slice(0, 10);

  const statuses = [
    AppointmentStatus.CONFIRMED,
    AppointmentStatus.CONFIRMED,
    AppointmentStatus.COMPLETED,
    AppointmentStatus.CANCELLED_BY_CLIENT,
    AppointmentStatus.NO_SHOW,
  ];

  const appointments = [
    ...marekDates.map((date, index) => ({
      date,
      time: "10:00",
      barberId: marek.id,
      client: clients[index % clients.length],
      status: statuses[index % statuses.length],
      durationMinutes: haircut.durationMinutes,
      priceCzk: haircut.priceCzk,
      bufferMinutes: haircut.bufferMinutes,
    })),
    ...tomasDates.map((date, index) => ({
      date,
      time: "12:00",
      barberId: tomas.id,
      client: clients[(index + 3) % clients.length],
      status: statuses[(index + 1) % statuses.length],
      durationMinutes: 40,
      priceCzk: 500,
      bufferMinutes: haircut.bufferMinutes,
    })),
  ];

  if (appointments.length !== 20 || appointments.some(({ client }) => !client)) {
    throw new Error("Seed must create exactly 20 valid appointments.");
  }

  await prisma.appointment.createMany({
    data: appointments.map((appointment) => {
      const startsAt = instant(appointment.date, appointment.time);
      const endsAt = addMinutes(startsAt, appointment.durationMinutes);

      return {
        tenantId: pepa.id,
        barberId: appointment.barberId,
        serviceId: haircut.id,
        clientId: appointment.client.id,
        startsAt,
        endsAt,
        blockedUntil: addMinutes(endsAt, appointment.bufferMinutes),
        status: appointment.status,
        source: AppointmentSource.WEB,
        serviceNameSnapshot: haircut.name,
        durationMinutes: appointment.durationMinutes,
        priceCzk: appointment.priceCzk,
        publicToken: randomUUID(),
      };
    }),
  });

  const waitlistClients = clients.slice(0, 3);

  await prisma.waitlistEntry.createMany({
    data: waitlistClients.map((client, index) => ({
      tenantId: pepa.id,
      clientId: client.id,
      serviceId: services[(index + 1) % services.length].id,
      barberId: index === 2 ? null : [marek.id, tomas.id][index],
      dateFrom: databaseDate(localDate(1)),
      dateTo: databaseDate(localDate(14)),
      partOfDay: [PartOfDay.MORNING, PartOfDay.AFTERNOON, PartOfDay.ANY][
        index
      ],
      status: WaitlistStatus.ACTIVE,
    })),
  });

  console.info(
    `Seeded ${pepa.name}, ${brno.name}, ${appointments.length} appointments, and ${waitlistClients.length} waitlist entries.`,
  );
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
