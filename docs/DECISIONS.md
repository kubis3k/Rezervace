# CANONICAL

Version: 2026-07-25.3

# Decisions

## 2026-07-25 — Neon dev branch instead of local Docker

Development and tests run against a Neon branch, not the local Docker Postgres.
Production will run on Neon too, so the test database is the same engine version,
the RLS roles are configured the same way (owner role for migrations, non-owner
without `BYPASSRLS` for the application, per HANDOFF §5.1/5), and a layer that
breaks independently of the code is removed. `compose.yaml` and the `db:up` /
`db:down` scripts stay in the repo for offline work but are no longer the
supported path.

Consequence: `vitest.config.ts` no longer hardcodes localhost connection
strings. `DATABASE_URL` and `MIGRATION_DATABASE_URL` must come from the
environment, and the suite fails loudly when they are absent instead of quietly
connecting to a database that is not the one production uses.

## 2026-07-25 — Reschedule preserves the original commercial snapshot

`rescheduleBooking` carries `priceCzk`, `durationMinutes` and
`serviceNameSnapshot` over from the original appointment and never re-reads them
from the catalogue. Earlier guidance said to take the current snapshot; that was
wrong. Moving an appointment by fifteen minutes the day after a price rise would
silently raise the price the client had agreed to, and drag & drop in the admin
calendar goes through this same function, so the repricing would have been an
invisible side effect of a UI gesture.

A reschedule moves an existing agreement in time; it does not renegotiate it.
When the salon wants different terms it cancels and creates a new booking, which
is an explicit act. Regression test in PHASE-3 §8.5: raise a service price
between booking and reschedule, then assert the replacement row kept the old
price and duration.

Buffer minutes are still read from the current service, because the buffer is an
operational setting of the salon rather than part of the client's agreement.

## 2026-07-25 — Staff are exempt from the booking window on reschedule

`rescheduleBooking` skips `LEAD_TIME_VIOLATION` and `HORIZON_VIOLATION` when the
actor is `STAFF`, extending the `createBooking` exemptions of PHASE-6A §7.3 to
reschedule. Lead time and horizon are limits on the public web flow, not on the
salon: "can I come in twenty minutes?" is a legitimate phone call, and a barber
dragging a block in the calendar hit the same wall.

Availability, the EXCLUDE constraint, `CLIENT_BLOCKED` and idempotency are never
skipped. Branching on `actor` is safe because it is always supplied server-side —
the public reschedule route hardcodes `actor: "CLIENT"` and never reads it from
the request body.

## 2026-07-25 — Eleven allowed status transitions

The state machine has 11 permitted `from/to/actor` triples across 9 table rows.
`CONFIRMED → COMPLETED` (STAFF) was missing: a barber finishes the cut and wants
"Hotovo" without having tapped "Přišel" first. Requiring the intermediate step
means it gets skipped in practice, appointments stay in `CONFIRMED` forever, and
the no-show suggestion cron then accumulates proposals for clients who did in
fact turn up.

Terminal states still have no outgoing transition, for any actor.

## 2026-07-25 — No denormalized client counters

`Client.visitCount`, `Client.noShowCount` and `Client.lastVisitAt` are removed.
Nothing ever wrote to them, so they read like data while being permanently zero —
the admin calendar side panel would have shown every client as a first-time
visitor.

Derived stats are computed from `Appointment` with a `groupBy` in
`src/server/clients/stats.ts`, backed by a new `[tenantId, clientId, status]`
index. Visits are `COMPLETED` appointments and `lastVisitAt` is the latest such
start. The columns were dropped rather than backfilled because an unmaintained
counter drifts and an unused one invites a later phase to start writing to it,
producing two sources of truth. This project has already paid for that once, with
the duplicated working-hours priority cascade.

## 2026-07-25 — Membership self-read RLS policy

Sign-in has to answer "which tenants does this user belong to?" before any
tenant is known, so `app.tenant_id` is necessarily unset at that point and the
existing `tenant_isolation` policy on `Membership` matches no rows. The Prisma
tenant-scope extension cannot help either, because it injects a `tenantId`
filter — precisely what this lookup must not do. Without a change, the tenant
switcher and in fact login itself are unimplementable.

