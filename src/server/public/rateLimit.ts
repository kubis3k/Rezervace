import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import {
  InMemoryRateLimiter,
  type RateLimiter,
  type RateLimitRequest,
} from "@/server/rateLimit";

const fallback = new InMemoryRateLimiter();
const limiters = new Map<string, Ratelimit>();
let warned = false;

function upstashRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    if (!warned) {
      warned = true;
      console.warn(
        "UPSTASH_REDIS_REST_URL/TOKEN are missing. Public rate limiting is using an in-memory development fallback that is unsafe across serverless instances.",
      );
    }
    return null;
  }

  return new Redis({ url, token });
}

class PublicRateLimiter implements RateLimiter {
  async consume(request: RateLimitRequest): Promise<boolean> {
    const redis = upstashRedis();
    if (!redis) return fallback.consume(request);

    const seconds = Math.max(1, Math.ceil(request.windowMs / 1_000));
    const cacheKey = `${request.limit}:${seconds}`;
    let limiter = limiters.get(cacheKey);

    if (!limiter) {
      limiter = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(
          request.limit,
          `${seconds} s`,
        ),
        prefix: `barber-saas:${cacheKey}`,
      });
      limiters.set(cacheKey, limiter);
    }

    return (await limiter.limit(request.key)).success;
  }
}

export const publicRateLimiter: RateLimiter = new PublicRateLimiter();

export function requestIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

