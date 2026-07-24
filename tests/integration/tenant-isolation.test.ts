import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  MissingTenantContextError,
  systemPrisma,
  tenantPrisma,
  withTenantTransaction,
} from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

type SeededTenant = {
  id: string;
  slug: string;
};

let pepa: SeededTenant;
let brno: SeededTenant;
let pepaAppointmentId: string;

beforeAll(async () => {
  const tenants = await ownerPrisma.tenant.findMany({
    where: { slug: { in: ["pepa", "brnobarber"] } },
    select: { id: true, slug: true },
  });

  const seededPepa = tenants.find((tenant) => tenant.slug === "pepa");
  const seededBrno = tenants.find((tenant) => tenant.slug === "brnobarber");

  if (!seededPepa || !seededBrno) {
    throw new Error("Run the database seed before integration tests.");
  }

  pepa = seededPepa;
  brno = seededBrno;

  const appointment = await ownerPrisma.appointment.findFirst({
    where: { tenantId: pepa.id },
    select: { id: true },
  });

  if (!appointment) {
    throw new Error("The seed must contain a Pepa Barber appointment.");
  }

  pepaAppointmentId = appointment.id;
});

afterAll(async () => {
  await Promise.all([ownerPrisma.$disconnect(), systemPrisma.$disconnect()]);
});

describe("Prisma tenant extension", () => {
  it("rejects tenant-scoped operations without tenant context", async () => {
    await expect(tenantPrisma.appointment.findMany()).rejects.toBeInstanceOf(
      MissingTenantContextError,
    );
  });

  it("returns tenant A data inside tenant A context", async () => {
    const appointments = await runWithTenantContext(
      { tenantId: pepa.id, tenantSlug: pepa.slug },
      () =>
        withTenantTransaction((transaction) =>
          transaction.appointment.findMany(),
        ),
    );

    expect(appointments).toHaveLength(20);
    expect(appointments.every(({ tenantId }) => tenantId === pepa.id)).toBe(
      true,
    );
  });

  it("does not expose tenant A data inside tenant B context", async () => {
    const appointments = await runWithTenantContext(
      { tenantId: brno.id, tenantSlug: brno.slug },
      () =>
        withTenantTransaction((transaction) =>
          transaction.appointment.findMany(),
        ),
    );

    expect(appointments).toEqual([]);
  });

  it("rejects an explicit cross-tenant filter", async () => {
    await expect(
      runWithTenantContext(
        { tenantId: brno.id, tenantSlug: brno.slug },
        () =>
          withTenantTransaction((transaction) =>
            transaction.appointment.findMany({
              where: { tenantId: pepa.id },
            }),
          ),
      ),
    ).rejects.toThrow("Cross-tenant query was rejected.");
  });
});

describe("PostgreSQL row-level security", () => {
  it("hides tenant A rows from tenant B without the Prisma extension", async () => {
    const appointments = await systemPrisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${brno.id}, true)
        `;

        return transaction.appointment.findMany({
          where: { tenantId: pepa.id },
        });
      },
    );

    expect(appointments).toEqual([]);
  });

  it("prevents tenant B from updating tenant A without the Prisma extension", async () => {
    const marker = `forbidden-${randomUUID()}`;
    const result = await systemPrisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`
        SELECT set_config('app.tenant_id', ${brno.id}, true)
      `;

      return transaction.appointment.updateMany({
        where: { id: pepaAppointmentId },
        data: { internalNote: marker },
      });
    });

    const unchanged = await ownerPrisma.appointment.findUniqueOrThrow({
      where: { id: pepaAppointmentId },
      select: { internalNote: true },
    });

    expect(result.count).toBe(0);
    expect(unchanged.internalNote).not.toBe(marker);
  });

  it("forces RLS on every tenant-scoped table for the runtime role", async () => {
    const protectedTables = await ownerPrisma.$queryRaw<
      Array<{ name: string; rls: boolean; forced: boolean }>
    >`
      SELECT
        c.relname AS name,
        c.relrowsecurity AS rls,
        c.relforcerowsecurity AS forced
      FROM pg_class c
      WHERE c.relname IN (
        'Membership',
        'Barber',
        'Service',
        'ServiceBarber',
        'WorkingHours',
        'ScheduleException',
        'Client',
        'Appointment',
        'WaitlistEntry',
        'NotificationLog',
        'AuditLog',
        'IdempotencyRecord'
      )
      ORDER BY c.relname
    `;

    const roles = await ownerPrisma.$queryRaw<
      Array<{ superuser: boolean; bypassRls: boolean; ownsTables: number }>
    >`
      SELECT
        r.rolsuper AS superuser,
        r.rolbypassrls AS "bypassRls",
        (
          SELECT COUNT(*)::int
          FROM pg_class c
          WHERE c.relowner = r.oid
            AND c.relkind = 'r'
        ) AS "ownsTables"
      FROM pg_roles r
      WHERE r.rolname = 'booking_app'
    `;

    expect(protectedTables).toHaveLength(12);
    expect(protectedTables.every(({ rls, forced }) => rls && forced)).toBe(true);
    expect(roles).toEqual([
      {
        superuser: false,
        bypassRls: false,
        ownsTables: 0,
      },
    ]);
  });
});
