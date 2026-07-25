import { loadPublicBooking } from "@/server/public/bookingDetail";
import { tenantNotFoundResponse } from "@/server/public/http";
import {
  publicRateLimiter,
  requestIp,
} from "@/server/public/rateLimit";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const allowed = await publicRateLimiter.consume({
    key: `booking-detail:${requestIp(request)}`,
    limit: 30,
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
  const booking = await withPublicRequestTenant(() =>
    loadPublicBooking(token),
  );

  return booking
    ? Response.json({ ok: true, booking })
    : tenantNotFoundResponse();
}

