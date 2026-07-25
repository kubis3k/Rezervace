-- Ordering hint for the tenant switcher (PHASE-6A §2.3).
ALTER TABLE "Membership" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

-- Self-read policy for cross-tenant membership lookup.
--
-- Why this exists: sign-in has to answer "which tenants does this user belong
-- to?" BEFORE any tenant is known, so `app.tenant_id` is necessarily unset at
-- that moment and the existing `tenant_isolation` policy matches nothing. The
-- Prisma tenant-scope extension cannot help either — it injects a `tenantId`
-- filter, which is exactly what we must not do here.
--
-- This is therefore the one read in the system where RLS is the SOLE isolation
-- layer rather than the second of two (HANDOFF §5.1/1). That is why the guard
-- is narrow: SELECT only, and only rows whose `userId` equals the caller's own
-- id. It cannot widen a tenant-scoped read, because permissive policies are
-- OR-ed per command and this one adds only the caller's own rows.
--
-- `current_setting('app.user_id', true)` returns NULL when the setting is
-- absent, and `"userId" = NULL` evaluates to NULL, so a caller that forgets to
-- set it sees zero rows rather than everything. That failure mode is asserted
-- in tests/adminSession.test.ts and must stay asserted.
CREATE POLICY membership_self_read ON "Membership"
  FOR SELECT
  USING ("userId" = current_setting('app.user_id', true));