Migration `add_membership_last_active` therefore adds a second permissive
policy, `membership_self_read`, as `FOR SELECT USING ("userId" =
current_setting('app.user_id', true))`, alongside the untouched
`tenant_isolation`. Permissive policies are OR-ed per command, so tenant-scoped
reads keep behaving exactly as before and this one only ever adds the caller's
own rows.

This is knowingly the one read in the system where RLS is the sole isolation
layer instead of the second of two (HANDOFF §5.1/1), which is why the grant is
kept as narrow as possible: SELECT only, own rows only. Writes remain governed
by `tenant_isolation`'s `WITH CHECK`. Access goes exclusively through
`withUserTransaction()`, which uses the unextended client and sets the setting
transaction-locally via `set_config(..., true)`.

An absent `app.user_id` yields NULL from `current_setting(..., true)`, and
`"userId" = NULL` is NULL, so a caller who forgets to set it sees zero rows
rather than every row. That failure mode, the empty-string variant, and the
SELECT-only restriction are asserted in `tests/adminSession.test.ts` and must
stay asserted — this policy is the reason cross-tenant membership reads are
safe.

The `Membership.lastActiveAt` column added by the same migration is only an
ordering hint for the switcher (PHASE-6A §2.3).

## 2026-07-24 — Nullable client phone after anonymization

`Client.phoneE164` is nullable so GDPR anonymization can remove the phone number
without deleting historical appointments. New and active clients must still have
a normalized E.164 phone number; that invariant will be enforced at the server
boundary.

## 2026-07-24 — PostgreSQL application role

The local and documented runtime role is named `booking_app`. It is not a table
owner, has no `BYPASSRLS`, and receives only data-manipulation grants. Migrations
use a separate owner connection through `MIGRATION_DATABASE_URL`.

## 2026-07-24 — Timezone library

The project uses `date-fns-tz` together with `date-fns`. All conversions between
tenant-local wall time and UTC instants must go through this library.

## 2026-07-24 — Availability grid origin

Every `computeSlots` call receives a required `gridOrigin`. It is a virtual
tenant-local midnight anchored to the UTC offset active at opening time:
`workIntervals[0].start - openLocalMinutes`. The resolver recomputes it for each
barber and day. This keeps every granularity aligned to local wall-clock time
when a DST transition occurs before opening.

The remaining invariant is that a DST transition must not occur inside working
hours. In development, the resolver compares the timezone offset at both ends
of every working interval and emits an assertion plus a warning when they
differ, but it does not fail the request. Splitting an interval at the
transition is intentionally not implemented.

## 2026-07-24 — Buffer overflow in v1

`allowBufferOverflow` remains an engine input for completeness and tests, but
`resolveAvailability` always passes `false`. It is not a tenant setting in v1,
so the Prisma schema remains unchanged.

## 2026-07-24 — Availability cache and current time

The 30-second cache stores only bulk database inputs keyed by tenant, service,
barbers, and effective date range. The injected `now` is never cached or used as
a cache key; lead-time and horizon filtering run after the cached read. Candidate
starts are aligned upward to the grid by `computeSlots`, which is equivalent to
rounding the effective earliest start without returning stale computed slots.

## 2026-07-24 — Prisma queries in the availability resolver

`resolveAvailability` uses ordinary tenant-scoped Prisma queries and nested
`include` statements. Raw SQL and the preview `relationJoins` feature are
forbidden in this resolver. The accepted budget is at most ten data `SELECT`
statements; transaction control and `SET LOCAL` statements are excluded.
RLS is additionally tested through a direct SQL read as a defense-in-depth
check for future code that might bypass this rule.

## 2026-07-24 — Booking notifications without email

All three v1 email notification records are created even when a client omits
their email address. Such records use `SKIPPED`, a null recipient, and
`NO_RECIPIENT`, so support can distinguish an intentional skip from a missing
job. The booking response always contains the public token, including when the
client has no email. The Phase 4 confirmation screen must therefore offer a
copyable management link and clearly explain that the client must save it
because no email copy will arrive.

## 2026-07-24 — Concurrent exclusion deadlocks

PostgreSQL can report `40P01` when two perfectly simultaneous GiST exclusion
checks wait on each other, even though one row can ultimately win. `40P01` is
not mapped to `SLOT_TAKEN`. The booking write transaction receives exactly one
retry after a random 20â€“50 ms delay; the already-held idempotency claim is not
claimed again. A second deadlock is logged with full booking context and
propagated as a generic server failure. Occurrences are counted because a
recurring deadlock indicates inconsistent operation ordering. Client
find/create must precede appointment insert in every booking creation path.

