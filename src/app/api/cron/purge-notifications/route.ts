import { NextResponse } from "next/server";

import { isAuthorizedCronRequest } from "@/server/cron/authorize";
import { systemPrisma, withTenantTransaction } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

async function purge(request: Request): Promise<NextResponse> {
  if (!isAuthorizedCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1_000);
  let deleted = 0;
  const tenants = await systemPrisma.tenant.findMany({ select: { id: true, slug: true } });
  for (const tenant of tenants) {
    deleted += await runWithTenantContext({ tenantId: tenant.id, tenantSlug: tenant.slug }, () =>
      withTenantTransaction(async (transaction) => (await transaction.notificationLog.deleteMany({
        where: { createdAt: { lt: cutoff }, status: { in: ["SENT", "DELIVERED", "SKIPPED"] } },
      })).count),
    );
  }
  // This job only deletes notification history and cannot change availability.
  return NextResponse.json({ deleted });
}

export const GET = purge;
export const POST = purge;
