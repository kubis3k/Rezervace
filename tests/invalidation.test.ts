import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  bookingAt,
  bookingInput,
  bookingOptions,
  createBookingFixture,
  deleteBookingFixture,
  type BookingFixture,
} from "./booking-fixtures";
import { resolveAvailability } from "@/lib/availability/resolve";
import { cancelBooking } from "@/server/booking/cancelBooking";
import { createBooking } from "@/server/booking/createBooking";
import {
  enqueueInvalidation,
  flushInvalidations,
  setTagInvalidatorForTests,
} from "@/server/cache/invalidation";
import { withTenantTransaction } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

function context<T>(callback: () => Promise<T>) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    callback,
  );
}

beforeAll(async () => {
  fixture = await createBookingFixture("invalidation");
});

afterAll(async () => {
  setTagInvalidatorForTests();
  await deleteBookingFixture(fixture);
});

describe("centralized availability invalidation", () => {
  it("removes a created slot and restores it after cancellation", async () => {
    const dateISO = "2026-05-04";
    const startsAt = bookingAt(dateISO, "10:00");
    const before = await context(() =>
      resolveAvailability({
        tenantId: fixture.tenantId,
        serviceId: fixture.serviceId,
        barberIds: [fixture.barberId],
        fromDate: dateISO,
        toDate: dateISO,
        now: bookingAt("2026-05-03", "08:00"),
      }),
    );
    expect(
      before.days[dateISO]?.some(
        (slot) => slot.startsAt.getTime() === startsAt.getTime(),
      ),
    ).toBe(true);

    const created = await context(() =>
      createBooking(
        bookingInput(fixture, {
          startsAtIso: startsAt.toISOString(),
          clientPhone: "+420777700001",
        }),
        bookingOptions({ now: bookingAt("2026-05-03", "08:00") }),
      ),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    if (!created.appointment.publicToken) {
      throw new Error("Email fixture must expose its public token.");
    }
    const publicToken = created.appointment.publicToken;

    const occupied = await context(() =>
      resolveAvailability({
        tenantId: fixture.tenantId,
        serviceId: fixture.serviceId,
        barberIds: [fixture.barberId],
        fromDate: dateISO,
        toDate: dateISO,
        now: bookingAt("2026-05-03", "08:00"),
      }),
    );
    expect(
      occupied.days[dateISO]?.some(
        (slot) => slot.startsAt.getTime() === startsAt.getTime(),
      ),
    ).toBe(false);

    await context(() =>
      cancelBooking(
        { publicToken },
        {
          now: bookingAt("2026-05-03", "08:00"),
          actor: "CLIENT",
        },
      ),
    );
    const released = await context(() =>
      resolveAvailability({
        tenantId: fixture.tenantId,
        serviceId: fixture.serviceId,
        barberIds: [fixture.barberId],
        fromDate: dateISO,
        toDate: dateISO,
        now: bookingAt("2026-05-03", "08:00"),
      }),
    );
    expect(
      released.days[dateISO]?.some(
        (slot) => slot.startsAt.getTime() === startsAt.getTime(),
      ),
    ).toBe(true);
  });

  it("flushes writes only after a successful commit", async () => {
    const invalidator = vi.fn(async () => undefined);
    setTagInvalidatorForTests(invalidator);

    await expect(
      context(() =>
        withTenantTransaction(async (transaction) => {
          await transaction.workingHours.create({
            data: {
              tenantId: fixture.tenantId,
              barberId: fixture.barberId,
              weekday: 1,
              startMinute: 7 * 60,
              endMinute: 8 * 60,
            },
          });
          throw new Error("rollback");
        }),
      ),
    ).rejects.toThrow("rollback");
    expect(invalidator).not.toHaveBeenCalled();

    await context(() =>
      withTenantTransaction((transaction) =>
        transaction.workingHours.updateMany({
          where: { weekday: 1 },
          data: { endMinute: 17 * 60 },
        }),
      ),
    );
    expect(invalidator).toHaveBeenCalledWith(
      `availability:${fixture.tenantId}`,
    );
  });

  it("invalidates a known barber and the tenant", async () => {
    const invalidator = vi.fn(async () => undefined);
    setTagInvalidatorForTests(invalidator);

    await context(() =>
      withTenantTransaction((transaction) =>
        transaction.workingHours.updateMany({
          where: { barberId: fixture.barberId, weekday: 2 },
          data: { endMinute: 16 * 60 },
        }),
      ),
    );

    expect(invalidator).toHaveBeenCalledWith(
      `availability:${fixture.tenantId}`,
    );
    expect(invalidator).toHaveBeenCalledWith(
      `availability:${fixture.tenantId}:${fixture.barberId}`,
    );
  });

  it("does not throw outside an invalidation context", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);

    try {
      expect(() =>
        enqueueInvalidation(fixture.tenantId, fixture.barberId),
      ).not.toThrow();
      await expect(flushInvalidations()).resolves.toBeUndefined();
      expect(debug).toHaveBeenCalled();
    } finally {
      debug.mockRestore();
    }
  });
});
