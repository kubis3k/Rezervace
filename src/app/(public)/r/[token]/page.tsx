import { notFound } from "next/navigation";

import { ManageBooking } from "@/components/booking/ManageBooking";
import { loadPublicBooking } from "@/server/public/bookingDetail";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function ManageBookingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const booking = await withPublicRequestTenant(() =>
    loadPublicBooking(token),
  );
  if (!booking) notFound();

  return <ManageBooking initialBooking={booking} />;
}

