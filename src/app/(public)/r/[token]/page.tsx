import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { BookingConfirmation } from "@/components/booking/BookingConfirmation";
import { ManageBooking } from "@/components/booking/ManageBooking";
import { loadPublicBooking } from "@/server/public/bookingDetail";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function ManageBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ new?: string }>;
}) {
  const { token } = await params;
  const { new: isNew } = await searchParams;
  const booking = await withPublicRequestTenant(() =>
    loadPublicBooking(token),
  );
  if (!booking) notFound();

  if (isNew === "1") {
    const requestHeaders = await headers();
    const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
    if (!host) notFound();
    const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
    const managementUrl = `${protocol}://${host}/r/${booking.publicToken}?new=1`;

    return <BookingConfirmation booking={booking} managementUrl={managementUrl} />;
  }

  return <ManageBooking initialBooking={booking} />;
}
