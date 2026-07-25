import { z } from "zod";

import { rescheduleBooking } from "@/server/booking/rescheduleBooking";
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

const schema = z.object({
  barberId: z.string().min(1),
  startsAt: z.iso.datetime({ offset: true }),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalidRequest();

  const allowed = await publicRateLimiter.consume({
    key: `booking-reschedule:${requestIp(request)}`,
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
    rescheduleBooking(
      token,
      parsed.data.barberId,
      new Date(parsed.data.startsAt),
      { now: new Date(), actor: "CLIENT" },
    ),
  );

  if (!result) return tenantNotFoundResponse();
  return result.ok
    ? Response.json(result)
    : bookingFailureResponse(result);
}

