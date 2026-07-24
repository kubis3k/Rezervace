# Decisions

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

Every `computeSlots` call receives a required `gridOrigin`: the UTC instant of
midnight for that specific tenant-local day. The resolver recomputes it per day.
In development it asserts and warns when working hours begin before 04:00 local,
where an overnight DST transition may violate UTC grid arithmetic assumptions.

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

## 2026-07-24 — Single-query service assignment load

Prisma 6 emitted three SQL statements for the specified nested `include` without
the preview `relationJoins` feature. To keep the real SQL budget at five SELECTs
without changing the Prisma schema or enabling a preview feature, the resolver
uses one parameterized, tenant-filtered Prisma `$queryRaw` join for Service,
ServiceBarber, and active Barber rows. PostgreSQL RLS remains enforced.
