import { randomUUID } from "node:crypto";

import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

let sourceAppointmentId: string;

beforeAll(async () => {
  const appointment = await ownerPrisma.appointment.findFirst({
    where: {
      status: "CONFIRMED",
      tenant: { slug: "pepa" },
    },
    select: { id: true },
  });

  if (!appointment) {
    throw new Error("The seed must contain a confirmed appointment.");
  }

  sourceAppointmentId = appointment.id;
});

afterAll(async () => {
  await ownerPrisma.$disconnect();
});

describe("appointment overlap constraint", () => {
  it("returns PostgreSQL 23P01 for an overlapping appointment", async () => {
    let rejection: unknown;

    try {
      await ownerPrisma.$executeRaw`
        INSERT INTO "Appointment" (
          "id",
          "tenantId",
          "barberId",
          "serviceId",
          "clientId",
          "startsAt",
          "endsAt",
          "blockedUntil",
          "status",
          "source",
          "serviceNameSnapshot",
          "durationMinutes",
          "priceCzk",
          "publicToken",
          "createdAt",
          "updatedAt"
        )
        SELECT
          ${randomUUID()},
          "tenantId",
          "barberId",
          "serviceId",
          "clientId",
          "startsAt",
          "endsAt",
          "blockedUntil",
          "status",
          "source",
          "serviceNameSnapshot",
          "durationMinutes",
          "priceCzk",
          ${randomUUID()},
          NOW(),
          NOW()
        FROM "Appointment"
        WHERE "id" = ${sourceAppointmentId}
      `;
    } catch (error) {
      rejection = error;
    }

    expect(rejection).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(rejection).toMatchObject({
      code: "P2010",
      meta: {
        code: "23P01",
      },
    });
  });
});
