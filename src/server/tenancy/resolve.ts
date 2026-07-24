import type { Tenant } from "@prisma/client";

import { systemPrisma } from "@/server/db/prisma";

export type TenantLookup =
  | { kind: "slug"; value: string }
  | { kind: "customDomain"; value: string };

export async function resolveActiveTenant(
  lookup: TenantLookup,
): Promise<Tenant | null> {
  const tenant = await systemPrisma.tenant.findFirst({
    where:
      lookup.kind === "slug"
        ? { slug: lookup.value }
        : { customDomain: lookup.value },
  });

  if (!tenant || tenant.status === "SUSPENDED") {
    return null;
  }

  return tenant;
}
