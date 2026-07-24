import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  bookingAt,
  bookingInput,
  bookingOptions,
  createBookingFixture,
  deleteBookingFixture,
  ownerPrisma,
  type BookingFixture,
} from "./booking-fixtures";
import { resolveAvailability } from "@/lib/availability/resolve";
import { cancelBooking } from "@/server/booking/cancelBooking";
import { createBooking } from "@/server/booking/createBooking";
import { rescheduleBooking } from "@/server/booking/rescheduleBooking";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;
let phoneCounter = 100;

function context<T>(callback: () => Promise<T>) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    callback,
  );
}

async function createAt(date: string, time: string) {
  phoneCounter += 1;
  const result = await context(() =>
    createBooking(
      bookingInput(fixture, {
        startsAtIso: bookingAt(date, time).toISOString(),
        clientPhone: `+42077788${String(phoneCounter).padStart(4, "0")}`,
      }),
      bookingOptions(),
    ),
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Fixture booking failed.");
  if (!result.appointment.publicToken) {
    throw new Error("Email fixture must expose its public token.");
  }
  return {
    ...result.appointment,
    publicToken: result.appointment.publicToken,
  };
}

beforeAll(async () => {
  fixture = await createBookingFixture("cancel-reschedule");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("cancelBooking and rescheduleBooking", () => {
  it("releases a cancelled slot and calls onSlotFreed", async () => {
    const appointment = await createAt("2026-04-29", "10:00");
    const hook = vi.fn(async () => undefined);
    const cancelled = await context(() =>
      cancelBooking(
        { publicToken: appointment.publicToken },
        {
          now: bookingAt("2026-04-28", "10:00"),
          actor: "CLIENT",
          onSlotFreed: hook,
        },
      ),
    );
    const availability = await context(() =>
      resolveAvailability({
        tenantId: fixture.tenantId,
        serviceId: fixture.serviceId,
        barberIds: [fixture.barberId],
        fromDate: "2026-04-29",
        toDate: "2026-04-29",
        now: bookingAt("2026-04-28", "10:00"),
      }),
    );

    expect(cancelled.ok).toBe(true);
    expect(
      availability.days["2026-04-29"]?.some(
        ({ startsAt }) =>
          startsAt.getTime() === bookingAt("2026-04-29", "10:00").getTime(),
      ),
    ).toBe(true);
    expect(hook).toHaveBeenCalledOnce();
  });

  it("enforces the client deadline but lets staff cancel", async () => {
    const appointment = await createAt("2026-04-30", "10:00");
    const lateNow = bookingAt("2026-04-30", "07:00");
    const clientResult = await context(() =>
      cancelBooking(
        { publicToken: appointment.publicToken },
        { now: lateNow, actor: "CLIENT" },
      ),
    );
    const staffResult = await context(() =>
      cancelBooking(
        { appointmentId: appointment.id },
        { now: lateNow, actor: "STAFF" },
      ),
    );

    expect(clientResult).toMatchObject({
      ok: false,
      code: "CANCEL_DEADLINE_PASSED",
    });
    expect(staffResult.ok).toBe(true);
  });

  it("moves by 15 minutes with update before insert", async () => {
    const original = await createAt("2026-05-01", "10:00");
    const hook = vi.fn(async () => undefined);
    const result = await context(() =>
      rescheduleBooking(
        original.publicToken,
        fixture.barberId,
        bookingAt("2026-05-01", "10:15"),
        {
          now: bookingAt("2026-04-30", "10:00"),
          actor: "CLIENT",
          onSlotFreed: hook,
        },
      ),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.appointment.clientId).toBe(original.clientId);
    expect(result.appointment.rescheduledFromId).toBe(original.id);
    expect(result.appointment.publicToken).not.toBe(original.publicToken);
    expect(hook).toHaveBeenCalledOnce();

    const old = await ownerPrisma.appointment.findUniqueOrThrow({
      where: { id: original.id },
    });
    expect(old.status).toBe("CANCELLED_BY_CLIENT");
    const oldTokenResult = await context(() =>
      cancelBooking(
        { publicToken: original.publicToken },
        {
          now: bookingAt("2026-04-30", "10:00"),
          actor: "CLIENT",
        },
      ),
    );
    expect(oldTokenResult.ok).toBe(false);
  });

  it("rolls back the original when the new slot is occupied", async () => {
    const original = await createAt("2026-05-02", "10:00");
    await createAt("2026-05-02", "14:00");
    const result = await context(() =>
      rescheduleBooking(
        original.publicToken,
        fixture.barberId,
        bookingAt("2026-05-02", "14:00"),
        {
          now: bookingAt("2026-05-01", "10:00"),
          actor: "CLIENT",
        },
      ),
    );

    expect(result).toMatchObject({ ok: false, code: "SLOT_TAKEN" });
    expect(
      await ownerPrisma.appointment.findUniqueOrThrow({
        where: { id: original.id },
        select: { status: true },
      }),
    ).toEqual({ status: "CONFIRMED" });
  });

  it("does not expose a public token across tenants", async () => {
    const appointment = await createAt("2026-05-03", "10:00");
    const other = await createBookingFixture("cancel-isolation");

    try {
      const result = await runWithTenantContext(
        { tenantId: other.tenantId, tenantSlug: other.tenantSlug },
        () =>
          cancelBooking(
            { publicToken: appointment.publicToken },
            {
              now: bookingAt("2026-05-02", "10:00"),
              actor: "CLIENT",
            },
          ),
      );
      expect(result).toMatchObject({ ok: false, code: "NOT_FOUND" });
    } finally {
      await deleteBookingFixture(other);
    }
  });
});
