import { addDays, addMinutes, subHours } from "date-fns";
import { nanoid } from "nanoid";

import { writeAuditLog } from "@/server/audit";
import {
  appointmentDto,
  type BookingResult,
  failure,
} from "@/server/booking/errors";
import { findAlternatives } from "@/server/booking/alternatives";
import {
  BookingTransactionDeadlockError,
  withSingleDeadlockRetry,
} from "@/server/booking/deadlockRetry";
import {
  onSlotFreed as defaultOnSlotFreed,
  type SlotFreedHook,
} from "@/server/booking/onSlotFreed";
import { canTransition, type Actor } from "@/server/booking/transitions";
import { validateRescheduleSlot } from "@/server/booking/validateRescheduleSlot";
import { withTenantTransaction } from "@/server/db/prisma";
import { requireTenantContext } from "@/server/tenancy/context";

export type RescheduleBookingOptions = {
  now: Date;
  actor: Actor;
  actorId?: string;
  onSlotFreed?: SlotFreedHook;
};

function postgresErrorCode(error: unknown): "23P01" | "40P01" | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const candidate = error as {
    code?: unknown;
    meta?: unknown;
    message?: unknown;
  };
  const serializedMeta = JSON.stringify(candidate.meta ?? {});

  for (const code of ["23P01", "40P01"] as const) {
    if (
      candidate.code === code ||
      serializedMeta.includes(code) ||
      (typeof candidate.message === "string" &&
        candidate.message.includes(code))
    ) {
      return code;
    }
  }

  return null;
}

class SlotWriteConflictError extends Error {}

