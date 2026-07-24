import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

let pepaId: string;
let brnoId: string;

beforeAll(async () => {
  const tenants = await ownerPrisma.tenant.findMany({
    where: { slug: { in: ["pepa", "brnobarber"] } },
    select: { id: true, slug: true },
  });
  const pepa = tenants.find((tenant) => tenant.slug === "pepa");
  const brno = tenants.find((tenant) => tenant.slug === "brnobarber");

  if (!pepa || !brno) {
    throw new Error("Run the database seed before integration tests.");
  }

  pepaId = pepa.id;
  brnoId = brno.id;
});

afterAll(async () => {
  await ownerPrisma.$disconnect();
});

describe("development seed", () => {
  it("contains the required Pepa Barber data", async () => {
    const [barbers, services, appointments, waitlistEntries] =
      await Promise.all([
        ownerPrisma.barber.count({ where: { tenantId: pepaId } }),
        ownerPrisma.service.count({ where: { tenantId: pepaId } }),
        ownerPrisma.appointment.count({ where: { tenantId: pepaId } }),
        ownerPrisma.waitlistEntry.count({ where: { tenantId: pepaId } }),
      ]);

    expect({ barbers, services, appointments, waitlistEntries }).toEqual({
      barbers: 2,
      services: 5,
      appointments: 20,
      waitlistEntries: 3,
    });
  });

  it("keeps the isolation tenant minimal", async () => {
    const [barbers, services, appointments, waitlistEntries] =
      await Promise.all([
        ownerPrisma.barber.count({ where: { tenantId: brnoId } }),
        ownerPrisma.service.count({ where: { tenantId: brnoId } }),
        ownerPrisma.appointment.count({ where: { tenantId: brnoId } }),
        ownerPrisma.waitlistEntry.count({ where: { tenantId: brnoId } }),
      ]);

    expect({ barbers, services, appointments, waitlistEntries }).toEqual({
      barbers: 1,
      services: 0,
      appointments: 0,
      waitlistEntries: 0,
    });
  });
});
