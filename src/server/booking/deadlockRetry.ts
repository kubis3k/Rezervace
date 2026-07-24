import { randomInt } from "node:crypto";

let deadlockOccurrences = 0;

export class BookingTransactionDeadlockError extends Error {
  constructor(cause: unknown) {
    super("Booking transaction was aborted by PostgreSQL deadlock detection.", {
      cause,
    });
    this.name = "BookingTransactionDeadlockError";
  }
}

type RetryDependencies = {
  sleep: (milliseconds: number) => Promise<void>;
  jitterMilliseconds: () => number;
  logError: (message: string, context: Record<string, unknown>) => void;
};

const defaultDependencies: RetryDependencies = {
  sleep: (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  jitterMilliseconds: () => randomInt(20, 51),
  logError: (message, context) => console.error(message, context),
};

export function getBookingDeadlockOccurrences(): number {
  return deadlockOccurrences;
}

export function resetBookingDeadlockOccurrencesForTests(): void {
  deadlockOccurrences = 0;
}

export async function withSingleDeadlockRetry<T>(
  operation: (attempt: 1 | 2) => Promise<T>,
  context: Record<string, unknown>,
  dependencies: Partial<RetryDependencies> = {},
): Promise<T> {
  const runtime = { ...defaultDependencies, ...dependencies };

  for (const attempt of [1, 2] as const) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (!(error instanceof BookingTransactionDeadlockError)) {
        throw error;
      }

      deadlockOccurrences += 1;

      if (attempt === 1) {
        await runtime.sleep(runtime.jitterMilliseconds());
        continue;
      }

      runtime.logError("Booking transaction deadlock retry exhausted.", {
        ...context,
        attempts: attempt,
        deadlockOccurrences,
        cause: error.cause,
      });
      throw error;
    }
  }

  throw new Error("Unreachable deadlock retry state.");
}
