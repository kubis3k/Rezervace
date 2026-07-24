import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  BookingTransactionDeadlockError,
  getBookingDeadlockOccurrences,
  resetBookingDeadlockOccurrencesForTests,
  withSingleDeadlockRetry,
} from "@/server/booking/deadlockRetry";

beforeEach(() => {
  resetBookingDeadlockOccurrencesForTests();
});

describe("booking deadlock retry", () => {
  it("retries 40P01 once after a bounded jitter", async () => {
    const sleep = vi.fn(async () => undefined);
    const operation = vi
      .fn<(attempt: 1 | 2) => Promise<string>>()
      .mockRejectedValueOnce(
        new BookingTransactionDeadlockError({ code: "40P01" }),
      )
      .mockResolvedValueOnce("created");

    await expect(
      withSingleDeadlockRetry(
        operation,
        { operation: "test" },
        { sleep, jitterMilliseconds: () => 37 },
      ),
    ).resolves.toBe("created");
    expect(operation).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(37);
    expect(getBookingDeadlockOccurrences()).toBe(1);
  });

  it("propagates the second 40P01 and logs full context", async () => {
    const logError = vi.fn();
    const operation = vi.fn(async () => {
      throw new BookingTransactionDeadlockError({ code: "40P01" });
    });

    await expect(
      withSingleDeadlockRetry(
        operation,
        {
          operation: "createBooking",
          tenantId: "tenant-1",
          barberId: "barber-1",
          startsAt: "2026-04-22T08:00:00.000Z",
        },
        {
          sleep: async () => undefined,
          jitterMilliseconds: () => 20,
          logError,
        },
      ),
    ).rejects.toBeInstanceOf(BookingTransactionDeadlockError);
    expect(operation).toHaveBeenCalledTimes(2);
    expect(getBookingDeadlockOccurrences()).toBe(2);
    expect(logError).toHaveBeenCalledWith(
      "Booking transaction deadlock retry exhausted.",
      expect.objectContaining({
        operation: "createBooking",
        tenantId: "tenant-1",
        barberId: "barber-1",
        attempts: 2,
        deadlockOccurrences: 2,
        cause: { code: "40P01" },
      }),
    );
  });

  it("does not retry unrelated failures", async () => {
    const operation = vi.fn(async () => {
      throw new Error("23P01");
    });

    await expect(
      withSingleDeadlockRetry(operation, { operation: "test" }),
    ).rejects.toThrow("23P01");
    expect(operation).toHaveBeenCalledTimes(1);
    expect(getBookingDeadlockOccurrences()).toBe(0);
  });
});
