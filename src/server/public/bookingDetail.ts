import { withTenantTransaction } from "@/server/db/prisma";
import { requireTenantContext } from "@/server/tenancy/context";

export async function loadPublicBooking(publicToken: string) {
  const { tenantId } = requireTenantContext();

  return withTenantTransaction((transaction) =>
    transaction.appointment.findFirst({
      where: {
        publicToken,
        OR: [
          { cancelReason: null },
          { cancelReason: { not: "RESCHEDULED" } },
        ],
      },
      include: {
        barber: { select: { displayName: true, slug: true } },
        client: { select: { email: true, name: true } },
        tenant: true,
      },
    }),
  ).then((appointment) => {
    if (!appointment) return null;

    return {
      id: appointment.id,
      publicToken: appointment.publicToken,
      barberId: appointment.barberId,
      barberName: appointment.barber.displayName,
      barberSlug: appointment.barber.slug,
      serviceId: appointment.serviceId,
      serviceName: appointment.serviceNameSnapshot,
      startsAt: appointment.startsAt.toISOString(),
      endsAt: appointment.endsAt.toISOString(),
      status: appointment.status,
      priceCzk: appointment.priceCzk,
      durationMinutes: appointment.durationMinutes,
      clientEmail: appointment.client.email,
      clientName: appointment.client.name,
      tenantId,
      tenant: {
        name: appointment.tenant.name,
        timezone: appointment.tenant.timezone,
        address: appointment.tenant.address,
        phone: appointment.tenant.phone,
        email: appointment.tenant.email,
        mapsUrl: appointment.tenant.mapsUrl,
        allowClientCancel: appointment.tenant.allowClientCancel,
        allowClientReschedule:
          appointment.tenant.allowClientReschedule,
        cancelDeadlineHours: appointment.tenant.cancelDeadlineHours,
        rescheduleDeadlineHours:
          appointment.tenant.rescheduleDeadlineHours,
        cancellationPolicyText:
          appointment.tenant.cancellationPolicyText,
      },
    };
  });
}

export async function addBookingEmail(
  publicToken: string,
  email: string,
): Promise<boolean> {
  return withTenantTransaction(async (transaction) => {
    const appointment = await transaction.appointment.findFirst({
      where: { publicToken },
      select: { id: true, clientId: true },
    });
    if (!appointment) return false;

    await transaction.client.update({
      where: { id: appointment.clientId },
      data: { email },
    });
    await transaction.notificationLog.updateMany({
      where: {
        appointmentId: appointment.id,
        status: "SKIPPED",
        errorMessage: "NO_RECIPIENT",
      },
      data: {
        recipient: email,
        status: "QUEUED",
        errorMessage: null,
      },
    });
    return true;
  });
}