## 2026-07-24 â€” One working-schedule priority function

The availability resolver and the transactional reschedule validator may have
separate database loaders, but both must call the same pure working-window
priority function. The mandatory order is barber exception, salon exception,
barber working hours, salon working hours, then closed. Returned windows are
explicitly sorted by local start minute. Loader parity is covered against the
same database state for all five priority outcomes.

## 2026-07-24 â€” Availability invalidation safety window

The 30-second availability cache TTL is an intentional safety net for writes
outside a request invalidation context. It must not exceed 60 seconds without a
new review. Any future cron that writes an availability-affecting model must
explicitly accept up to one TTL of staleness in a code comment; v1 has no such
cron.

## 2026-07-24 â€” Booking transaction optimization threshold

The three initial notification rows are inserted in one `createMany`. Further
transaction-query optimization is deferred until booking transaction p95
exceeds 50 ms or the transaction performs more than 30 data queries. The
important contention risk is transaction duration while the exclusion
constraint is held, not the raw query count in isolation.

## 2026-07-25 — Public wizard URL state

The public wizard persists only the selected barber, service, local calendar
date, and local display time in the URL. Its idempotency key is generated once
per mounted wizard in memory and is never written to the URL, browser storage,
or a cookie. Step changes use history replacement, so the browser Back action
does not replay every intermediate selection.

## 2026-07-25 — Public rate limiting

Public availability and booking routes use Upstash Redis when its REST
credentials are configured. The in-memory limiter is development-only and logs
a loud warning; it is not a production fallback because separate serverless
instances do not share its counters.

## 2026-07-25 — Server-only management QR

The no-email confirmation renders its management QR as SVG with `qrcode` in a
server component. The booking token is never sent to an external QR service,
and the QR package is absent from client chunks. Only copying the already
rendered URL and adding an email require a small client component.

## 2026-07-25 — Public slot-conflict presentation

The booking core distinguishes `SLOT_INVALID` found during its pre-write
availability revalidation from `SLOT_TAKEN` raised by an exclusion-constraint
write race. Both responses can carry the same three alternatives. The public
wizard intentionally presents both as the same recoverable slot-conflict flow;
it must not discard alternatives merely because the competing booking
committed before the request reached the write transaction.

## 2026-07-25 — Database and deployment region

The production database must run in the same provider region as the application
deployment. Cross-region database latency is a system-wide tax on every tenant
lookup, availability load, and booking transaction; it cannot be repaired in
the client with caching. The region pairing is a deployment checklist item and
will be verified again with Vercel Speed Insights in Phase 8.

## 2026-07-25 — Phase 3 idempotency purge completion

The Phase 3 `purgeExpiredIdempotencyRecords` function already had tested deletion
semantics, but no scheduler invoked it. Phase 5 adds the authenticated, daily
`/api/cron/purge-idempotency` trigger without changing the function itself. It
runs once per tenant under the normal RLS context and deletes only
`IdempotencyRecord` rows, so availability-cache invalidation is not applicable.

## 2026-07-25 — Shared transactional sender identity

All v1 transactional email uses one verified application domain in the form
`"Tenant name" <rezervace@EMAIL_FROM_DOMAIN>`. The tenant address is used only
as `Reply-To`; a tenant never controls the `From` domain. SPF, DKIM and DMARC
therefore need to be configured once for the application domain, and DMARC
alignment is preserved because the visible From address belongs to that domain.

## 2026-07-25 — Resend idempotency and retry policy

The Resend Node SDK receives the key as
`resend.emails.send(payload, { idempotencyKey })`, which sends the HTTP
`Idempotency-Key` header. Resend keeps a key for 24 hours, with a 256-character
maximum, and returns the original result only for the same request payload.
`NotificationLog.id` is a UUID-sized, immutable key and is reused during stale
`SENDING` recovery. This was verified in the Resend documentation on 2026-07-25.

Transient delivery failures retry after 1, 5 and 25 minutes with +/-20% jitter;
an explicit provider `Retry-After` takes precedence. Permanent failures are not
retried, protecting the shared sender reputation.
