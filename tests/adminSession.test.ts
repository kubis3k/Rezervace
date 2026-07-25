import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { systemPrisma, withUserTransaction } from "@/server/db/prisma";

const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

let multiTenantUserId: string;
let ownerUserId: string;
let pepaId: string;
let brnoId: string;

beforeAll(async () => {
  const [multiTenant, owner] = await Promise.all([
    ownerPrisma.user.findUnique({
      where: { email: "dvojrole@example.cz" },
      select: { id: true },
    }),
    ownerPrisma.user.findUnique({
      where: { email: "owner@pepa.example.cz" },
      select: { id: true },
    }),
  ]);

  if (!multiTenant || !owner) {
    throw new Error("Run the database seed before integration tests.");
  }

  multiTenantUserId = multiTenant.id;
  ownerUserId = owner.id;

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
  await Promise.all([ownerPrisma.$disconnect(), systemPrisma.$disconnect()]);
});

describe("membership_self_read policy", () => {
  it("lets a user read their own memberships across every tenant", async () => {
    const memberships = await withUserTransaction(multiTenantUserId, (tx) =>
      tx.membership.findMany({ select: { tenantId: true, userId: true } }),
    );

    expect(memberships).toHaveLength(2);
    expect(
      memberships.every(({ userId }) => userId === multiTenantUserId),
    ).toBe(true);
    expect(new Set(memberships.map(({ tenantId }) => tenantId))).toEqual(
      new Set([pepaId, brnoId]),
    );
  });

  it("does not expose another user's memberships", async () => {
    const memberships = await withUserTransaction(multiTenantUserId, (tx) =>
      tx.membership.findMany({ where: { userId: ownerUserId } }),
    );

    expect(memberships).toEqual([]);
  });

  // Security-critical: a caller that forgets to set app.user_id must see
  // nothing. current_setting(..., true) yields NULL and "userId" = NULL is
  // NULL, so the row is filtered rather than exposed. If this ever returns
  // rows, the policy has been rewritten with a permissive fallback.
  it("returns nothing when app.user_id is not set at all", async () => {
    const memberships = await systemPrisma.$transaction((tx) =>
      tx.membership.findMany(),
    );

    expect(memberships).toEqual([]);
  });

  it("returns nothing when app.user_id is set to an empty string", async () => {
    const memberships = await withUserTransaction("", (tx) =>
      tx.membership.findMany(),
    );

    expect(memberships).toEqual([]);
  });

  // The policy is FOR SELECT only, so it must not become a write channel:
  // writes are still governed by tenant_isolation's WITH CHECK, and
  // app.tenant_id is unset here.
  it("does not allow writes on the strength of app.user_id alone", async () => {
    const result = await withUserTransaction(multiTenantUserId, (tx) =>
      tx.membership.updateMany({
        where: { userId: multiTenantUserId },
        data: { lastActiveAt: new Date() },
      }),
    );

    expect(result.count).toBe(0);
  });
});

describe("seeded admin users", () => {
  it("seeds the roles Phase 6a needs in both tenants", async () => {
    const memberships = await ownerPrisma.membership.findMany({
      where: { tenantId: { in: [pepaId, brnoId] } },
      select: { tenantId: true, role: true, barberId: true },
    });

    const pepaMemberships = memberships.filter(
      ({ tenantId }) => tenantId === pepaId,
    );
    const brnoMemberships = memberships.filter(
      ({ tenantId }) => tenantId === brnoId,
    );

    expect(memberships).toHaveLength(8);
    expect(pepaMemberships).toHaveLength(6);
    expect(brnoMemberships).toHaveLength(2);

    expect(
      pepaMemberships.filter(({ role }) => role === "OWNER"),
    ).toHaveLength(1);
    expect(
      pepaMemberships.filter(({ role }) => role === "MANAGER"),
    ).toHaveLength(2);

    const pepaBarbers = pepaMemberships.filter(
      ({ role }) => role === "BARBER",
    );

    expect(pepaBarbers).toHaveLength(3);
    expect(pepaBarbers.filter(({ barberId }) => barberId !== null)).toHaveLength(
      2,
    );
    // PHASE-6A §3.2: the inconsistent BARBER-without-barberId fixture.
    expect(pepaBarbers.filter(({ barberId }) => barberId === null)).toHaveLength(
      1,
    );
  });
});
