import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveActiveTenant } from "@/server/tenancy/resolve";

const ownerPrisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.MIGRATION_DATABASE_URL,
    },
  },
});

const suspendedSlug = "suspended-test";
const customDomain = "custom-domain.test";

beforeAll(async () => {
  await ownerPrisma.tenant.deleteMany({
    where: {
      slug: {
        in: [suspendedSlug, "custom-domain-test"],
      },
    },
  });

  await ownerPrisma.tenant.createMany({
    data: [
      {
        slug: suspendedSlug,
        name: "Suspended Test",
        status: "SUSPENDED",
      },
      {
        slug: "custom-domain-test",
        customDomain,
        name: "Custom Domain Test",
        status: "ACTIVE",
      },
    ],
  });
});

afterAll(async () => {
  await ownerPrisma.tenant.deleteMany({
    where: {
      slug: {
        in: [suspendedSlug, "custom-domain-test"],
      },
    },
  });
  await ownerPrisma.$disconnect();
});

describe("tenant resolution", () => {
  it("resolves an active tenant by slug", async () => {
    const tenant = await resolveActiveTenant({
      kind: "slug",
      value: "pepa",
    });

    expect(tenant?.slug).toBe("pepa");
  });

  it("resolves an active tenant by custom domain", async () => {
    const tenant = await resolveActiveTenant({
      kind: "customDomain",
      value: customDomain,
    });

    expect(tenant?.slug).toBe("custom-domain-test");
  });

  it("returns the same result for a suspended and unknown tenant", async () => {
    const [suspended, unknown] = await Promise.all([
      resolveActiveTenant({ kind: "slug", value: suspendedSlug }),
      resolveActiveTenant({ kind: "slug", value: "unknown-test" }),
    ]);

    expect(suspended).toBeNull();
    expect(unknown).toBeNull();
  });
});
