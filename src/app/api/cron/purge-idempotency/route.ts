import { NextResponse } from "next/server";

import { purgeExpiredIdempotencyRecords } from "@/server/booking/idempotency";
import { isAuthorizedCronRequest } from "@/server/cron/authorize";
import { systemPrisma } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

async function purge(request: Request): Promise<NextResponse> {
  if (!isAuthorizedCronRequest(request)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const tenants = await systemPrisma.tenant.findMany({
    select: { id: true, slug: true },
  });
  const now = new Date();
  let deleted = 0;

  for (const tenant of tenants) {
    deleted += await runWithTenantContext(
      { tenantId: tenant.id, tenantSlug: tenant.slug },
      () => purgeExpiredIdempotencyRecords(now),
    );
  }

  // This job only deletes IdempotencyRecord rows, which never affect availability.
  // Therefore no availability-cache invalidation is required (accepted <=30 s rule).
  return NextResponse.json({ deleted });
}

// Vercel invokes configured crons with GET; POST is retained for explicit/manual runs.
export const GET = purge;
export const POST = purge;
