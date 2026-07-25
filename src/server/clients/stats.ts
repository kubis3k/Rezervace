import { withTenantTransaction } from "@/server/db/prisma";

/**
 * Derived per-client history for the admin calendar side panel (PHASE-6A §5.2).
 *
 * `Client` deliberately has no `visitCount` / `noShowCount` / `lastVisitAt`
 * columns — see HANDOFF §5.4/28c. Everything here is computed from
 * `Appointment` so there is exactly one source of truth. Backed by the
 * `[tenantId, clientId, status]` index.
 */
export type ClientStats = {
  /** Appointments the client actually sat through. */
  visitCount: number;
  noShowCount: number;
  /** Start of the most recent completed visit, or null if there is none. */
  lastVisitAt: Date | null;
};

const EMPTY_STATS: ClientStats = {
  visitCount: 0,
  noShowCount: 0,
  lastVisitAt: null,
};

export function emptyClientStats(): ClientStats {
  return { ...EMPTY_STATS };
}

/**
 * Batch variant. Use this from the calendar and the Today list — one query for
 * the whole screen instead of one per appointment.
 *
 * Clients with no history are present in the returned map with zeroed stats, so
 * callers never have to distinguish "no rows" from "not looked up".
 */
export async function getClientStatsBatch(
  clientIds: readonly string[],
): Promise<Map<string, ClientStats>> {
  const stats = new Map<string, ClientStats>();
  const uniqueIds = [...new Set(clientIds)];

  for (const clientId of uniqueIds) {
    stats.set(clientId, emptyClientStats());
  }

  if (uniqueIds.length === 0) {
    return stats;
  }

  // Tenant scoping comes from the Prisma extension (groupBy is a read
  // operation, so `where` gets a tenantId) plus RLS underneath it.
  const grouped = await withTenantTransaction((transaction) =>
    transaction.appointment.groupBy({
      by: ["clientId", "status"],
      where: {
        clientId: { in: uniqueIds },
        status: { in: ["COMPLETED", "NO_SHOW"] },
      },
      _count: { _all: true },
      _max: { startsAt: true },
    }),
  );

  for (const row of grouped) {
    const current = stats.get(row.clientId) ?? emptyClientStats();
    const count = row._count._all;

    if (row.status === "COMPLETED") {
      current.visitCount = count;
      current.lastVisitAt = row._max.startsAt ?? null;
    } else {
      current.noShowCount = count;
    }

    stats.set(row.clientId, current);
  }

  return stats;
}

export async function getClientStats(clientId: string): Promise<ClientStats> {
  const stats = await getClientStatsBatch([clientId]);

  return stats.get(clientId) ?? emptyClientStats();
}
