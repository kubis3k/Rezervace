import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, format } from "date-fns";
import { fromZonedTime } from "date-fns-tz";

import {
  bookingAt,
  createBookingFixture,
  deleteBookingFixture,
  ownerPrisma,
  type BookingFixture,
} from "./booking-fixtures";
import { findAlternatives } from "@/server/booking/alternatives";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

beforeAll(async () => {
  fixture = await createBookingFixture("alternatives");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("findAlternatives public contract", () => {
  it("returns three typed alternatives from another barber when needed", async () => {
    const desired = bookingAt("2026-05-20", "10:00");
    await ownerPrisma.scheduleException.createMany({
      data: Array.from({ length: 15 }, (_, index) => {
        const date = format(addDays(new Date("2026-05-13T00:00:00Z"), index), "yyyy-MM-dd");
        return {
          tenantId: fixture.tenantId,
          barberId: fixture.barberId,
          date: fromZonedTime(`${date}T00:00:00`, "UTC"),
          kind: "CLOSED" as const,
        };
      }),
    });

    const alternatives = await runWithTenantContext(
      { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
      () =>
        findAlternatives(
          fixture.tenantId,
          fixture.serviceId,
          fixture.barberId,
          desired,
          bookingAt("2026-05-10", "10:00"),
        ),
    );

    expect(alternatives).toHaveLength(3);
    expect(alternatives.every(({ isDifferentBarber }) => isDifferentBarber)).toBe(true);
    expect(alternatives.every(({ barberId }) => barberId === fixture.secondBarberId)).toBe(true);
  });
});

