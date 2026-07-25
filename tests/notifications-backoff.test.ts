import { describe, expect, it } from "vitest";

import { isTransientNotificationError, retryDelayMilliseconds } from "@/lib/notifications/backoff";
import { NotificationSendError } from "@/lib/notifications/types";

describe("notification backoff", () => {
  it("uses the specified 1/5/25 minute sequence with bounded jitter", () => {
    expect(retryDelayMilliseconds(1, () => 0)).toBe(48_000);
    expect(retryDelayMilliseconds(2, () => 0.5)).toBe(300_000);
    expect(retryDelayMilliseconds(3, () => 1)).toBe(1_800_000);
    expect(retryDelayMilliseconds(4)).toBeUndefined();
  });

  it("prefers Retry-After and never retries permanent errors", () => {
    expect(retryDelayMilliseconds(1, Math.random, 123_000)).toBe(123_000);
    expect(isTransientNotificationError(new NotificationSendError("invalid", "permanent"))).toBe(false);
    expect(isTransientNotificationError(new NotificationSendError("unavailable", "transient"))).toBe(true);
  });
});
