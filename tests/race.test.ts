import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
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
import { runWithTenantContext } from "@/server/tenancy/context";

// Must be the application (non-owner) role, because this file exercises the
// EXCLUDE constraint through two independent connections. Read from the
// environment rather than hardcoded: the dev database is a Neon branch, not a
// local container (docs/DECISIONS.md).
const runtimeUrl = process.env.DATABASE_URL;

if (!runtimeUrl) {
  throw new Error("DATABASE_URL is required for the booking race tests.");
}

const clientA = new PrismaClient({ datasources: { db: { url: runtimeUrl } } });
const clientB = new PrismaClient({ datasources: { db: { url: runtimeUrl } } });
let fixture: BookingFixture;

function context<T>(callback: () => Promise<T>) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    callback,
  );
}

function twoPartyBarrier() {
  let arrivals = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  return async () => {
    arrivals += 1;
    if (arrivals === 2) release();
    await gate;
  };
}

beforeAll(async () => {
  fixture = await createBookingFixture("race");
  await Promise.all([clientA.$connect(), clientB.$connect()]);
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
  await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
});

describe("appointment race protection", () => {
  it("blocks a competing connection until the winner commits", async () => {
    const client = await ownerPrisma.client.create({
      data: {
        tenantId: fixture.tenantId,
        name: "Race raw",
        phoneE164: "+420776900001",
      },
    });
    const startsAt = bookingAt("2026-05-10", "09:00");
    const endsAt = bookingAt("2026-05-10", "09:45");
    let inserted!: () => void;
    const insertion = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    let allowCommit!: () => void;
    const commitGate = new Promise<void>((resolve) => {
      allowCommit = resolve;
    });

    const first = clientA.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${fixture.tenantId}, true)
        `;
        await transaction.$executeRaw`
          INSERT INTO "Appointment" (
            "id", "tenantId", "barberId", "serviceId", "clientId",
            "startsAt", "endsAt", "blockedUntil", "status", "source",
            "serviceNameSnapshot", "durationMinutes", "priceCzk",
            "publicToken", "createdAt", "updatedAt"
          ) VALUES (
            ${randomUUID()}, ${fixture.tenantId}, ${fixture.barberId},
            ${fixture.noBufferServiceId}, ${client.id}, ${startsAt}, ${endsAt},
            ${endsAt}, 'CONFIRMED', 'WEB', 'Race', 45, 400,
            ${randomUUID()}, NOW(), NOW()
          )
        `;
        inserted();
        await commitGate;
      },
      { timeout: 5_000 },
    );
    await insertion;

    let secondSettled = false;
    const second = clientB
      .$transaction(async (transaction) => {
        await transaction.$executeRaw`
          SELECT set_config('app.tenant_id', ${fixture.tenantId}, true)
        `;
        await transaction.$executeRaw`
          INSERT INTO "Appointment" (
            "id", "tenantId", "barberId", "serviceId", "clientId",
            "startsAt", "endsAt", "blockedUntil", "status", "source",
            "serviceNameSnapshot", "durationMinutes", "priceCzk",
            "publicToken", "createdAt", "updatedAt"
          ) VALUES (
            ${randomUUID()}, ${fixture.tenantId}, ${fixture.barberId},
            ${fixture.noBufferServiceId}, ${client.id}, ${startsAt}, ${endsAt},
            ${endsAt}, 'CONFIRMED', 'WEB', 'Race', 45, 400,
            ${randomUUID()}, NOW(), NOW()
          )
        `;
      })
      .then(() => ({ ok: true as const }))
      .catch((error: unknown) => ({ ok: false as const, error }))
      .finally(() => {
        secondSettled = true;
      });

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(secondSettled).toBe(false);
    allowCommit();
    await first;
    const loser = await second;

    expect(loser.ok).toBe(false);
    expect(JSON.stringify(loser)).toContain("23P01");
  });

  it("returns exactly one success and one SLOT_TAKEN in 20 races", async () => {
    for (let index = 0; index < 20; index += 1) {
      const day = 11 + index;
      const dateISO = `2026-05-${String(day).padStart(2, "0")}`;
      const startsAt = bookingAt(dateISO, "10:00");
      const barrier = twoPartyBarrier();
      const results = await Promise.all([
        context(() =>
          createBooking(
            bookingInput(fixture, {
              serviceId: fixture.noBufferServiceId,
              startsAtIso: startsAt.toISOString(),
              clientPhone: `+4207761${String(index * 2).padStart(5, "0")}`,
            }),
            { ...bookingOptions(), beforeWrite: barrier },
          ),
        ),
        context(() =>
          createBooking(
            bookingInput(fixture, {
              serviceId: fixture.noBufferServiceId,
              startsAtIso: startsAt.toISOString(),
              clientPhone: `+4207761${String(index * 2 + 1).padStart(5, "0")}`,
            }),
            { ...bookingOptions(), beforeWrite: barrier },
          ),
        ),
      ]);

      expect(results.filter(({ ok }) => ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toMatchObject([
        { ok: false, code: "SLOT_TAKEN" },
      ]);
      expect(
        await ownerPrisma.appointment.count({
          where: {
            tenantId: fixture.tenantId,
            barberId: fixture.barberId,
            startsAt,
            status: "CONFIRMED",
          },
        }),
      ).toBe(1);
    }
  }, 60_000);

  it("allows adjacent half-open slots without a buffer", async () => {
    const barrier = twoPartyBarrier();
    const results = await Promise.all([
      context(() =>
        createBooking(
          bookingInput(fixture, {
            serviceId: fixture.noBufferServiceId,
            startsAtIso: bookingAt("2026-06-05", "10:00").toISOString(),
            clientPhone: "+420776800001",
          }),
          { ...bookingOptions(), beforeWrite: barrier },
        ),
      ),
      context(() =>
        createBooking(
          bookingInput(fixture, {
            serviceId: fixture.noBufferServiceId,
            startsAtIso: bookingAt("2026-06-05", "10:45").toISOString(),
            clientPhone: "+420776800002",
          }),
          { ...bookingOptions(), beforeWrite: barrier },
        ),
      ),
    ]);

    expect(results.every(({ ok }) => ok)).toBe(true);
  });

  it("lets the service buffer reject the adjacent attempt", async () => {
    const barrier = twoPartyBarrier();
    const first = context(() =>
      createBooking(
        bookingInput(fixture, {
          startsAtIso: bookingAt("2026-06-06", "10:00").toISOString(),
          clientPhone: "+420776800003",
        }),
        { ...bookingOptions(), beforeWrite: barrier },
      ),
    );
    const second = context(() =>
      createBooking(
        bookingInput(fixture, {
          startsAtIso: bookingAt("2026-06-06", "10:45").toISOString(),
          clientPhone: "+420776800004",
        }),
        {
          ...bookingOptions(),
          beforeWrite: async () => {
            await barrier();
            await new Promise((resolve) => setTimeout(resolve, 75));
          },
        },
      ),
    );
    const [winner, loser] = await Promise.all([first, second]);

    expect(winner.ok).toBe(true);
    expect(loser).toMatchObject({ ok: false, code: "SLOT_TAKEN" });
  });
});
