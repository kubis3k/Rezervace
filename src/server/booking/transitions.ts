import type { AppointmentStatus } from "@prisma/client";

export type Actor = "CLIENT" | "STAFF" | "SYSTEM";

const allowedTransitions = new Set<string>([
  "PENDING_DEPOSIT:CONFIRMED:SYSTEM",
  "PENDING_DEPOSIT:CANCELLED_BY_SALON:STAFF",
  "PENDING_DEPOSIT:CANCELLED_BY_SALON:SYSTEM",
  "CONFIRMED:ARRIVED:STAFF",
  "CONFIRMED:NO_SHOW:STAFF",
  "CONFIRMED:CANCELLED_BY_CLIENT:CLIENT",
  "CONFIRMED:CANCELLED_BY_CLIENT:STAFF",
  "CONFIRMED:CANCELLED_BY_SALON:STAFF",
  "ARRIVED:COMPLETED:STAFF",
  "ARRIVED:NO_SHOW:STAFF",
]);

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: Actor,
): boolean {
  return allowedTransitions.has(`${from}:${to}:${actor}`);
}
