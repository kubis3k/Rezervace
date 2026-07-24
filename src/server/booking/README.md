# Booking core

`createBooking` validates input and consent before touching tenant data. It
checks the tenant, IP limit, normalized phone, durable phone limit, and then
claims idempotency so invalid or abusive requests are rejected cheaply.

Service, barber, policy, and availability checks run before the write
transaction. The transaction starts with the tenant RLS context, preserves an
existing client name, inserts the appointment snapshots, audit record, three
notification records, and completes idempotency in that order.

The database exclusion constraint is the final concurrency authority.
Appointment writes automatically enqueue availability invalidation through a
Prisma extension. The transaction wrapper flushes tags only after commit and
discards them on rollback. Cancellation and rescheduling use the same wrapper;
rescheduling cancels the original before inserting its replacement.

Notifications are queued or explicitly skipped. This phase never sends them.
`onSlotFreed` is a no-op integration point for the Phase 7 waitlist.
