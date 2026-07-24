import { addHours } from "date-fns";
import { Prisma } from "@prisma/client";

import {
  type TenantTransactionClient,
  withTenantTransaction,
} from "@/server/db/prisma";

export type IdempotencyClaim =
  | { result: "CLAIMED" }
  | { result: "IN_PROGRESS" }
  | { result: "ALREADY_DONE"; appointmentId: string };

export async function claimIdempotency(
  tenantId: string,
  key: string,
  now: Date,
): Promise<IdempotencyClaim> {
  try {
    await withTenantTransaction((transaction) =>
      transaction.idempotencyRecord.create({
        data: {
          tenantId,
          key,
          expiresAt: addHours(now, 24),
        },
      }),
    );
    return { result: "CLAIMED" };
  } catch (error) {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== "P2002"
    ) {
      throw error;
    }
  }

  const record = await withTenantTransaction((transaction) =>
    transaction.idempotencyRecord.findUniqueOrThrow({
      where: { tenantId_key: { tenantId, key } },
    }),
  );

  if (record.status === "COMPLETED" && record.appointmentId) {
    return {
      result: "ALREADY_DONE",
      appointmentId: record.appointmentId,
    };
  }

  return { result: "IN_PROGRESS" };
}

export async function completeIdempotency(
  transaction: TenantTransactionClient,
  tenantId: string,
  key: string,
  appointmentId: string,
): Promise<void> {
  await transaction.idempotencyRecord.update({
    where: { tenantId_key: { tenantId, key } },
    data: {
      status: "COMPLETED",
      appointmentId,
    },
  });
}

export async function releaseIdempotency(
  tenantId: string,
  key: string,
): Promise<void> {
  await withTenantTransaction((transaction) =>
    transaction.idempotencyRecord.deleteMany({
      where: {
        tenantId,
        key,
        status: "IN_PROGRESS",
      },
    }),
  );
}

export async function purgeExpiredIdempotencyRecords(
  now: Date,
): Promise<number> {
  return withTenantTransaction(async (transaction) => {
    const result = await transaction.idempotencyRecord.deleteMany({
      where: { expiresAt: { lt: now } },
    });
    return result.count;
  });
}
