import { performance } from "node:perf_hooks";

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
import { systemPrisma } from "@/server/db/prisma";
import { InMemoryRateLimiter } from "@/server/rateLimit";
import { runWithTenantContext } from "@/server/tenancy/context";

let fixture: BookingFixture;
let captureMetrics = false;
let dataQueryCount = 0;
let transactionStartedAt: number | null = null;
let longestTransactionMs = 0;

systemPrisma.$on("query", ({ query }) => {
  if (!captureMetrics) return;

  const statement = query.trim().toUpperCase();

  if (statement === "BEGIN") {
    transactionStartedAt = performance.now();
    return;
  }

  if (statement === "COMMIT" || statement === "ROLLBACK") {
    if (transactionStartedAt !== null) {
      longestTransactionMs = Math.max(
        longestTransactionMs,
        performance.now() - transactionStartedAt,
      );
    }
    transactionStartedAt = null;
    return;
  }

  if (
    /^(SELECT|INSERT|UPDATE|DELETE)\b/.test(statement) &&
    !statement.includes("SET_CONFIG")
  ) {
    dataQueryCount += 1;
  }
});

function run(input = bookingInput(fixture)) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    () => createBooking(input, bookingOptions()),
  );
}

beforeAll(async () => {
  fixture = await createBookingFixture("create");
});

afterAll(async () => {
  await deleteBookingFixture(fixture);
});

describe("createBooking", () => {
  it("uses server-side duration, buffer, price and snapshots", async () => {
    const result = await run();

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.appointment).toMatchObject({
      durationMinutes: 45,
      priceCzk: 450,
      startsAt: bookingAt("2026-04-22"),
      endsAt: bookingAt("2026-04-22", "10:45"),
      blockedUntil: bookingAt("2026-04-22", "10:55"),
      serviceNameSnapshot: "Střih",
    });
    expect(result.appointment.publicToken).toHaveLength(32);

    const audit = await ownerPrisma.auditLog.findFirstOrThrow({
      where: {
        tenantId: fixture.tenantId,
        entityId: result.appointment.id,
      },
    });
    expect(audit.diff).toMatchObject({
      consentTermsVersion: "2026-07-24",
    });
  });

  it("does not overwrite an existing client name", async () => {
    await run(
      bookingInput(fixture, {
        startsAtIso: bookingAt("2026-04-22", "12:00").toISOString(),
        clientName: "Původní jméno",
        clientPhone: "+420777222333",
      }),
    );
    await run(
      bookingInput(fixture, {
        startsAtIso: bookingAt("2026-04-22", "14:00").toISOString(),
        clientName: "Překlep",
        clientPhone: "+420777222333",
      }),
    );

    const client = await ownerPrisma.client.findUniqueOrThrow({
      where: {
        tenantId_phoneE164: {
          tenantId: fixture.tenantId,
          phoneE164: "+420777222333",
        },
      },
    });
    expect(client.name).toBe("Původní jméno");
  });

  it("rejects a blocked client without creating an appointment", async () => {
    await ownerPrisma.client.create({
      data: {
        tenantId: fixture.tenantId,
        name: "Blocked",
        phoneE164: "+420777999111",
        isBlocked: true,
      },
    });
    const before = await ownerPrisma.appointment.count({
      where: { tenantId: fixture.tenantId },
    });
    const result = await run(
      bookingInput(fixture, {
        startsAtIso: bookingAt("2026-04-23").toISOString(),
        clientPhone: "+420777999111",
      }),
    );

    expect(result).toMatchObject({ ok: false, code: "CLIENT_BLOCKED" });
    expect(
      await ownerPrisma.appointment.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).toBe(before);
  });

  it("enforces the durable three-per-phone daily limit", async () => {
    const phone = "+420777600001";

    for (const [index, time] of ["09:00", "11:00", "13:00"].entries()) {
      const result = await run(
        bookingInput(fixture, {
          startsAtIso: bookingAt("2026-04-24", time).toISOString(),
          clientPhone: phone,
          clientEmail: `limit-${index}@example.cz`,
        }),
      );
      expect(result.ok).toBe(true);
    }

    const limited = await run(
      bookingInput(fixture, {
        startsAtIso: bookingAt("2026-04-24", "15:00").toISOString(),
        clientPhone: phone,
      }),
    );
    expect(limited).toMatchObject({ ok: false, code: "RATE_LIMITED" });
  });

  it("enforces ten IP attempts per minute", async () => {
    const limiter = new InMemoryRateLimiter();
    const input = bookingInput(fixture, {
      clientPhone: "invalid",
    });
    const options = {
      ...bookingOptions({ ipAddress: "203.0.113.10" }),
      rateLimiter: limiter,
    };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const result = await contextCreate(input, options);
      expect(result).toMatchObject({ ok: false, code: "INVALID_PHONE" });
    }

    expect(await contextCreate(input, options)).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
    });
  });

  it("reports database statements and longest transaction", async () => {
    dataQueryCount = 0;
    longestTransactionMs = 0;
    transactionStartedAt = null;
    captureMetrics = true;
    const result = await run(
      bookingInput(fixture, {
        startsAtIso: bookingAt("2026-05-06", "10:00").toISOString(),
        clientPhone: "+420777600002",
      }),
    );
    captureMetrics = false;

    console.info(
      `createBooking benchmark: ${dataQueryCount} data queries, ` +
        `${longestTransactionMs.toFixed(2)} ms longest transaction`,
    );
    expect(result.ok).toBe(true);
    expect(dataQueryCount).toBeGreaterThan(0);
    expect(longestTransactionMs).toBeGreaterThan(0);
  });
});

function contextCreate(
  input: unknown,
  options: Parameters<typeof createBooking>[1],
) {
  return runWithTenantContext(
    { tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug },
    () => createBooking(input, options),
  );
}
