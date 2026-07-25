-- Drop the denormalized client counters.
--
-- Nothing ever wrote to these three columns, so they were permanently 0/NULL
-- while reading like real data. Phase 6a needs genuine per-client history for
-- the calendar side panel, and the fix is to derive it rather than to start
-- maintaining a counter: an unmaintained counter drifts, and an unused one is
-- an invitation for a later phase to begin writing to it, at which point there
-- are two sources of truth. This project has already paid for that once (the
-- duplicated working-hours priority cascade, ~100 lines removed in a refactor).
--
-- Derived stats now come from src/server/clients/stats.ts. HANDOFF §5.4/28c.
ALTER TABLE "Client" DROP COLUMN "visitCount";
ALTER TABLE "Client" DROP COLUMN "noShowCount";
ALTER TABLE "Client" DROP COLUMN "lastVisitAt";

-- Supports the per-client groupBy that replaced them. Leads with tenantId so it
-- stays aligned with the tenant-scoped access pattern enforced by RLS and the
-- Prisma tenant extension.
CREATE INDEX "Appointment_tenantId_clientId_status_idx"
  ON "Appointment" ("tenantId", "clientId", status);
