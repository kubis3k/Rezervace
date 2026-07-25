import { z } from "zod";

import { resolveAvailability } from "@/lib/availability/resolve";
import {
  invalidRequest,
  tenantNotFoundResponse,
} from "@/server/public/http";
import {
  publicRateLimiter,
  requestIp,
} from "@/server/public/rateLimit";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

const querySchema = z.object({
  serviceId: z.string().min(1),
  barberIds: z.string().optional(),
  fromDate: z.iso.date(),
  toDate: z.iso.date(),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    serviceId: url.searchParams.get("serviceId"),
    barberIds: url.searchParams.get("barberIds") ?? undefined,
    fromDate: url.searchParams.get("fromDate"),
    toDate: url.searchParams.get("toDate"),
  });

  if (!parsed.success) return invalidRequest();

  const allowed = await publicRateLimiter.consume({
    key: `availability:${requestIp(request)}`,
    limit: 60,
    windowMs: 60_000,
    now: new Date(),
  });
  if (!allowed) {
    return Response.json(
      {
        ok: false,
        code: "RATE_LIMITED",
        message: "Příliš mnoho požadavků.",
      },
      { status: 429 },
    );
  }

  const result = await withPublicRequestTenant(async (tenant) => {
    const availability = await resolveAvailability({
      tenantId: tenant.id,
      serviceId: parsed.data.serviceId,
      barberIds:
        parsed.data.barberIds
          ?.split(",")
          .map((value) => value.trim())
          .filter(Boolean) ?? [],
      fromDate: parsed.data.fromDate,
      toDate: parsed.data.toDate,
      now: new Date(),
    });

    return {
      timezone: tenant.timezone,
      days: Object.fromEntries(
        Object.entries(availability.days).map(([date, slots]) => [
          date,
          slots.map((slot) => ({
            ...slot,
            startsAt: slot.startsAt.toISOString(),
            endsAt: slot.endsAt.toISOString(),
          })),
        ]),
      ),
      nearestSlot: availability.nearestSlot
        ? {
            ...availability.nearestSlot,
            startsAt:
              availability.nearestSlot.startsAt.toISOString(),
            endsAt: availability.nearestSlot.endsAt.toISOString(),
          }
        : null,
    };
  });

  return result
    ? Response.json(result, {
        headers: {
          "Cache-Control": "public, s-maxage=30, stale-while-revalidate=30",
        },
      })
    : tenantNotFoundResponse();
}

