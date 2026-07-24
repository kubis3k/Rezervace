import type { Appointment, AppointmentSource } from "@prisma/client";

import type { DaySlot } from "@/lib/availability/types";

export type BookingErrorCode =
  | "INVALID_INPUT"
  | "CONSENT_REQUIRED"
  | "SLOT_TAKEN"
  | "SLOT_INVALID"
  | "RATE_LIMITED"
  | "INVALID_PHONE"
  | "CLIENT_BLOCKED"
  | "SERVICE_INACTIVE"
  | "BARBER_INACTIVE"
  | "LEAD_TIME_VIOLATION"
  | "HORIZON_VIOLATION"
  | "TENANT_SUSPENDED"
  | "BOOKING_IN_PROGRESS"
  | "CANCEL_DEADLINE_PASSED"
  | "RESCHEDULE_DISABLED"
  | "INVALID_TRANSITION"
  | "NOT_FOUND";

export type AppointmentDto = Pick<
  Appointment,
  | "id"
  | "barberId"
  | "serviceId"
  | "clientId"
  | "startsAt"
  | "endsAt"
  | "blockedUntil"
  | "status"
  | "serviceNameSnapshot"
  | "durationMinutes"
  | "priceCzk"
  | "rescheduledFromId"
> & {
  source: AppointmentSource;
  publicToken: string | null;
};

export type BookingFailure = {
  ok: false;
  code: BookingErrorCode;
  message: string;
  alternatives?: Array<DaySlot & { isDifferentBarber?: boolean }>;
  fields?: Record<string, string>;
};

export type BookingResult =
  | { ok: true; appointment: AppointmentDto }
  | BookingFailure;

export class BookingBusinessError extends Error {
  constructor(
    public readonly failure: BookingFailure,
  ) {
    super(failure.message);
    this.name = "BookingBusinessError";
  }
}

export function failure(
  code: BookingErrorCode,
  message: string,
  extra: Pick<BookingFailure, "alternatives" | "fields"> = {},
): BookingFailure {
  return { ok: false, code, message, ...extra };
}

export function appointmentDto(
  appointment: Appointment,
  exposePublicToken = true,
): AppointmentDto {
  return {
    id: appointment.id,
    barberId: appointment.barberId,
    serviceId: appointment.serviceId,
    clientId: appointment.clientId,
    startsAt: appointment.startsAt,
    endsAt: appointment.endsAt,
    blockedUntil: appointment.blockedUntil,
    status: appointment.status,
    source: appointment.source,
    serviceNameSnapshot: appointment.serviceNameSnapshot,
    durationMinutes: appointment.durationMinutes,
    priceCzk: appointment.priceCzk,
    publicToken: exposePublicToken ? appointment.publicToken : null,
    rescheduledFromId: appointment.rescheduledFromId,
  };
}
