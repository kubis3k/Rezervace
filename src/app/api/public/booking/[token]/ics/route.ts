import { createIcs } from "@/lib/ics";
import { loadPublicBooking } from "@/server/public/bookingDetail";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const booking = await withPublicRequestTenant(() =>
    loadPublicBooking(token),
  );
  if (!booking) return new Response("Nenalezeno", { status: 404 });

  const url = new URL(request.url);
  const managementUrl = `${url.protocol}//${url.host}/r/${encodeURIComponent(token)}`;
  const body = createIcs({
    appointmentId: booking.id,
    domain: url.host,
    startsAt: new Date(booking.startsAt),
    endsAt: new Date(booking.endsAt),
    serviceName: booking.serviceName,
    barberName: booking.barberName,
    location: booking.tenant.address,
    organizerEmail: booking.tenant.email,
    managementUrl,
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="rezervace-${booking.id}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}

