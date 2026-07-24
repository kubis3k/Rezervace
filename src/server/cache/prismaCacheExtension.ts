import { Prisma } from "@prisma/client";

import { enqueueInvalidation } from "./invalidation";
import { requireTenantContext } from "@/server/tenancy/context";

const watchedModels = new Set<Prisma.ModelName>([
  "Appointment",
  "WorkingHours",
  "ScheduleException",
  "Service",
  "ServiceBarber",
  "Barber",
]);

const writeOperations = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findBarberId(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const ids = new Set(value.map(findBarberId).filter(Boolean));
    return ids.size === 1 ? [...ids][0] : undefined;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  if (typeof value.barberId === "string") {
    return value.barberId;
  }

  return (
    findBarberId(value.data) ??
    findBarberId(value.where) ??
    findBarberId(value.create)
  );
}

export const prismaCacheExtension = Prisma.defineExtension({
  name: "availability-cache-invalidation",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const result = await query(args);

        if (
          model &&
          watchedModels.has(model) &&
          writeOperations.has(operation)
        ) {
          const { tenantId } = requireTenantContext();
          enqueueInvalidation(
            tenantId,
            findBarberId(args) ?? findBarberId(result),
          );
        }

        return result;
      },
    },
  },
});
