import { createBooking } from "@/server/booking/createBooking";
import {
  bookingFailureResponse,
  invalidRequest,
  tenantNotFoundResponse,
} from "@/server/public/http";
import {
  publicRateLimiter,
  requestIp,
} from "@/server/public/rateLimit";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidRequest();
  }

  const result = await withPublicRequestTenant(() =>
    createBooking(body, {
      now: new Date(),
      ipAddress: requestIp(request),
      ipHashSalt: process.env.IP_HASH_SALT ?? "development-only-salt",
      rateLimiter: publicRateLimiter,
    }),
  );

  if (!result) return tenantNotFoundResponse();
  return result.ok
    ? Response.json(result, { status: 201 })
    : bookingFailureResponse(result);
}

