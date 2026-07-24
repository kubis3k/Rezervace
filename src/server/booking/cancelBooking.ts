import { subHours } from "date-fns";

import { writeAuditLog } from "@/server/audit";
import {
  appointmentDto,
  BookingBusinessError,
  type BookingResult,
  failure,
} from "@/server/booking/errors";
import {
  onSlotFreed as defaultOnSlotFreed,
  type SlotFreedHook,
} from "@/server/booking/onSlotFreed";
import { canTransition, type Actor } from "@/server/booking/transitions";
import { withTenantTransaction } from "@/server/db/prisma";
import { requireTenantContext } from "@/server/tenancy/context";

export type CancelBookingTarget =
  | { publicToken: string }
  | { appointmentId: string };

export type CancelBookingOptions = {
  now: Date;
  actor: Actor;
  actorId?: string;
  reason?: string;
  onSlotFreed?: SlotFreedHook;
};

export async function cancelBooking(
  target: CancelBookingTarget,
  options: CancelBookingOptions,
): Promise<BookingResult> {
  const { tenantId } = requireTenantContext();
  const appointment = await withTenantTransaction((transaction) =>
    transaction.appointment.findFirst({
      where:
        "publicToken" in target
          ? { publicToken: target.publicToken }
          : { id: target.appointmentId },
      include: {
        tenant: true,
        client: { select: { email: true } },
      },
    }),
  );

  if (!appointment) {
    return failure("NOT_FOUND", "Rezervace nebyla nalezena.");
  }

  const nextStatus =
    options.actor === "CLIENT"
      ? ("CANCELLED_BY_CLIENT" as const)
      : ("CANCELLED_BY_SALON" as const);

  if (!canTransition(appointment.status, nextStatus, options.actor)) {
    return failure("INVALID_TRANSITION", "Rezervaci nelze zrušit.");
  }

  if (options.actor === "CLIENT") {
    if (!appointment.tenant.allowClientCancel) {
      return failure("INVALID_TRANSITION", "Online zrušení není povoleno.");
    }

    const deadline = subHours(
      appointment.startsAt,
      appointment.tenant.cancelDeadlineHours,
    );

    if (options.now >= deadline) {
      return failure(
        "CANCEL_DEADLINE_PASSED",
        "Lhůta pro online zrušení už uplynula.",
      );
    }
  }

  try {
    const updated = await withTenantTransaction(async (transaction) => {
      const cancelled = await transaction.appointment.update({
        where: { id: appointment.id },
        data: {
          status: nextStatus,
          cancelledAt: options.now,
          cancelReason: options.reason,
        },
      });

      await writeAuditLog(transaction, {
        tenantId,
        actorType: options.actor === "CLIENT" ? "CLIENT" : "USER",
        actorId: options.actorId,
        action: "appointment.cancelled",
        entity: "Appointment",
        entityId: appointment.id,
        diff: {
          from: appointment.status,
          to: nextStatus,
          reason: options.reason ?? null,
        },
      });

      const noRecipient = !appointment.client.email;
      await transaction.notificationLog.create({
        data: {
          tenantId,
          appointmentId: appointment.id,
          channel: "EMAIL",
          template:
            options.actor === "CLIENT"
              ? "booking_cancelled_by_client"
              : "booking_cancelled_by_salon",
          recipient: appointment.client.email,
          status: noRecipient ? "SKIPPED" : "QUEUED",
          errorMessage: noRecipient ? "NO_RECIPIENT" : null,
          scheduledFor: options.now,
        },
      });

      return cancelled;
    });

    await (options.onSlotFreed ?? defaultOnSlotFreed)({
      tenantId,
      barberId: appointment.barberId,
      startsAt: appointment.startsAt,
      blockedUntil: appointment.blockedUntil,
    });

    return { ok: true, appointment: appointmentDto(updated) };
  } catch (error) {
    if (error instanceof BookingBusinessError) {
      return error.failure;
    }
    throw error;
  }
}
