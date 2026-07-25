import { headers } from "next/headers";
import type { Tenant } from "@prisma/client";

import { runWithTenantContext } from "@/server/tenancy/context";
import {
  resolveActiveTenant,
  type TenantLookup,
} from "@/server/tenancy/resolve";

export async function withPublicRequestTenant<T>(
  callback: (tenant: Tenant) => Promise<T> | T,
): Promise<T | null> {
  const requestHeaders = await headers();
  const slug = requestHeaders.get("x-tenant-slug");
  const customDomain = requestHeaders.get("x-tenant-domain");
  const lookup: TenantLookup | null = slug
    ? { kind: "slug", value: slug }
    : customDomain
      ? { kind: "customDomain", value: customDomain }
      : null;

  if (!lookup) return null;

  const tenant = await resolveActiveTenant(lookup);
  if (!tenant) return null;

  return runWithTenantContext(
    { tenantId: tenant.id, tenantSlug: tenant.slug },
    () => callback(tenant),
  );
}

