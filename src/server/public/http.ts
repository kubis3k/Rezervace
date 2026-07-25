import type { BookingErrorCode, BookingFailure } from "@/server/booking/errors";

const statusByCode: Record<BookingErrorCode, number> = {
  INVALID_INPUT: 400,
  CONSENT_REQUIRED: 400,
  INVALID_PHONE: 400,
  SLOT_INVALID: 409,
  SLOT_TAKEN: 409,
  BOOKING_IN_PROGRESS: 409,
  RATE_LIMITED: 429,
  CLIENT_BLOCKED: 403,
  SERVICE_INACTIVE: 404,
  BARBER_INACTIVE: 404,
  LEAD_TIME_VIOLATION: 400,
  HORIZON_VIOLATION: 400,
  TENANT_SUSPENDED: 403,
  CANCEL_DEADLINE_PASSED: 409,
  RESCHEDULE_DISABLED: 403,
  INVALID_TRANSITION: 409,
  NOT_FOUND: 404,
};

export function bookingFailureResponse(failure: BookingFailure) {
  return Response.json(failure, {
    status: statusByCode[failure.code],
  });
}

export function invalidRequest(fields?: Record<string, string>) {
  return Response.json(
    {
      ok: false,
      code: "INVALID_INPUT",
      message: "Zkontrolujte zadané údaje.",
      ...(fields ? { fields } : {}),
    },
    { status: 400 },
  );
}

export function tenantNotFoundResponse() {
  return Response.json(
    { ok: false, code: "NOT_FOUND", message: "Nenalezeno." },
    { status: 404 },
  );
}

