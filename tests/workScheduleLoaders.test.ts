import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import {
  bookingAt,
  createBookingFixture,
  deleteBookingFixture,
  ownerPrisma,
  type BookingFixture,
} from "./booking-fixtures";
import { resolveCachedWorkWindows } from "@/lib/availability/resolve";
import { loadTransactionWorkWindows } from "@/server/booking/validateRescheduleSlot";
import { withTenantTransaction } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;

const dateISO = "2026-04-27";
const weekday = 1;
const startsAt = bookingAt(dateISO);
const databaseDate = fromZonedTime(`${dateISO}T00:00:00`, "UTC");

type ScheduleCase = {
  name: string;
  hours: Array<{
    barber: "salon" | "barber";
    startMinute: number;
    endMinute: number;
  }>;
  exceptions: Array<{
    barber: "salon" | "barber";
    kind: "CLOSED" | "CUSTOM_HOURS";
    startMinute?: number;
    endMinute?: number;
  }>;
  expected: Array<{ startMinute: number; endMinute: number }>;
};

const cases: ScheduleCase[] = [
  {
    name: "salon working hours",
    hours: [{ barber: "salon", startMinute: 600, endMinute: 1_020 }],
    exceptions: [],
    expected: [{ startMinute: 600, endMinute: 1_020 }],
  },
  {
    name: "barber working hours over salon hours",
    hours: [
      { barber: "salon", startMinute: 600, endMinute: 1_020 },
      { barber: "barber", startMinute: 660, endMinute: 960 },
    ],
    exceptions: [],
    expected: [{ startMinute: 660, endMinute: 960 }],
  },
  {
    name: "salon custom hours over barber working hours",
    hours: [{ barber: "barber", startMinute: 660, endMinute: 960 }],
    exceptions: [
      {
        barber: "salon",
        kind: "CUSTOM_HOURS",
        startMinute: 720,
        endMinute: 900,
      },
    ],
    expected: [{ startMinute: 720, endMinute: 900 }],
  },
  {
    name: "barber closed over salon custom hours",
    hours: [],
    exceptions: [
      {
        barber: "salon",
        kind: "CUSTOM_HOURS",
        startMinute: 600,
        endMinute: 1_020,
      },
      { barber: "barber", kind: "CLOSED" },
    ],
    expected: [],
  },
  {
    name: "barber custom hours over salon closed",
    hours: [{ barber: "barber", startMinute: 660, endMinute: 960 }],
    exceptions: [
      { barber: "salon", kind: "CLOSED" },
      {
        barber: "barber",
        kind: "CUSTOM_HOURS",
        startMinute: 780,
        endMinute: 840,
      },
    ],
    expected: [{ startMinute: 780, endMinute: 840 }],
  },
];

beforeAll(async () => {
  fixture = await createBookingFixture("schedule-loaders");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("availability working-window loaders", () => {
  it.each(cases)(
    "uses the same priority result for $name",
    async ({ hours, exceptions, expected }) => {
      await ownerPrisma.workingHours.deleteMany({
        where: { tenantId: fixture.tenantId, weekday },
      });
      await ownerPrisma.scheduleException.deleteMany({
        where: { tenantId: fixture.tenantId, date: databaseDate },
      });
      await ownerPrisma.workingHours.createMany({
        data: hours.map((hoursRow) => ({
          tenantId: fixture.tenantId,
          barberId: hoursRow.barber === "barber" ? fixture.barberId : null,
          weekday,
          startMinute: hoursRow.startMinute,
          endMinute: hoursRow.endMinute,
        })),
      });
      await ownerPrisma.scheduleException.createMany({
        data: exceptions.map((exception) => ({
          tenantId: fixture.tenantId,
          barberId: exception.barber === "barber" ? fixture.barberId : null,
          date: databaseDate,
          kind: exception.kind,
          startMinute: exception.startMinute,
          endMinute: exception.endMinute,
        })),
      });

      const [workingHours, exceptionRows] = await Promise.all([
        ownerPrisma.workingHours.findMany({
          where: { tenantId: fixture.tenantId, weekday },
          select: {
            barberId: true,
            weekday: true,
            startMinute: true,
            endMinute: true,
          },
        }),
        ownerPrisma.scheduleException.findMany({
          where: { tenantId: fixture.tenantId, date: databaseDate },
          select: {
            barberId: true,
            date: true,
            kind: true,
            startMinute: true,
            endMinute: true,
          },
        }),
      ]);
      const cachedWindows = resolveCachedWorkWindows(
        dateISO,
        weekday,
        fixture.barberId,
        workingHours,
        exceptionRows.map((exception) => ({
          ...exception,
          dateISO: formatInTimeZone(exception.date, "UTC", "yyyy-MM-dd"),
        })),
      );
      const transactionWindows = await runWithTenantContext(
        { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
        () =>
          withTenantTransaction(async (transaction) => {
            const schedule = await loadTransactionWorkWindows(transaction, {
              tenantId: fixture.tenantId,
              barberId: fixture.barberId,
              startsAt,
            });
            return schedule.windows;
          }),
      );

      expect(cachedWindows).toEqual(expected);
      expect(transactionWindows).toEqual(expected);
      expect(transactionWindows).toEqual(cachedWindows);
    },
  );
});
