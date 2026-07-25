import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  bookingAt,
  bookingInput,
  bookingOptions,
  createBookingFixture,
  deleteBookingFixture,
  ownerPrisma,
  type BookingFixture,
} from "./booking-fixtures";
import { createBooking } from "@/server/booking/createBooking";
import { purgeExpiredIdempotencyRecords } from "@/server/booking/idempotency";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

function context<T>(callback: () => Promise<T>) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    callback,
  );
}

beforeAll(async () => {
  fixture = await createBookingFixture("idempotency");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("booking idempotency", () => {
  it("returns the same appointment for a sequential duplicate", async () => {
    const input = bookingInput(fixture, {
      startsAtIso: bookingAt("2026-04-26").toISOString(),
    });
    const first = await context(() =>
      createBooking(input, bookingOptions()),
    );
    const second = await context(() =>
      createBooking(input, bookingOptions()),
    );

    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
  });

  it("reports an in-progress parallel duplicate", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const input = bookingInput(fixture, {
      startsAtIso: bookingAt("2026-04-27").toISOString(),
    });
    const first = context(() =>
      createBooking(input, {
        ...bookingOptions(),
        beforeWrite: async () => {
          reached();
          await gate;
        },
      }),
    );
    await atGate;
    const second = await context(() =>
      createBooking(input, bookingOptions()),
    );
    release();
    const firstResult = await first;

    expect(firstResult.ok).toBe(true);
    expect(second).toMatchObject({
      ok: false,
      code: "BOOKING_IN_PROGRESS",
    });
  });

  it("releases a SLOT_TAKEN claim for a retry at another time", async () => {
    let arrivals = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const barrier = async () => {
      arrivals += 1;
      if (arrivals === 2) release();
      await gate;
    };
    const key = randomUUID();
    const desiredStart = bookingAt("2026-04-29", "10:00");
    const blocker = context(() =>
      createBooking(
        bookingInput(fixture, {
          startsAtIso: desiredStart.toISOString(),
          clientPhone: "+420777810001",
        }),
        { ...bookingOptions(), beforeWrite: barrier },
      ),
    );
    const losingAttempt = context(() =>
      createBooking(
        bookingInput(fixture, {
          idempotencyKey: key,
          startsAtIso: desiredStart.toISOString(),
          clientPhone: "+420777810002",
        }),
        {
          ...bookingOptions(),
          beforeWrite: async () => {
            await barrier();
            // Scaffolding, not the assertion: both attempts meet at the barrier
            // and this one then yields long enough for the blocker's INSERT to
            // commit, so the loser is guaranteed to be the one that hits the
            // EXCLUDE constraint. Against a remote database the blocker needs
            // several round trips to get there, and the original 75 ms was
            // shorter than that, which made the test flaky rather than wrong.
            // Raising it does not relax anything below — the loser must still
            // fail with SLOT_TAKEN, and the retry at 14:00 must still succeed,
            // which is what proves the claim was released (HANDOFF §5.4/22).
            await new Promise((resolve) => setTimeout(resolve, 750));
          },
        },
      ),
    );
    const [winner, loser] = await Promise.all([blocker, losingAttempt]);

    expect(winner.ok).toBe(true);
    expect(loser).toMatchObject({ ok: false, code: "SLOT_TAKEN" });

    const retry = await context(() =>
      createBooking(
        bookingInput(fixture, {
          idempotencyKey: key,
          startsAtIso: bookingAt("2026-04-29", "14:00").toISOString(),
          clientPhone: "+420777810002",
        }),
        bookingOptions(),
      ),
    );
    expect(retry.ok).toBe(true);
  });

  it("purges an expired claim", async () => {
    const key = randomUUID();
    await ownerPrisma.idempotencyRecord.create({
      data: {
        tenantId: fixture.tenantId,
        key,
        expiresAt: bookingAt("2026-04-19"),
      },
    });
    const purged = await context(() =>
      purgeExpiredIdempotencyRecords(bookingAt("2026-04-20")),
    );

    expect(purged).toBeGreaterThanOrEqual(1);
    expect(
      await ownerPrisma.idempotencyRecord.findUnique({
        where: {
          tenantId_key: { tenantId: fixture.tenantId, key },
        },
      }),
    ).toBeNull();
  });

  it("scopes the same key independently per tenant", async () => {
    const other = await createBookingFixture("idempotency-other");
    const key = randomUUID();

    try {
      const first = await context(() =>
        createBooking(
          bookingInput(fixture, {
            idempotencyKey: key,
            clientPhone: "+420777800001",
            startsAtIso: bookingAt("2026-04-28").toISOString(),
          }),
          bookingOptions(),
        ),
      );
      const second = await runWithTenantContext(
        { tenantId: other.tenantId, tenantSlug: other.tenantSlug },
        () =>
          createBooking(
            bookingInput(other, {
              idempotencyKey: key,
              clientPhone: "+420777800002",
              startsAtIso: bookingAt("2026-04-28").toISOString(),
            }),
            bookingOptions(),
          ),
      );

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
    } finally {
      await deleteBookingFixture(other);
    }
  });
});
