import { Prisma, PrismaClient } from "@prisma/client";

import {
  MissingTenantContextError,
  requireTenantContext,
} from "@/server/tenancy/context";
import {
  discardInvalidations,
  flushInvalidations,
  runWithInvalidationQueue,
} from "@/server/cache/invalidation";
import { prismaCacheExtension } from "@/server/cache/prismaCacheExtension";

const tenantScopedModels = new Set<Prisma.ModelName>([
  "Membership",
  "Barber",
  "Service",
  "ServiceBarber",
  "WorkingHours",
  "ScheduleException",
  "Client",
  "Appointment",
  "WaitlistEntry",
  "NotificationLog",
  "AuditLog",
  "IdempotencyRecord",
]);

const readOperations = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

const whereWriteOperations = new Set([
  "update",
  "updateMany",
  "delete",
  "deleteMany",
]);

const createOperations = new Set(["create", "createMany", "createManyAndReturn"]);

type MutableArgs = {
  where?: unknown;
  data?: unknown;
  create?: unknown;
  update?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function injectTenantWhere(where: unknown, tenantId: string) {
  const currentWhere = isRecord(where) ? where : {};
  const requestedTenantId = currentWhere.tenantId;

  if (requestedTenantId !== undefined && requestedTenantId !== tenantId) {
    throw new Error("Cross-tenant query was rejected.");
  }

  return { ...currentWhere, tenantId };
}

function injectTenantCreateData(data: unknown, tenantId: string): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => injectTenantCreateData(item, tenantId));
  }

  if (!isRecord(data)) {
    return data;
  }

  if (data.tenantId !== undefined && data.tenantId !== tenantId) {
    throw new Error("Cross-tenant create was rejected.");
  }

  return { ...data, tenantId };
}

function rejectTenantMutation(data: unknown, tenantId: string): void {
  if (!isRecord(data) || data.tenantId === undefined) {
    return;
  }

  if (data.tenantId !== tenantId) {
    throw new Error("Cross-tenant update was rejected.");
  }
}

const tenantScopeExtension = Prisma.defineExtension({
  name: "tenant-scope",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!model || !tenantScopedModels.has(model)) {
          return query(args);
        }

        const { tenantId } = requireTenantContext();
        const scopedArgs = args as MutableArgs;

        if (readOperations.has(operation)) {
          scopedArgs.where = injectTenantWhere(scopedArgs.where, tenantId);
        } else if (whereWriteOperations.has(operation)) {
          scopedArgs.where = injectTenantWhere(scopedArgs.where, tenantId);
          rejectTenantMutation(scopedArgs.data, tenantId);
        } else if (createOperations.has(operation)) {
          scopedArgs.data = injectTenantCreateData(scopedArgs.data, tenantId);
        } else if (operation === "upsert") {
          scopedArgs.where = injectTenantWhere(scopedArgs.where, tenantId);
          scopedArgs.create = injectTenantCreateData(scopedArgs.create, tenantId);
          rejectTenantMutation(scopedArgs.update, tenantId);
        }

        return query(args);
      },
    },
  },
});

function createSystemPrisma() {
  return new PrismaClient({
    log: [
      { emit: "event", level: "query" },
      { emit: "stdout", level: "error" },
    ],
  });
}

type SystemPrismaClient = ReturnType<typeof createSystemPrisma>;

const globalForPrisma = globalThis as unknown as {
  systemPrisma?: SystemPrismaClient;
};

export const systemPrisma =
  globalForPrisma.systemPrisma ?? createSystemPrisma();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.systemPrisma = systemPrisma;
}

export const tenantPrisma = systemPrisma
  .$extends(tenantScopeExtension)
  .$extends(prismaCacheExtension);

export type TenantTransactionClient = Omit<
  typeof tenantPrisma,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends"
>;

export async function withTenantTransaction<T>(
  callback: (transaction: TenantTransactionClient) => Promise<T>,
): Promise<T> {
  const { tenantId } = requireTenantContext();

  return runWithInvalidationQueue(async () => {
    try {
      const result = await tenantPrisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${tenantId}, true)
        `;

        return callback(transaction);
      });

      await flushInvalidations();
      return result;
    } catch (error) {
      discardInvalidations();
      throw error;
    }
  });
}

export type UserTransactionClient = Omit<
  typeof systemPrisma,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends"
>;

/**
 * Runs a callback with `app.user_id` set, so the `membership_self_read` RLS
 * policy can answer "which tenants does this user belong to?".
 *
 * Deliberately uses the UNEXTENDED client: the tenant-scope extension would
 * inject a `tenantId` filter, and at sign-in there is no tenant yet — that is
 * the whole reason this path exists. RLS stays fully in force (the app role has
 * no BYPASSRLS), so the self-read policy is the isolation boundary here.
 *
 * Use this ONLY for reading the caller's own memberships. Everything
 * tenant-scoped goes through withTenantTransaction.
 */
export async function withUserTransaction<T>(
  userId: string,
  callback: (transaction: UserTransactionClient) => Promise<T>,
): Promise<T> {
  return systemPrisma.$transaction(async (transaction) => {
    await transaction.$executeRaw`
      SELECT set_config('app.user_id', ${userId}, true)
    `;

    return callback(transaction);
  });
}

export { MissingTenantContextError };
