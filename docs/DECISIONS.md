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
