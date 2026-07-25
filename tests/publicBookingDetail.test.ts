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
import { loadPublicBooking } from "@/server/public/bookingDetail";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

function context<T>(callback: () => Promise<T>) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    callback,
  );
}

beforeAll(async () => {
  fixture = await createBookingFixture("public-detail");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("public booking detail", () => {
  it("loads an ordinary appointment whose cancelReason is null", async () => {
    const created = await context(() =>
      createBooking(
        bookingInput(fixture, {
          clientEmail: undefined,
          startsAtIso: bookingAt("2026-05-20", "10:00").toISOString(),
        }),
        bookingOptions(),
      ),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await expect(
      context(() => loadPublicBooking(created.appointment.publicToken)),
    ).resolves.toMatchObject({
      id: created.appointment.id,
      clientEmail: null,
    });
  });

  it("hides a token belonging to a rescheduled source appointment", async () => {
    const appointment = await ownerPrisma.appointment.findFirstOrThrow({
      where: { tenantId: fixture.tenantId },
    });
    await ownerPrisma.appointment.update({
      where: { id: appointment.id },
      data: {
        status: "CANCELLED_BY_CLIENT",
        cancelReason: "RESCHEDULED",
      },
    });

    await expect(
      context(() => loadPublicBooking(appointment.publicToken)),
    ).resolves.toBeNull();
  });
});

