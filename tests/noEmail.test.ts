import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  BOOKING_NOW,
  bookingAt,
  bookingInput,
  bookingOptions,
  createBookingFixture,
  deleteBookingFixture,
  ownerPrisma,
  type BookingFixture,
} from "./booking-fixtures";
import { cancelBooking } from "@/server/booking/cancelBooking";
import { createBooking } from "@/server/booking/createBooking";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

function run(input: unknown) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    () => createBooking(input, bookingOptions()),
  );
}

beforeAll(async () => {
  fixture = await createBookingFixture("no-email");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("booking notifications without email", () => {
  it("creates three explicit SKIPPED rows without a recipient", async () => {
    const input = bookingInput(fixture, {
      clientEmail: undefined,
      startsAtIso: bookingAt("2026-04-24").toISOString(),
    });
    const result = await run(input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.appointment.publicToken).toHaveLength(32);

    const logs = await ownerPrisma.notificationLog.findMany({
      where: { appointmentId: result.appointment.id },
      orderBy: { template: "asc" },
    });
    expect(logs).toHaveLength(3);
    expect(logs.every(({ status }) => status === "SKIPPED")).toBe(true);
    expect(logs.every(({ recipient }) => recipient === null)).toBe(true);
    expect(
      logs.every(({ errorMessage }) => errorMessage === "NO_RECIPIENT"),
    ).toBe(true);

    const cancelled = await runWithTenantContext(
      { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
      () =>
        cancelBooking(
          { publicToken: result.appointment.publicToken },
          {
            now: BOOKING_NOW,
            actor: "CLIENT",
            onSlotFreed: async () => undefined,
          },
        ),
    );

    expect(cancelled).toMatchObject({
      ok: true,
      appointment: {
        id: result.appointment.id,
        status: "CANCELLED_BY_CLIENT",
      },
    });
  });

  it("creates three QUEUED rows with an email recipient", async () => {
    const result = await run(
      bookingInput(fixture, {
        clientEmail: "email@example.cz",
        clientPhone: "+420777555444",
        startsAtIso: bookingAt("2026-04-25").toISOString(),
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.appointment.publicToken).toHaveLength(32);

    const logs = await ownerPrisma.notificationLog.findMany({
      where: { appointmentId: result.appointment.id },
    });
    expect(logs).toHaveLength(3);
    expect(logs.every(({ status }) => status === "QUEUED")).toBe(true);
    expect(
      logs.every(({ recipient }) => recipient === "email@example.cz"),
    ).toBe(true);
  });

  it("returns CONSENT_REQUIRED without writing an appointment", async () => {
    const before = await ownerPrisma.appointment.count({
      where: { tenantId: fixture.tenantId },
    });
    const result = await run(
      bookingInput(fixture, { consentAcknowledged: false }),
    );

    expect(result).toMatchObject({
      ok: false,
      code: "CONSENT_REQUIRED",
    });
    expect(
      await ownerPrisma.appointment.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).toBe(before);
  });

  it("returns sanitized field details for invalid input", async () => {
    const invalid = { ...bookingInput(fixture) } as Record<string, unknown>;
    delete invalid.serviceId;
    const result = await run(invalid);

    expect(result).toEqual({
      ok: false,
      code: "INVALID_INPUT",
      message: "Zkontrolujte zadané údaje.",
      fields: { serviceId: "Neplatná hodnota." },
    });
  });
});
