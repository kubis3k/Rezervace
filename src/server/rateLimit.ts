export type RateLimitRequest = {
  key: string;
  limit: number;
  windowMs: number;
  now: Date;
};

export interface RateLimiter {
  consume(request: RateLimitRequest): Promise<boolean>;
}

type Counter = {
  count: number;
  expiresAt: number;
};

/**
 * Tests and local development only. It is not safe as a production fallback
 * because counters are neither shared nor durable across serverless instances.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly counters = new Map<string, Counter>();

  async consume({
    key,
    limit,
    windowMs,
    now,
  }: RateLimitRequest): Promise<boolean> {
    const nowMs = now.getTime();
    const current = this.counters.get(key);
    const counter =
      !current || current.expiresAt <= nowMs
        ? { count: 0, expiresAt: nowMs + windowMs }
        : current;

    counter.count += 1;
    this.counters.set(key, counter);

    return counter.count <= limit;
  }

  clear(): void {
    this.counters.clear();
  }
}
