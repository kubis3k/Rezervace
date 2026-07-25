import { NotificationSendError } from "@/lib/notifications/types";

const delays = [60_000, 5 * 60_000, 25 * 60_000] as const;

export function retryDelayMilliseconds(
  attemptCount: number,
  random: () => number = Math.random,
  retryAfterMs?: number,
): number | undefined {
  if (attemptCount > 3) return undefined;
  if (retryAfterMs !== undefined) return retryAfterMs;
  const base = delays[attemptCount - 1];
  if (base === undefined) return undefined;
  return Math.round(base * (0.8 + random() * 0.4));
}

export function isTransientNotificationError(error: unknown): boolean {
  if (error instanceof NotificationSendError) return error.kind === "transient";
  return true;
}

export function retryAfterFromError(error: unknown): number | undefined {
  return error instanceof NotificationSendError ? error.retryAfterMs : undefined;
}