export async function rescheduleBooking(
  publicToken: string,
  newBarberId: string,
  newStartsAt: Date,
  options: RescheduleBookingOptions,
): Promise<BookingResult> {
  const { tenantId } = requireTenantContext();
  const original = await withTenantTransaction((transaction) =>
    transaction.appointment.findFirst({
      where: { publicToken },
      include: {
        tenant: true,
        client: true,
      },
    }),
  );

  if (!original) {
    return failure("NOT_FOUND", "Rezervace nebyla nalezena.");
  }

  const cancelledStatus =
    options.actor === "CLIENT"
      ? ("CANCELLED_BY_CLIENT" as const)
      : ("CANCELLED_BY_SALON" as const);

  if (!canTransition(original.status, cancelledStatus, options.actor)) {
    return failure("INVALID_TRANSITION", "Rezervaci nelze přesunout.");
  }

  if (options.actor === "CLIENT") {
    if (!original.tenant.allowClientReschedule) {
      return failure("RESCHEDULE_DISABLED", "Online přesun není povolen.");
    }

    if (
      options.now >=
      subHours(original.startsAt, original.tenant.rescheduleDeadlineHours)
    ) {
      return failure(
        "CANCEL_DEADLINE_PASSED",
        "Lhůta pro online přesun už uplynula.",
      );
    }
  }

  // Staff take bookings over the phone and by moving blocks in the calendar,
  // and "can I come in twenty minutes?" is a legitimate call. Lead time and
  // horizon are limits on the public web flow, not on the salon (PHASE-6A §7.3,
  // extended to reschedule by explicit approval). Availability, the EXCLUDE
  // constraint and idempotency are NEVER skipped.
  //
  // `actor` is safe to branch on because it is always supplied server-side: the
  // public route hardcodes "CLIENT" (reschedule/route.ts:46) and never reads it
  // from the request body.
  const enforcesBookingWindow = options.actor !== "STAFF";

  if (
    enforcesBookingWindow &&
    newStartsAt < addMinutes(options.now, original.tenant.minLeadTimeMinutes)
  ) {
    return failure("LEAD_TIME_VIOLATION", "Termín je příliš brzy.");
  }

  if (
    enforcesBookingWindow &&
    newStartsAt > addDays(options.now, original.tenant.maxAdvanceDays)
  ) {
    return failure("HORIZON_VIOLATION", "Termín je mimo rezervační horizont.");
  }

  try {
    const writeReplacement = async () => {
      try {
        return await withTenantTransaction(async (transaction) => {
          const [service, barber, assignment] = await Promise.all([
            transaction.service.findUnique({
              where: { id: original.serviceId },
            }),
            transaction.barber.findUnique({
              where: { id: newBarberId },
            }),
            transaction.serviceBarber.findUnique({
              where: {
                serviceId_barberId: {
                  serviceId: original.serviceId,
                  barberId: newBarberId,
                },
              },
            }),
          ]);

          if (!service?.isActive || !assignment) {
            throw failure("SERVICE_INACTIVE", "Služba není dostupná.");
          }

          if (!barber?.isActive) {
            throw failure("BARBER_INACTIVE", "Barber není dostupný.");
          }

          await transaction.appointment.update({
            where: { id: original.id },
            data: {
              status: cancelledStatus,
              cancelledAt: options.now,
              cancelReason: "RESCHEDULED",
            },
          });

          // A reschedule moves an existing agreement in time; it does not
          // renegotiate it. Price, duration and the service name are carried
          // over from the original booking, NEVER re-read from the catalogue —
          // nudging an appointment by 15 minutes the day after a price rise
          // must not silently raise the price the client agreed to. When the
          // salon wants different terms they cancel and create a new booking,
          // which is an explicit act rather than a side effect of drag & drop.
          // HANDOFF §5.4/28a, test in PHASE-3 §8.5.
          const durationMinutes = original.durationMinutes;
          const priceCzk = original.priceCzk;
          const endsAt = addMinutes(newStartsAt, durationMinutes);

          if (
            !(await validateRescheduleSlot(transaction, {
              tenantId,
              barberId: newBarberId,
              startsAt: newStartsAt,
              durationMinutes,
              bufferMinutes: service.bufferMinutes,
            }))
          ) {
            throw failure("SLOT_INVALID", "Vybraný termín není dostupný.");
          }

          let replacement;

          try {
            replacement = await transaction.appointment.create({
              data: {
                tenantId,
                barberId: newBarberId,
                serviceId: original.serviceId,
                clientId: original.clientId,
                startsAt: newStartsAt,
                endsAt,
                blockedUntil: addMinutes(endsAt, service.bufferMinutes),
                status: "CONFIRMED",
                source: original.source,
                serviceNameSnapshot: original.serviceNameSnapshot,
                durationMinutes,
                priceCzk,
                clientNote: original.clientNote,
                publicToken: nanoid(32),
                rescheduledFromId: original.id,
              },
            });
          } catch (error) {
            const code = postgresErrorCode(error);

            if (code === "23P01") {
              throw new SlotWriteConflictError();
            }
            throw error;
          }

          await writeAuditLog(transaction, {
            tenantId,
            actorType: options.actor === "CLIENT" ? "CLIENT" : "USER",
            actorId: options.actorId,
            action: "appointment.rescheduled",
            entity: "Appointment",
            entityId: replacement.id,
            diff: {
              fromAppointmentId: original.id,
              toAppointmentId: replacement.id,
            },
          });

          const noRecipient = !original.client.email;
          await transaction.notificationLog.create({
            data: {
              tenantId,
              appointmentId: replacement.id,
              channel: "EMAIL",
              template: "booking_rescheduled",
              recipient: original.client.email,
              status: noRecipient ? "SKIPPED" : "QUEUED",
              errorMessage: noRecipient ? "NO_RECIPIENT" : null,
              scheduledFor: options.now,
            },
          });

          return replacement;
        });
      } catch (error) {
        if (postgresErrorCode(error) === "40P01") {
          throw new BookingTransactionDeadlockError(error);
        }
        throw error;
      }
    };
    const created = await withSingleDeadlockRetry(writeReplacement, {
      operation: "rescheduleBooking",
      tenantId,
      sourceAppointmentId: original.id,
      barberId: newBarberId,
      startsAt: newStartsAt.toISOString(),
    });

    await (options.onSlotFreed ?? defaultOnSlotFreed)({
      tenantId,
      barberId: original.barberId,
      startsAt: original.startsAt,
      blockedUntil: original.blockedUntil,
    });

    return {
      ok: true,
      appointment: appointmentDto(created),
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "ok" in error &&
      (error as { ok?: unknown }).ok === false
    ) {
      return error as Extract<BookingResult, { ok: false }>;
    }

    if (error instanceof SlotWriteConflictError) {
      const alternatives = await findAlternatives(
        tenantId,
        original.serviceId,
        newBarberId,
        newStartsAt,
        options.now,
      );
      return failure("SLOT_TAKEN", "Termín právě obsadil jiný klient.", {
        alternatives,
      });
    }

    throw error;
  }
}
