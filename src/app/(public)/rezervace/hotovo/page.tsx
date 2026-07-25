import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { BookingConfirmation } from "@/components/booking/BookingConfirmation";
import { loadPublicBooking } from "@/server/public/bookingDetail";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function ConfirmationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) notFound();

  const booking = await withPublicRequestTenant(() =>
    loadPublicBooking(token),
  );
  if (!booking) notFound();

  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  if (!host) notFound();
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
  const managementUrl = `${protocol}://${host}/r/${booking.publicToken}`;

  return (
    <BookingConfirmation booking={booking} managementUrl={managementUrl} />
  );
}
