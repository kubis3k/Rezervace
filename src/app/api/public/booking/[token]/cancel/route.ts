import { cancelBooking } from "@/server/booking/cancelBooking";
import {
  bookingFailureResponse,
  tenantNotFoundResponse,
} from "@/server/public/http";
import {
  publicRateLimiter,
  requestIp,
} from "@/server/public/rateLimit";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const allowed = await publicRateLimiter.consume({
    key: `booking-cancel:${requestIp(request)}`,
    limit: 10,
    windowMs: 60_000,
    now: new Date(),
  });
  if (!allowed) {
    return Response.json(
      { ok: false, code: "RATE_LIMITED", message: "Příliš mnoho požadavků." },
      { status: 429 },
    );
  }

  const { token } = await params;
  const result = await withPublicRequestTenant(() =>
    cancelBooking(
      { publicToken: token },
      { now: new Date(), actor: "CLIENT" },
    ),
  );

  if (!result) return tenantNotFoundResponse();
  return result.ok
    ? Response.json(result)
    : bookingFailureResponse(result);
}

