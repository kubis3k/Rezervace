import type { ActorType, Prisma } from "@prisma/client";

import type { TenantTransactionClient } from "@/server/db/prisma";

export type AuditEntry = {
  tenantId: string;
  actorType: ActorType;
  actorId?: string;
  action: string;
  entity: string;
  entityId: string;
  diff?: Prisma.InputJsonValue;
  ipHash?: string;
};

export async function writeAuditLog(
  transaction: TenantTransactionClient,
  entry: AuditEntry,
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      tenantId: entry.tenantId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      diff: entry.diff,
      ipHash: entry.ipHash,
    },
  });
}
